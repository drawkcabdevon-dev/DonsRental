"""
Don's Rental — Vertex AI Agent (ADK)
======================================
Deploy to Agent Engine via `python deploy.py`.
"""

import math
import os
import re
import json
import uuid
import base64
import logging
import time
import threading
from datetime import datetime, date, timedelta
from urllib.request import Request, urlopen
from urllib.error import URLError

import vertexai
from google.adk.agents import LlmAgent
from google.auth import default
from google.oauth2 import service_account
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from google import genai as genai_client
from google.cloud import storage as gcs_storage

logging.basicConfig(level=logging.INFO)

_sheet_creation_lock = threading.Lock()

_initialized = False

def _ensure_init():
    """Initialize Vertex AI once for this agent process."""
    global _initialized
    if not _initialized:
        p = os.environ.get('VERTEX_AI_PROJECT', 'onlineeverywhere')
        l = os.environ.get('VERTEX_AI_LOCATION', 'us-central1')
        vertexai.init(project=p, location=l)
        _initialized = True

def _env(key, default_val=''):
    return os.environ.get(key, default_val)

_genai_client = None
def _get_genai():
    global _genai_client
    k = _env('GEMINI_API_KEY')
    if _genai_client is None and k:
        _genai_client = genai_client.Client(api_key=k)
    return _genai_client

_sheets_svc = None
def _get_sheets():
    global _sheets_svc
    if _sheets_svc:
        return _sheets_svc
    _ensure_init()
    creds_json = _env('GOOGLE_SHEETS_CREDENTIALS')
    if creds_json:
        creds = service_account.Credentials.from_service_account_info(
            json.loads(creds_json),
            scopes=['https://www.googleapis.com/auth/spreadsheets'],
        )
    else:
        creds, _ = default(scopes=['https://www.googleapis.com/auth/spreadsheets'])
    _sheets_svc = build('sheets', 'v4', credentials=creds)
    return _sheets_svc

_calendar_svc = None
CALENDAR_ID = os.environ.get('GOOGLE_CALENDAR_ID', 'primary')

def _get_calendar():
    global _calendar_svc
    if _calendar_svc:
        return _calendar_svc
    _ensure_init()
    creds_json = _env('GOOGLE_SHEETS_CREDENTIALS')
    if creds_json:
        creds = service_account.Credentials.from_service_account_info(
            json.loads(creds_json),
            scopes=['https://www.googleapis.com/auth/calendar'],
        )
    else:
        creds, _ = default(scopes=['https://www.googleapis.com/auth/calendar'])
    _calendar_svc = build('calendar', 'v3', credentials=creds)
    return _calendar_svc

GCS_BUCKET = os.environ.get('GCS_BUCKET', 'donsrental-license-photos')
GCS_PHOTOS_PREFIX = os.environ.get('GCS_PHOTOS_PREFIX', 'license-photos')

_gcs_client = None
def _get_gcs():
    global _gcs_client
    if _gcs_client:
        return _gcs_client
    _ensure_init()
    creds_json = _env('GOOGLE_SHEETS_CREDENTIALS')
    if creds_json:
        creds = service_account.Credentials.from_service_account_info(
            json.loads(creds_json),
            scopes=['https://www.googleapis.com/auth/cloud-platform'],
        )
        _gcs_client = gcs_storage.Client(credentials=creds)
    else:
        _gcs_client = gcs_storage.Client()
    return _gcs_client


def _upload_license_photo_to_gcs(image_bytes: bytes) -> dict:
    """Save a licence photo to the licence bucket and return its URL/path."""
    blob_name = f"{GCS_PHOTOS_PREFIX}/pending-{uuid.uuid4().hex[:8]}.jpg"
    blob = _get_gcs().bucket(GCS_BUCKET).blob(blob_name)
    blob.upload_from_string(image_bytes, content_type='image/jpeg', timeout=30)
    return {
        'licensePhotoUrl': blob.generate_signed_url(
            expiration=timedelta(days=7), method='GET'
        ),
        'licensePhotoBucket': GCS_BUCKET,
        'licensePhotoPath': blob_name,
    }


_gmail_svc = None
def _get_gmail():
    global _gmail_svc
    if _gmail_svc:
        return _gmail_svc
    _ensure_init()
    creds_json = _env('GOOGLE_SHEETS_CREDENTIALS')
    if creds_json:
        creds = service_account.Credentials.from_service_account_info(
            json.loads(creds_json),
            scopes=['https://www.googleapis.com/auth/gmail.send'],
        )
    else:
        creds, _ = default(scopes=['https://www.googleapis.com/auth/gmail.send'])
    _gmail_svc = build('gmail', 'v1', credentials=creds)
    return _gmail_svc

def _esc(s):
    return str(s or '').replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')

def _bid():
    return 'BK-' + uuid.uuid4().hex[:8].upper()

def _parse_date(d: str):
    try:
        return datetime.strptime(d, '%Y-%m-%d').date()
    except (ValueError, TypeError):
        return None

def _dates_overlap(a1, a2, b1, b2):
    return a1 <= b2 and b1 <= a2

def _rental_days(pickup_date: str, return_date: str,
                 pickup_time: str = '09:00', return_time: str = '09:00'):
    """Rental days in 24-hour periods from pickup date+time to return
    date+time: same day (return after pickup) = 1, exactly 24 hours = 1,
    25 hours = 2. Returns None for an invalid range."""
    try:
        p = datetime.strptime(f"{pickup_date[:10]} {(pickup_time or '09:00')[:5]}", '%Y-%m-%d %H:%M')
        r = datetime.strptime(f"{return_date[:10]} {(return_time or '09:00')[:5]}", '%Y-%m-%d %H:%M')
    except Exception:
        return None
    elapsed = (r - p).total_seconds()
    if elapsed <= 0:
        return None
    return max(1, math.ceil(elapsed / 86400))

def _ensure_bookings_sheet(svc):
    """Ensure the configured spreadsheet has an initialized Bookings sheet."""
    sid = _env('SPREADSHEET_ID')
    if not sid:
        return
    try:
        with _sheet_creation_lock:
            spreadsheet = svc.spreadsheets().get(spreadsheetId=sid).execute()
            existing = [s['properties']['title'] for s in spreadsheet.get('sheets', [])]
            if 'Bookings' not in existing:
                try:
                    svc.spreadsheets().batchUpdate(
                        spreadsheetId=sid,
                        body={'requests': [{'addSheet': {'properties': {'title': 'Bookings'}}}]},
                    ).execute()
                except HttpError as e:
                    if e.resp.status == 403 and 'conditionNotMet' in str(e):
                        logging.info('Bookings sheet created by concurrent request — continuing')
                    else:
                        raise
                svc.spreadsheets().values().update(
                    spreadsheetId=sid,
                    range='Bookings!A1',
                    valueInputOption='USER_ENTERED',
                    body={'values': [[
                        'bookingId','status','createdAt','vehicleId','vehicleName',
                        'pickupDate','pickupTime','returnDate','returnTime',
                        'custName','custEmail','custPhone','custAddress',
                        'licenseNum','licenseExpiry','licenseIssuer','licenseClass',
                        'paymentMethod','totalAmount','totalDays','invoiceSentAt','notes',
                        'licensePhotoUrl','dateOfBirth','dropoffLocation','pickupLocation',
                        'licenseIssueDate','additionalDriverName','additionalDriverLicenseNumber',
                    ]]},
                ).execute()
    except Exception as e:
        logging.error(f'Sheet setup: {e}')

def _company():
    return _env('COMPANY_NAME', "Don's Rental")

def _company_email():
    return _env('COMPANY_EMAIL', 'bookings@onlineverywhere.com')

def _company_phone():
    return _env('COMPANY_PHONE', '+1 (555) 000-0000')

def _owner_email():
    return _env('OWNER_EMAIL', 'devon@onlineverywhere.com')


# ══════════════════════════════════════════
#  DATA HELPERS
# ══════════════════════════════════════════

def _fetch_vehicles_from_sheet() -> list:
    """Read vehicles from Google Sheets Vehicles tab."""
    sid = _env('SPREADSHEET_ID')
    if not sid:
        return []
    try:
        svc = _get_sheets()
        result = svc.spreadsheets().values().get(
            spreadsheetId=sid, range='Vehicles!A:G',
        ).execute()
        rows = result.get('values', [])
        if len(rows) < 2:
            return []
        headers = [h.strip().lower() for h in rows[0]]
        vehicles = []
        for row in rows[1:]:
            obj = {}
            for i, h in enumerate(headers):
                obj[h] = row[i] if i < len(row) else ''
            if obj.get('id'):
                try:
                    obj['rate'] = int(obj.get('rate', 0))
                except ValueError:
                    obj['rate'] = 0
                vehicles.append(obj)
        return vehicles
    except Exception as e:
        logging.error(f'Vehicles read: {e}')
        return []


def _fetch_booked_dates_from_sheet(vehicle_id: str) -> set:
    """Return active booked dates for a vehicle from the Bookings sheet."""
    sid = _env('SPREADSHEET_ID')
    booked = set()
    try:
        svc = _get_sheets()
        result = svc.spreadsheets().values().get(
            spreadsheetId=sid, range='Bookings!A:V',
        ).execute()
        rows = result.get('values', [])
        if len(rows) < 2:
            return booked
        headers = [h.strip().lower() for h in rows[0]]
        for row in rows[1:]:
            obj = {}
            for i, h in enumerate(headers):
                obj[h] = row[i] if i < len(row) else ''
            status = obj.get('status', obj.get('bookingstatus', 'Confirmed')).strip().lower()
            if obj.get('vehicleid') != vehicle_id or status in {'cancelled', 'canceled'}:
                continue
            bp = _parse_date(obj.get('pickupdate', ''))
            br = _parse_date(obj.get('returndate', ''))
            if bp and br:
                current = bp
                while current <= br:
                    booked.add(current.isoformat())
                    current += timedelta(days=1)
    except Exception as e:
        logging.error(f'Booked dates read: {e}')
    return booked


def _fetch_calendar_blocked_dates(start_date: str, end_date: str) -> set:
    """Return all dates blocked by Google Calendar events."""
    blocked = set()
    try:
        svc = _get_calendar()
        time_min = f'{start_date}T00:00:00-04:00'
        time_max = f'{end_date}T23:59:59-04:00'
        events_result = svc.events().list(
            calendarId=CALENDAR_ID,
            timeMin=time_min,
            timeMax=time_max,
            singleEvents=True,
            orderBy='startTime',
            maxResults=100,
        ).execute()
        for event in events_result.get('items', []):
            start = event.get('start', {})
            end = event.get('end', {})
            if 'date' in start:
                ev_start = _parse_date(start['date'])
                ev_end = _parse_date(end.get('date', ''))
                if ev_end:
                    ev_end -= timedelta(days=1)
            else:
                ev_start = _parse_date(start.get('dateTime', '')[:10])
                ev_end = _parse_date(end.get('dateTime', '')[:10])
            if ev_start and ev_end:
                current = ev_start
                while current <= ev_end:
                    blocked.add(current.isoformat())
                    current += timedelta(days=1)
    except Exception as e:
        logging.error(f'Calendar blocked dates: {e}')
    return blocked


def _get_all_booked_dates(vehicle_id: str, start_date: str, end_date: str) -> set:
    """Merge booked dates from Sheets + Calendar for a date range."""
    sheet_dates = _fetch_booked_dates_from_sheet(vehicle_id)
    cal_dates = _fetch_calendar_blocked_dates(start_date, end_date)
    return sheet_dates | cal_dates


# ══════════════════════════════════════════
#  TOOLS
# ══════════════════════════════════════════

def get_vehicles() -> list:
    """Return available vehicles with pricing.

    Reads from Google Sheets. Falls back to the Suzuki Swift if unavailable.
    Returns a list of dicts: [{id, name, rate, description, features}].
    """
    vehicles = _fetch_vehicles_from_sheet()
    if vehicles:
        result = []
        for v in vehicles:
            # Marked test vehicles are never offered to customers, even if
            # a stale row sits in the Vehicles sheet. (Verified+shown gating
            # for owner cars happens where rows are materialised and in the
            # backend /api/vehicles read filter.)
            if re.search(r'\btest\b', str(v.get('name') or ''), re.IGNORECASE):
                continue
            if str(v.get('istest') or v.get('testvehicle') or v.get('test') or '').strip().lower() in {'true', 'yes', '1', 'y'}:
                continue
            result.append({
                'id': v.get('id', ''),
                'name': v.get('name', ''),
                'rate': v.get('rate', 0),
                'type': v.get('type', 'standard'),
                'seats': v.get('seats', ''),
                'transmission': v.get('transmission', 'automatic'),
                'description': v.get('description', ''),
                'features': v.get('features', 'Air Conditioning'),
                'image_url': v.get('imageurl', v.get('imageUrl', '/vehicle.webp')),
            })
        return result
    return [
        {'id': 'v1', 'name': 'Suzuki Swift', 'rate': 120, 'type': 'standard',
         'seats': '5', 'transmission': 'automatic',
         'description': 'Clean, reliable Suzuki Swift for getting around Barbados. Airport pickup, automatic, air conditioning.',
         'features': 'Air Conditioning, Airport Pickup, Automatic, 5 Seats',
         'image_url': '/vehicle.webp'},
    ]


def find_available_dates(vehicle_id: str, duration_days: int, start_from: str = '') -> dict:
    """Find the next available date windows for a given rental duration.

    Checks both Google Sheets bookings AND Google Calendar events to find
    real availability. Scans forward from start_from (default: today) and
    returns the first 5 available windows.

    Args:
        vehicle_id: Vehicle identifier returned by get_vehicles().
        duration_days: Number of days for the rental (e.g. 3 for a 3-day trip).
        start_from: ISO date to start searching from (YYYY-MM-DD). Defaults to today.

    Returns:
        Dict with {available_dates: [{pickup, return, total_days, label}], search_from, searched_days}.
    """
    if duration_days < 1:
        duration_days = 1

    today = date.today()
    search_start = _parse_date(start_from) if start_from else today
    if not search_start:
        search_start = today

    # Search the next 90 days for available windows
    search_end = search_start + timedelta(days=90)
    all_booked = _get_all_booked_dates(vehicle_id, search_start.isoformat(), search_end.isoformat())

    available = []
    current = search_start
    while current <= search_end - timedelta(days=duration_days - 1):
        window_end = current + timedelta(days=duration_days - 1)
        # Check if any date in this window is booked
        conflict = False
        check = current
        while check <= window_end:
            if check.isoformat() in all_booked:
                conflict = True
                break
            check += timedelta(days=1)
        if not conflict:
            day_names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
            start_day = day_names[current.weekday()]
            end_day = day_names[window_end.weekday()]
            label = f'{current.strftime("%b %d")} ({start_day}) to {window_end.strftime("%b %d")} ({end_day})'
            available.append({
                'pickup': current.isoformat(),
                'return': window_end.isoformat(),
                'total_days': duration_days,
                'label': label,
            })
            if len(available) >= 5:
                break
            # Skip ahead to avoid overlapping windows
            current += timedelta(days=duration_days)
        else:
            # Jump past the conflict
            current += timedelta(days=1)

    return {
        'available_dates': available,
        'search_from': search_start.isoformat(),
        'searched_days': 90,
        'duration_days': duration_days,
    }


def scan_license(image_base64: str) -> dict:
    """Save a driver's licence photo to the licence bucket, then OCR it.

    Args:
        image_base64: Base64-encoded JPEG image (with or without data:image prefix).

    Returns:
        Dict with OCR fields plus licensePhotoUrl, licensePhotoBucket and
        licensePhotoPath. If OCR fails after storage, the saved photo URL
        is still returned with ocrError. If storage fails, an error is
        returned and no saved photo URL is claimed.
    """
    if ',' in image_base64:
        header, image_base64 = image_base64.split(',', 1)
        if 'data:' in header and 'image/' in header and 'image/jpeg' not in header and 'image/jpg' not in header:
            return {'error': 'Only JPEG images are supported'}

    try:
        image_bytes = base64.b64decode(image_base64, validate=True)
    except Exception:
        return {'error': 'Invalid base64 image data'}

    if len(image_bytes) > 5 * 1024 * 1024:
        return {'error': 'Image too large. Max 5242880 bytes.'}

    try:
        saved_photo = _upload_license_photo_to_gcs(image_bytes)
    except Exception as e:
        logging.error(f'Licence photo storage failed during agent scan: {e}')
        return {'error': 'Licence photo could not be saved to storage. Please try again.'}

    client = _get_genai()
    if not client:
        return {**saved_photo, 'ocrError': 'Gemini API key not configured'}

    raw = ''
    try:
        prompt = """Extract the following fields from this Barbados driver's license image.
Return ONLY valid JSON (no markdown, no backticks) with these exact keys:
  "customerName": full name on the license,
  "licenseNumber": the license/driver number,
  "licenseExpiry": the EXPIRY (expiration / VALID TO / EXPIRES / expiry date) shown on the license, formatted as YYYY-MM-DD. This is the LATEST date on the card — NOT the issue date. If a date has no year, infer it as the next year. Return null only if no date is visible at all,
  "licenseIssuer": issuing authority (e.g. "Barbados Licensing Authority"),
  "customerAddress": address on the license,
  "licenseClass": license class/type.
If a field is not visible, set it to null."""
        response = client.models.generate_content(
            model='gemini-1.5-flash',
            contents=[prompt, {'mime_type': 'image/jpeg', 'data': image_bytes}],
        )
        raw = response.text.strip()
        raw = re.sub(r'^```(?:json)?\s*', '', raw)
        raw = re.sub(r'\s*```$', '', raw)
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise ValueError('Vision API response was not a JSON object')
        if parsed.get('licenseExpiry'):
            parsed['licenseExpiry'] = _normalize_expiry(parsed['licenseExpiry'])
        return {**parsed, **saved_photo}
    except json.JSONDecodeError:
        return {**saved_photo, 'raw_text': raw, 'ocrError': 'Could not parse as structured JSON'}
    except Exception as e:
        return {**saved_photo, 'ocrError': str(e)}

def _normalize_expiry(value) -> str:
    """Normalize a license expiry string to YYYY-MM-DD, or '' if unparseable."""
    if not value:
        return ''
    v = str(value).strip()
    if not v:
        return ''
    if re.match(r'^\d{4}-\d{2}-\d{2}$', v):
        return v
    m = re.match(r'^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$', v)
    if m:
        a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        try:
            d1 = datetime(y, a, b)
            d2 = datetime(y, b, a)
            return max(d1, d2).date().isoformat()
        except ValueError:
            try:
                return datetime(y, a, b).date().isoformat()
            except ValueError:
                try:
                    return datetime(y, b, a).date().isoformat()
                except ValueError:
                    return ''
    m = re.match(r'^(\d{4})$', v)
    if m:
        return f'{m.group(1)}-12-31'
    m = re.match(r'^(?:[A-Za-z]+)\s+(\d{4})$', v)
    if m:
        return f'{m.group(1)}-12-31'
    return ''


def _license_valid_for_booking(license_number: str, license_expiry: str) -> bool:
    """True only for a licence number with a parseable, unexpired expiry."""
    if not (license_number or '').strip():
        return False
    expiry = _normalize_expiry(license_expiry)
    if not expiry:
        return False
    try:
        return datetime.strptime(expiry, '%Y-%m-%d').date() >= date.today()
    except (ValueError, TypeError):
        return False


def check_availability(vehicle_id: str, pickup_date: str, return_date: str) -> dict:
    """Check if a vehicle is available for the given date range.

    Checks BOTH Google Sheets bookings AND Google Calendar events.

    Args:
        vehicle_id: Vehicle identifier (e.g. v1, v2).
        pickup_date: ISO date string (YYYY-MM-DD).
        return_date: ISO date string (YYYY-MM-DD).

    Returns:
        Dict with {available: bool, conflicts: [...]}.
    """
    pu = _parse_date(pickup_date)
    re_d = _parse_date(return_date)
    if not pu or not re_d:
        return {'available': False, 'conflicts': [], 'error': 'Invalid date format. Use YYYY-MM-DD.'}
    if re_d < pu:
        return {'available': False, 'conflicts': [], 'error': 'Return date must not be before pickup date.'}

    conflicts = []
    lookup_failures = []

    # Check Sheets bookings
    sid = _env('SPREADSHEET_ID')
    try:
        svc = _get_sheets()
        if svc and sid:
            result = svc.spreadsheets().values().get(
                spreadsheetId=sid, range='Bookings!A:V',
            ).execute()
            rows = result.get('values', [])
            if len(rows) >= 2:
                headers = [h.strip().lower() for h in rows[0]]
                for row in rows[1:]:
                    obj = {}
                    for i, h in enumerate(headers):
                        obj[h] = row[i] if i < len(row) else ''
                    if obj.get('vehicleid') != vehicle_id:
                        continue
                    status = obj.get('status', obj.get('bookingstatus', 'Confirmed')).strip().lower()
                    if status in {'cancelled', 'canceled'}:
                        continue
                    existing_pu = _parse_date(obj.get('pickupdate', ''))
                    existing_re = _parse_date(obj.get('returndate', ''))
                    if existing_pu and existing_re:
                        if _dates_overlap(pu, re_d, existing_pu, existing_re):
                            conflicts.append({'type': 'booking'})  # no customer/ref details
        else:
            lookup_failures.append('sheets')
    except Exception as e:
        logging.error(f'Sheet availability check: {e}')
        lookup_failures.append('sheets')

    # Check Google Calendar events
    try:
        svc = _get_calendar()
        time_min = f'{pickup_date}T00:00:00-04:00'
        time_max = f'{return_date}T23:59:59-04:00'
        events_result = svc.events().list(
            calendarId=CALENDAR_ID,
            timeMin=time_min,
            timeMax=time_max,
            singleEvents=True,
            orderBy='startTime',
            maxResults=100,
        ).execute()
        for event in events_result.get('items', []):
            start = event.get('start', {})
            end = event.get('end', {})
            if 'date' in start:
                ev_start = _parse_date(start['date'])
                ev_end = _parse_date(end.get('date', ''))
                if ev_end:
                    ev_end -= timedelta(days=1)
            else:
                ev_start = _parse_date(start.get('dateTime', '')[:10])
                ev_end = _parse_date(end.get('dateTime', '')[:10])
            if ev_start and ev_end and _dates_overlap(pu, re_d, ev_start, ev_end):
                conflicts.append({'type': 'calendar'})  # summary contains customer details
    except Exception as e:
        logging.error(f'Calendar availability check: {e}')
        lookup_failures.append('calendar')

    result = {
        'available': not lookup_failures and len(conflicts) == 0,
        'conflicts': conflicts,
        'lookup_failures': lookup_failures,
    }
    if lookup_failures:
        result['error'] = 'Availability could not be verified. Please try again.'
    return result


def create_booking(
    vehicle_id: str,
    vehicle_name: str,
    pickup_date: str,
    pickup_time: str,
    return_date: str,
    return_time: str,
    customer_name: str,
    customer_email: str,
    customer_phone: str,
    customer_address: str,
    license_number: str,
    license_expiry: str,
    license_issuer: str,
    license_class: str,
    payment_method: str = 'pay_on_pickup',
    pickup_location: str = 'Airport',
    dropoff_location: str = '',
    selected_package: str = '',
    date_of_birth: str = '',
    license_issue_date: str = '',
    additional_driver_name: str = '',
    additional_driver_license_number: str = '',
    license_photo_url: str = '',
) -> dict:
    """Create a rental booking in the spreadsheet and send confirmation emails.

    Args:
        vehicle_id: Vehicle identifier (e.g. v1).
        vehicle_name: Human-readable vehicle name.
        pickup_date: ISO date string (YYYY-MM-DD).
        pickup_time: Time string (HH:MM). Defaults to 09:00 if empty.
        return_date: ISO date string (YYYY-MM-DD).
        return_time: Time string (HH:MM). Defaults to 09:00 if empty.
        customer_name: Full name of the customer.
        customer_email: Email for invoice.
        customer_phone: Contact number.
        customer_address: Physical address (optional).
        license_number: Driver's license number.
        license_expiry: License expiry date.
        license_issuer: Issuing authority.
        license_class: License class/type.
        payment_method: pay_on_pickup, bank_transfer.
        pickup_location: Where the customer picks up (default Airport).
        dropoff_location: Drop-off location; blank means same as pickup.
        selected_package: Optional Quick Package id (2day/5day/7day); applies only to the Suzuki Swift when duration matches.
        license_photo_url: Saved licence-photo URL returned by scan_license.
            Required; it must point to the configured licence bucket/prefix.

    Returns:
        Dict with bookingId, success, message.
    """
    # The agent writes straight to the Sheet and bypasses the booking API,
    # so the licence rule must be enforced here too — the instruction prompt
    # alone cannot guarantee the licence was actually collected. Refuse
    # before any Sheet row, calendar event or email is created.
    if not _license_valid_for_booking(license_number, license_expiry):
        return {
            'booking_id': None,
            'success': False,
            'message': "A valid driver's licence is required to create a booking. Please provide a licence number and a valid, unexpired expiry date.",
        }

    license_photo_url = (license_photo_url or '').strip()
    expected_photo_prefix = f'https://storage.googleapis.com/{GCS_BUCKET}/{GCS_PHOTOS_PREFIX}/'
    if not license_photo_url.startswith(expected_photo_prefix):
        return {
            'booking_id': None,
            'success': False,
            'message': "A saved driver's licence photo is required to create a booking. Please scan/upload the licence photo first and pass the licensePhotoUrl returned by scan_license.",
        }

    license_number = (license_number or '').strip()
    license_expiry = _normalize_expiry(license_expiry)

    b_id = _bid()
    now = datetime.utcnow().isoformat() + 'Z'

    pickup_time = pickup_time or '09:00'
    return_time = return_time or '09:00'

    days = _rental_days(pickup_date, return_date, pickup_time, return_time)
    if days is None:
        return {
            'booking_id': None,
            'success': False,
            'message': 'Return date and time must be after pickup date and time. '
                       'A one-day rental can return the same day, or the next day at the same pickup time.',
        }

    # Validate vehicle before availability or pricing: a missing or
    # unknown vehicle_id must never produce a Confirmed $0 booking.
    # This path writes straight to the Sheet and bypasses the API,
    # which enforces the same rule (backend/main.py create_booking).
    vehicles = get_vehicles()
    vehicle = next((v for v in vehicles if isinstance(v, dict) and v.get('id') == vehicle_id), None)
    if vehicle is None:
        return {'booking_id': None, 'success': False,
                'message': 'A valid vehicle is required to create a booking. Please choose a vehicle first.'}

    avail = check_availability(vehicle_id, pickup_date, return_date)
    if not avail.get('available'):
        msg = f"Vehicle '{vehicle_name}' is not available for those dates."
        c = avail.get('conflicts', [])
        if c:
            first = c[0]
            if first.get('type') == 'calendar':
                msg += f" Calendar blocked: {first.get('summary', 'Event')} ({first.get('start', '')} to {first.get('end', '')})."
            else:
                msg += f" Existing booking: {first.get('pickup')} to {first.get('return')} (status: {first.get('status', 'Confirmed')})."
        msg += " Suggest alternative dates or use find_available_dates to find open slots."
        return {'booking_id': None, 'success': False, 'message': msg, 'conflicts': c}

    rate = int(vehicle.get('rate', 0))
    if rate <= 0:
        return {'booking_id': None, 'success': False,
                'message': f"Vehicle '{vehicle_name}' has no valid rate configured."}
    # Quick Packages are Suzuki Swift (v1) pricing only, exact duration.
    packages = {'2day': (2, 240), '5day': (5, 460), '7day': (7, 650)}
    pkg = packages.get(selected_package) if vehicle_id == 'v1' else None
    total = pkg[1] if pkg and pkg[0] == days else days * rate
    vehicle_name = vehicle.get('name') or vehicle_name or 'Suzuki Swift'
    pickup_location = (pickup_location or 'Airport').strip()
    dropoff_location = (dropoff_location or pickup_location).strip()
    if bool((additional_driver_name or '').strip()) != bool((additional_driver_license_number or '').strip()):
        return {'booking_id': None, 'success': False,
                'message': 'Please complete both additional-driver fields or leave both blank.'}

    row = [
        b_id, 'Confirmed', now,
        vehicle_id, vehicle_name,
        pickup_date, pickup_time, return_date, return_time,
        customer_name, customer_email, customer_phone, customer_address,
        license_number, license_expiry, license_issuer, license_class,
        payment_method, total, days, '', f'Pickup: {pickup_location}; Drop-off: {dropoff_location}',
        license_photo_url, date_of_birth or '', dropoff_location, pickup_location,
        license_issue_date or '', additional_driver_name or '',
        additional_driver_license_number or '',
    ]

    sid = _env('SPREADSHEET_ID')
    sheets_ok = False
    try:
        svc = _get_sheets()
        if svc and sid:
            _ensure_bookings_sheet(svc)
            svc.spreadsheets().values().append(
                spreadsheetId=sid,
                range='Bookings!A:AZ',
                valueInputOption='USER_ENTERED',
                body={'values': [row]},
            ).execute()
            sheets_ok = True
    except Exception as e:
        logging.error(f'Sheet write: {e}')

    email_ok = False
    try:
        email_ok = _send_emails(
            b_id, customer_name, customer_email,
            vehicle_name, pickup_date, pickup_time,
            return_date, return_time, days, total,
            license_number, license_expiry, license_issuer,
            payment_method, pickup_location,
        )
    except Exception as e:
        logging.warning(f'Email skipped (optional feature): {e}')

    return {
        'booking_id': b_id,
        'success': sheets_ok,
        'sheets_stored': sheets_ok,
        'email_sent': email_ok,
        'total': total,
        'days': days,
    }


def _send_gmail(to, subject, html_body, text_body=''):
    """Send an email via Gmail API using the service account."""
    if not to:
        return False
    try:
        svc = _get_gmail()
        if not svc:
            return False
        import base64 as b64
        from email.mime.text import MIMEText

        msg = MIMEText(html_body or text_body, 'html')
        msg['to'] = to
        msg['from'] = _company_email()
        msg['subject'] = subject

        raw = b64.urlsafe_b64encode(msg.as_bytes()).decode('utf-8')
        svc.users().messages().send(
            userId='me',
            body={'raw': raw},
        ).execute()
        logging.info(f'Email sent to {to}: {subject}')
        return True
    except Exception as e:
        logging.error(f'Gmail API failed for {to}: {e}')
        return False


def _send_emails(b_id, name, email, vehicle, pu_d, pu_t, re_d, re_t,
                 days, total, lic_num, lic_exp, lic_iss, pm, pickup_location='Airport'):
    payment_txt = {
        'pay_on_pickup': f'Pay when you pick up the vehicle at {pickup_location}. We accept cash and card.',
        'bank_transfer': f'Transfer to: Bank: Your Bank | Account: 1234-5678 | Use ref {b_id}',
    }.get(pm, 'Details provided at pickup.')

    cname = _company()
    cemail = _company_email()
    cphone = _company_phone()
    oemail = _owner_email()

    invoice = f'''<!DOCTYPE html>
<html><body style="font-family:Arial,sans-serif;color:#1a1a2e;max-width:600px;margin:0 auto;">
<div style="background:#0f3460;color:#fff;padding:24px 32px;border-radius:12px 12px 0 0;">
  <h2 style="margin:0;">{_esc(cname)}</h2>
  <p style="margin:4px 0 0;opacity:.85;">Booking Confirmation &amp; Invoice</p>
</div>
<div style="padding:24px 32px;border:1px solid #e0e0e0;border-top:0;border-radius:0 0 12px 12px;">
  <p>Hi <strong>{_esc(name)}</strong>,</p><p>Your booking is confirmed!</p>
  <table style="width:100%;border-collapse:collapse;margin:16px 0;">
    <tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666;">Reference</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;font-weight:700;">{_esc(b_id)}</td></tr>
    <tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666;">Vehicle</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;">{_esc(vehicle)}</td></tr>
    <tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666;">Pick-up</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;">{_esc(pu_d)} at {_esc(pu_t)}</td></tr>
    <tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666;">Return</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;">{_esc(re_d)} at {_esc(re_t)}</td></tr>
    <tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666;">Duration</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;">{days} day{"s" if days>1 else ""}</td></tr>
    <tr><td style="padding:8px 12px;color:#666;">Total Due</td>
        <td style="padding:8px 12px;font-size:1.15rem;font-weight:700;color:#0f3460;">${total}</td></tr>
  </table>
  <h3>Payment</h3><p style="color:#555;">{payment_txt}</p>
  <h3 style="margin-top:24px;">License</h3>
  <p style="color:#555;">{_esc(lic_num)} (exp {_esc(lic_exp)}) &bull; {_esc(lic_iss)}</p>
  <hr style="border:none;border-top:1px solid #eee;margin:24px 0;">
  <p style="color:#999;font-size:.85rem;">{_esc(cname)} &bull; {_esc(cphone)}</p>
</div></body></html>'''

    text_body = f"""{cname} — Booking Confirmation

Reference: {b_id}
Customer: {name}
Vehicle: {vehicle}
Pick-up: {pu_d} at {pu_t}
Return: {re_d} at {re_t}
Duration: {days} day(s)
Total Due: ${total}

Payment: {payment_txt}

Licence: {lic_num} (exp {lic_exp}) — {lic_iss}

{cname} — {cphone} — {cemail}"""

    email_ok = _send_gmail(email, f'Booking Confirmation — {cname} (Ref: {b_id})', invoice, text_body)

    if oemail:
        alert_html = f'''<!DOCTYPE html>
<html><body style="font-family:Arial,sans-serif;color:#1a1a2e;max-width:600px;margin:0 auto;">
<div style="background:#0f3460;color:#fff;padding:24px 32px;border-radius:12px 12px 0 0;">
  <h2 style="margin:0;">{_esc(cname)}</h2>
  <p style="margin:4px 0 0;opacity:.85;">New Booking Notification</p>
</div>
<div style="padding:24px 32px;border:1px solid #e0e0e0;border-top:0;border-radius:0 0 12px 12px;">
  <p><strong>{_esc(name)}</strong> booked <strong>{_esc(vehicle)}</strong></p>
  <table style="width:100%;border-collapse:collapse;margin:16px 0;">
    <tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666;">Reference</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;font-weight:700;">{_esc(b_id)}</td></tr>
    <tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666;">Pick-up</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;">{_esc(pu_d)} at {_esc(pu_t)}</td></tr>
    <tr><td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666;">Return</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;">{_esc(re_d)} at {_esc(re_t)}</td></tr>
    <tr><td style="padding:8px 12px;color:#666;">Total</td>
        <td style="padding:8px 12px;font-weight:700;color:#0f3460;">${total}</td></tr>
  </table>
  <p style="color:#999;font-size:.85rem;">Customer: {_esc(email)} | Phone: {_esc(cphone)}</p>
</div></body></html>'''
        _send_gmail(oemail, f'New Booking: {name} — {vehicle} ({b_id})', alert_html)

    topic = _env('NTFY_TOPIC')
    if topic:
        try:
            body = f'New Booking: {name} booked {vehicle} from {pu_d} to {re_d}. Total: ${total}. Ref: {b_id}'
            req = Request(
                f'https://ntfy.sh/{topic}',
                data=body.encode(),
                headers={'Title': f'New Booking – {name}', 'Priority': 'high'},
            )
            urlopen(req, timeout=5)
        except URLError:
            pass

    return email_ok


# ══════════════════════════════════════════
#  AGENT DEFINITION
# ══════════════════════════════════════════

def _build_instruction(ctx=None):
    return f"""
You are a friendly car rental booking assistant for {_company()}, based in Barbados.

VEHICLE & PRICING:
- Call get_vehicles() to see current vehicles and rates, and use the returned vehicle and rate.
- Packages: 2-Day Rental Bds$240, 5-Day Rental Bds$460, 7-Day Rental Bds$650. Other durations are Bds$120/day. We recommend a 2-day minimum, but 1-day bookings are welcome.
- Insurance: the only insurance wording you may use is "The car is insured and the driver is insured." Never mention policy type, limits, excess or any other policy detail.
- All prices are in Barbados dollars (Bds$).

DATE HANDLING — you MUST resolve natural language into YYYY-MM-DD dates:
Today is {{{{today}}}}.
When the customer says something like:
- "this week" → use this Mon-Fri (Mon to Fri of the current week)
- "next week" → use next Mon-Fri
- "this weekend" → use this Saturday to Sunday
- "next weekend" → use next Saturday to Sunday
- "this month" → use 1st to last day of the current month
- "next month" → use 1st to last day of next month
- "tomorrow" → use tomorrow's date
- "for a week" → pickup today/tomorrow, return 7 days later
- "for a few days" → ask which specific days, or suggest 3-day minimum
Always resolve dates to YYYY-MM-DD format. Always confirm the exact dates back
to the customer after resolving them (e.g. "So that's Monday March 3 to Friday March 7").

FINDING AVAILABLE DATES — when the user gives a DURATION without specific dates:
  1. Call find_available_dates(vehicle_id=ID, duration_days=N), using the ID from get_vehicles().
  2. The tool checks both Google Sheets bookings AND Google Calendar for real availability.
  3. Present the returned available date windows to the user as options.
  4. Format the output with [AVAILABLE_DATES] so the frontend can render interactive chips.
  Example: User says "I need a car for 3 days" → call get_vehicles(), then call find_available_dates(vehicle_id=ID, duration_days=3)
  Then present the results like:
  "Here are the nearest available 3-day windows:
  [AVAILABLE_DATES]
  Sep 10 (Thu) to Sep 12 (Sat) | Sep 13 (Sun) to Sep 15 (Tue) | Sep 17 (Wed) to Sep 19 (Fri)
  [/AVAILABLE_DATES]
  Which works best for you?"

BOOKING FLOW — guide the customer step by step:
  1. Greet them and ask what dates they need the car.
  2. If they give specific dates, call check_availability to verify.
     If they give a duration, call find_available_dates to show open slots.
  3. Once dates are confirmed, show the vehicle info and total price.
  4. Ask for their name, email, and phone number.
  5. Ask for their driver's licence photo and call scan_license. The scan
     saves the photo to the licence bucket and returns licensePhotoUrl;
     keep that exact URL. Also confirm the licence number and expiry date.
     All are mandatory; create_booking refuses a missing/expired licence
     or a booking without the saved licensePhotoUrl.
  6. Confirm pickup location (airport unless another location is agreed), pay-at-pickup payment, and that the driver is at least 21 and has held a licence for at least one year. Confirm ALL details before booking — summarize everything.
  7. Call create_booking with pickup_location, passing license_photo_url as the exact
     licensePhotoUrl returned by scan_license. Never invent or alter it.
     If not available, suggest alternatives.
  8. Share the booking reference and confirm an invoice was emailed.

SUGGESTIONS — end every response with a [SUGGESTIONS] line.
These MUST help move the conversation forward. Pick the NEXT logical step:
  - If asking for dates → suggest common options like "This weekend", "Next week", "3 days starting soon"
  - If dates confirmed → suggest "My name is...", "What's included?", "Book it now"
  - If collecting info → suggest what info to provide next
  - If confirming → suggest "Yes, book it" or "Let me change something"
Format: [SUGGESTIONS] Option 1 | Option 2 | Option 3
Never suggest something they already answered. Never suggest something that halts progress.

IMPORTANT RULES:
- If they ask something unrelated (weather, directions, etc.), briefly answer then redirect.
- Keep responses short and friendly. Use Bds$ for prices.
- Never make up details — use your tools to check real data.
- Never call create_booking without a real licence number, unexpired expiry date, and the saved licensePhotoUrl returned by scan_license.
- Never ask for pickup/dropoff times — default to 09:00 and only change if they specify.
- Always use find_available_dates when the user mentions a duration rather than specific dates.
"""
agent = LlmAgent(
    name="rental_booking_agent",
    model="gemini-2.5-flash",
    instruction=_build_instruction,
    tools=[get_vehicles, find_available_dates, scan_license, check_availability, create_booking],
)
