"""
Don's Rental — Cloud Run Backend
Proxies requests to Vertex AI Agent Engine + license OCR via Gemini.
"""

import calendar
import json
import math
import logging
import os
import re
from html import escape as html_escape
import base64
import hmac
import hashlib
import time
import threading
from contextlib import contextmanager
from datetime import datetime, date, timedelta
from typing import Optional

from google.api_core.exceptions import NotFound, PreconditionFailed
from googleapiclient.errors import HttpError
import uuid
import asyncio
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

# Load .env file in development (not available in Cloud Run)
from dotenv import load_dotenv
load_dotenv(os.path.join(os.path.dirname(__file__), '..', '.env'), override=True)

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, field_validator
from google.auth import default as google_default
from google.oauth2 import service_account
from googleapiclient.discovery import build
from google.cloud import storage as gcs_storage

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

AGENT_ENGINE = os.environ.get("AGENT_ENGINE", "")
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
PROJECT = os.environ.get("GOOGLE_CLOUD_PROJECT", "")
LOCATION = os.environ.get("GOOGLE_CLOUD_LOCATION", "us-central1")
SPREADSHEET_ID = os.environ.get("SPREADSHEET_ID", "")
GOOGLE_SHEETS_CREDENTIALS = os.environ.get("GOOGLE_SHEETS_CREDENTIALS", "")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "donsrental-license-photos")
GCS_PHOTOS_PREFIX = os.environ.get("GCS_PHOTOS_PREFIX", "license-photos")
MAIL_FROM = os.environ.get("MAIL_FROM", "bookings@onlineverywhere.com")
OWNER_EMAIL = os.environ.get("OWNER_EMAIL", "devon@onlineverywhere.com")
COMPANY_NAME = os.environ.get("COMPANY_NAME", "Don's Rental")
COMPANY_PHONE = os.environ.get("COMPANY_PHONE", "+1 (246) 268-2842")
# Hosted logo (frontend/public/dons-rental-logo.png, served by the site).
# Hosted URL rather than inline/base64: renders in Gmail/Outlook, keeps
# messages small; alt text carries the brand if images are blocked.
LOGO_URL = os.environ.get("LOGO_URL", "https://rentals.onlineverywhere.com/dons-rental-logo.png")
_SESSION_SECRET = os.environ.get("SESSION_SECRET")
if not _SESSION_SECRET:
    # Stable fallback so sessions survive restarts / multiple Cloud Run instances.
    # Random-per-instance secret caused intermittent admin 403s. Set SESSION_SECRET in Cloud Run for best practice.
    _seed = os.environ.get("ADMIN_KEY") or GOOGLE_SHEETS_CREDENTIALS or OWNER_EMAIL
    _SESSION_SECRET = hashlib.sha256(("donsrental-session:"+_seed).encode()).hexdigest()
    logger.warning("SESSION_SECRET not configured; using stable derived fallback")

app = FastAPI(title="Don's Rental Backend")

# ── Thread pool for blocking I/O operations ────────────
_executor = ThreadPoolExecutor(max_workers=4)

# ── Locks for concurrent Google Sheets operations ──────
_sheet_creation_lock = threading.Lock()
_reconcile_lock = threading.Lock()

# ── Thread-local Google Sheets clients ─────────────────────
# The discovery client uses httplib2, whose transport is not thread-safe.
_sheets_local = threading.local()

def _get_sheets():
    svc = getattr(_sheets_local, 'service', None)
    if svc:
        return svc
    if GOOGLE_SHEETS_CREDENTIALS:
        creds = service_account.Credentials.from_service_account_info(
            json.loads(GOOGLE_SHEETS_CREDENTIALS),
            scopes=['https://www.googleapis.com/auth/spreadsheets'],
        )
    else:
        creds, _ = google_default(scopes=['https://www.googleapis.com/auth/spreadsheets'])
    svc = build('sheets', 'v4', credentials=creds)
    _sheets_local.service = svc
    return svc

# ── Google Cloud Storage singleton ─────────────────────
_gcs_client = None

def _get_gcs():
    global _gcs_client
    if _gcs_client:
        return _gcs_client
    if GOOGLE_SHEETS_CREDENTIALS:
        creds = service_account.Credentials.from_service_account_info(
            json.loads(GOOGLE_SHEETS_CREDENTIALS),
            scopes=['https://www.googleapis.com/auth/cloud-platform'],
        )
        _gcs_client = gcs_storage.Client(credentials=creds)
    else:
        _gcs_client = gcs_storage.Client()
    return _gcs_client


class _DistributedLockUnavailable(RuntimeError):
    """Raised when another instance holds a requested distributed lock."""


class _GCSLease:
    """Cross-instance lease implemented with a conditionally-created GCS object."""

    def __init__(self, name: str, lease_seconds: int = 60):
        spreadsheet_key = hashlib.sha256(SPREADSHEET_ID.encode()).hexdigest()[:16]
        self._blob = _get_gcs().bucket(GCS_BUCKET).blob(
            f".donsrental-locks/{spreadsheet_key}/{name}.lock"
        )
        self._owner = uuid.uuid4().hex
        self._lease_seconds = lease_seconds
        self._generation = None
        self._stop = threading.Event()
        self._heartbeat_thread = None

    def _metadata(self) -> dict[str, str]:
        return {
            'owner': self._owner,
            'expires_at': str(time.time() + self._lease_seconds),
        }

    def acquire(self, timeout: float) -> bool:
        deadline = time.monotonic() + timeout
        while True:
            try:
                self._blob.metadata = self._metadata()
                self._blob.upload_from_string(
                    b'', content_type='application/octet-stream',
                    if_generation_match=0, timeout=10,
                )
                self._generation = self._blob.generation
                self._heartbeat_thread = threading.Thread(
                    target=self._heartbeat, daemon=True,
                    name='gcs-distributed-lock-heartbeat',
                )
                self._heartbeat_thread.start()
                return True
            except PreconditionFailed:
                if self._remove_expired_lock():
                    continue
                if time.monotonic() >= deadline:
                    return False
                time.sleep(min(0.2, max(0, deadline - time.monotonic())))

    def _remove_expired_lock(self) -> bool:
        try:
            self._blob.reload(timeout=10)
            expires_at = float((self._blob.metadata or {}).get('expires_at', 'inf'))
            if expires_at > time.time():
                return False
            self._blob.delete(
                if_generation_match=self._blob.generation, timeout=10,
            )
            return True
        except (NotFound, PreconditionFailed, ValueError):
            # The holder renewed/released the object, or the metadata was not
            # created by this lock implementation. Never delete it blindly.
            return False

    def _heartbeat(self):
        interval = max(1, self._lease_seconds // 3)
        while not self._stop.wait(interval):
            try:
                self._blob.metadata = self._metadata()
                self._blob.patch(
                    if_generation_match=self._generation, timeout=10,
                )
            except (NotFound, PreconditionFailed):
                logger.error("Lost distributed lock lease for %s", self._blob.name)
                return
            except Exception as e:
                # A later heartbeat can recover from a transient provider error
                # before the current lease expires.
                logger.warning("Could not renew distributed lock lease: %s", e)

    def release(self):
        self._stop.set()
        if self._heartbeat_thread:
            self._heartbeat_thread.join(timeout=12)
        if self._generation is None:
            return
        try:
            self._blob.delete(
                if_generation_match=self._generation, timeout=10,
            )
        except NotFound:
            pass
        except PreconditionFailed:
            logger.warning("Distributed lock lease changed before release")
        except Exception as e:
            # Do not mask the protected operation. The renewable lease expires
            # automatically if a transient provider failure prevents cleanup.
            logger.warning("Could not release distributed lock lease: %s", e)


@contextmanager
def _distributed_lock(name: str, timeout: float = 10):
    """Acquire a renewable cross-instance lock and always release it."""
    lease = _GCSLease(name)
    if not lease.acquire(timeout):
        raise _DistributedLockUnavailable(name)
    try:
        yield
    finally:
        lease.release()

# ── Google Calendar singleton ─────────────────────────
_calendar_svc = None
CALENDAR_ID = os.environ.get("GOOGLE_CALENDAR_ID", "primary")

def _get_calendar():
    global _calendar_svc
    if _calendar_svc:
        return _calendar_svc
    if GOOGLE_SHEETS_CREDENTIALS:
        creds = service_account.Credentials.from_service_account_info(
            json.loads(GOOGLE_SHEETS_CREDENTIALS),
            scopes=['https://www.googleapis.com/auth/calendar'],
        )
    else:
        creds, _ = google_default(scopes=['https://www.googleapis.com/auth/calendar'])
    _calendar_svc = build('calendar', 'v3', credentials=creds)
    return _calendar_svc

# ── Google Gmail singleton ─────────────────────────────
_gmail_svc = None

def _get_gmail():
    global _gmail_svc
    if _gmail_svc:
        return _gmail_svc
    if GOOGLE_SHEETS_CREDENTIALS:
        creds = service_account.Credentials.from_service_account_info(
            json.loads(GOOGLE_SHEETS_CREDENTIALS),
            scopes=['https://www.googleapis.com/auth/gmail.send'],
        )
        creds = creds.with_subject(MAIL_FROM)
    else:
        creds, _ = google_default(scopes=['https://www.googleapis.com/auth/gmail.send'])
    _gmail_svc = build('gmail', 'v1', credentials=creds)
    return _gmail_svc

class BookingRequest(BaseModel):
    vehicleId: str = ""
    customerName: str = ""
    customerEmail: str = ""
    customerPhone: str = ""
    customerAddress: str = ""
    pickupDate: str = ""
    pickupTime: str = ""
    returnDate: str = ""
    returnTime: str = ""
    pickupLocation: str = ""
    dropoffLocation: str = ""
    vehicleName: str = ""
    selectedPackage: str = ""
    licenseNumber: str = ""
    licenseExpiry: str = ""
    licenseIssuer: str = ""
    licenseClass: str = ""
    dateOfBirth: str = ""
    licenseIssueDate: str = ""
    additionalDriverName: str = ""
    additionalDriverLicenseNumber: str = ""
    totalDays: int = 1
    totalCost: float = 0
    licensePhotoUrl: str = ""

    @field_validator("customerEmail")
    @classmethod
    def validate_email(cls, v: str) -> str:
        if v and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", v):
            raise ValueError("Invalid email address")
        return v

    @field_validator("customerName")
    @classmethod
    def validate_name(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("Customer name is required")
        return v.strip()

    @field_validator("customerPhone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        digits = re.sub(r"\D", "", v or "")
        if len(digits) < 7 or len(digits) > 15 or set(digits) == {"0"} or digits == "2460000000":
            raise ValueError("A valid phone number is required")
        return v.strip()

    @field_validator("pickupDate", "returnDate")
    @classmethod
    def validate_date_not_empty(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("Date is required")
        return v


class OwnerInquiryRequest(BaseModel):
    ownerName: str = ""
    phone: str = ""
    email: str = ""
    make: str = ""
    model: str = ""
    year: int = 0
    registration: str = ""
    location: str = ""
    dailyRate: Optional[float] = None
    notes: str = ""
    vehicleRules: str = ""
    photoCount: int = 0
    photoUrls: list[str] = []
    photoPaths: list[str] = []

    @field_validator("ownerName", "phone", "make", "model")
    @classmethod
    def validate_required(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("This field is required")
        return v.strip()[:200]

    @field_validator("email")
    @classmethod
    def validate_owner_email(cls, v: str) -> str:
        v = (v or "").strip()
        if v and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", v):
            raise ValueError("Invalid email address")
        return v

    @field_validator("year")
    @classmethod
    def validate_year(cls, v: int) -> int:
        if v < 1990 or v > 2027:
            raise ValueError("Enter a valid vehicle year")
        return v

    @field_validator("notes", "vehicleRules", "registration", "location")
    @classmethod
    def validate_notes(cls, v: str) -> str:
        return (v or "").strip()[:2000]

    @field_validator("photoUrls")
    @classmethod
    def validate_photo_urls(cls, v: list[str]) -> list[str]:
        urls = [u.strip() for u in (v or []) if u and u.strip()]
        if len(urls) > 8:
            raise ValueError("A maximum of 8 photos is allowed")
        for u in urls:
            if len(u) > 2000 or not u.startswith("https://storage.googleapis.com/"):
                raise ValueError("Invalid photo URL")
        return urls

    @field_validator("photoPaths")
    @classmethod
    def validate_photo_paths(cls, v: list[str]) -> list[str]:
        paths = [x.strip() for x in (v or []) if x and x.strip()]
        if len(paths) > 8:
            raise ValueError("A maximum of 8 photos is allowed")
        for x in paths:
            if len(x) > 300 or not x.startswith("vehicle-photos/") or ".." in x:
                raise ValueError("Invalid photo path")
        return paths

class ScanLicenseRequest(BaseModel):
    image: str
def _add_to_calendar(req: BookingRequest, ref: str):
    """Add a booking as an event to Google Calendar."""
    if not GOOGLE_SHEETS_CREDENTIALS:
        logger.info("No credentials configured — skipping calendar event")
        return None
    try:
        svc = _get_calendar()
        pickup_dt = f"{req.pickupDate}T{req.pickupTime or '09:00'}:00"
        return_dt = f"{req.returnDate}T{req.returnTime or '17:00'}:00"
        event = {
            'summary': f'{ref} — {req.customerName}',
            'description': (
                f'Booking: {ref}\n'
                f'Customer: {req.customerName}\n'
                f'Email: {req.customerEmail}\n'
                f'Phone: {req.customerPhone}\n'
                f'Vehicle: {_vehicle_display_name(req)} ({req.vehicleId})\n'
                f'Pick-up: {req.pickupLocation or "not stated"} | Drop-off: {req.dropoffLocation or req.pickupLocation or "not stated"}\n'
                f'Licence: {req.licenseNumber}\n'
                f'Days: {req.totalDays} | Total: Bds${req.totalCost}'
            ),
            'visibility': 'private',
            'start': {
                'dateTime': pickup_dt,
                'timeZone': 'America/Barbados',
            },
            'end': {
                'dateTime': return_dt,
                'timeZone': 'America/Barbados',
            },
        }
        created = svc.events().insert(calendarId=CALENDAR_ID, body=event).execute()
        logger.info("Calendar event created: %s", created.get('htmlLink'))
        return created.get('id')
    except Exception as e:
        logger.warning("Calendar event failed: %s", e)
        return None

def _upload_photo_to_gcs(image_base64: str, prefix: str, ref: str = "") -> dict:
    """Upload a JPEG photo to the existing GCS bucket; return signed URL + path."""
    # Parse data URL and extract base64 data
    content_type = "image/jpeg"
    if "," in image_base64:
        header, image_base64 = image_base64.split(",", 1)
        # Only accept explicit JPEG data URLs
        if "data:" in header and "image/" in header:
            if "image/jpeg" not in header and "image/jpg" not in header:
                raise ValueError("Only JPEG images are supported")
            content_type = "image/jpeg"

    # Validate and decode base64
    try:
        image_bytes = base64.b64decode(image_base64, validate=True)
    except Exception as e:
        raise ValueError(f"Invalid base64 image data: {e}")

    # Enforce maximum image size (5 MB)
    MAX_IMAGE_SIZE = 5 * 1024 * 1024
    if len(image_bytes) > MAX_IMAGE_SIZE:
        raise ValueError(f"Image too large: {len(image_bytes)} bytes (max {MAX_IMAGE_SIZE})")

    blob_name = f"{prefix}/{ref or 'pending'}-{uuid.uuid4().hex[:8]}.jpg"
    try:
        client = _get_gcs()
        bucket = client.bucket(GCS_BUCKET)
        blob = bucket.blob(blob_name)
        # Add explicit timeout to upload operation (30 seconds)
        blob.upload_from_string(image_bytes, content_type=content_type, timeout=30)
        # Return a signed URL (7 days) so the link in Sheets is viewable
        url = blob.generate_signed_url(expiration=timedelta(days=7), method="GET")
        logger.info("Photo uploaded to GCS: %s", blob_name)
        return {"url": url, "bucket": GCS_BUCKET, "path": blob_name}
    except Exception as e:
        logger.error("GCS upload failed: %s", e)
        raise


def _upload_license_photo_to_gcs(image_base64: str, booking_ref: str = "") -> dict:
    """Upload a licence photo to GCS and return its signed URL and object path."""
    r = _upload_photo_to_gcs(image_base64, GCS_PHOTOS_PREFIX, booking_ref)
    return {"licensePhotoUrl": r["url"], "licensePhotoBucket": r["bucket"],
            "licensePhotoPath": r["path"]}

def _upload_to_gcs(image_base64: str, booking_ref: str = "") -> str:
    """Upload a licence photo to GCS and return its signed URL."""
    return _upload_license_photo_to_gcs(image_base64, booking_ref)["licensePhotoUrl"]

# ── Gmail API Email Helpers ────────────────────────────

def _send_gmail(to: str, subject: str, html_body: str, text_body: str, attachments=None) -> bool:
    """Send an email via Gmail API using the service account."""
    if not to:
        logger.warning("No recipient — skipping email")
        return False
    try:
        svc = _get_gmail()
        import base64 as b64
        from email.mime.text import MIMEText
        from email.mime.multipart import MIMEMultipart
        from email.mime.base import MIMEBase
        from email import encoders

        if attachments:
            msg = MIMEMultipart('mixed')
            alt = MIMEMultipart('alternative')
            alt.attach(MIMEText(text_body or '', 'plain', 'utf-8'))
            alt.attach(MIMEText(html_body, 'html', 'utf-8'))
            msg.attach(alt)
            for filename, content, mime_type in attachments:
                maintype, _, subtype = (mime_type or 'application/octet-stream').partition('/')
                part = MIMEBase(maintype, subtype or 'octet-stream')
                part.set_payload(content.encode('utf-8') if isinstance(content, str) else content)
                encoders.encode_base64(part)
                part.add_header('Content-Disposition', 'attachment', filename=filename)
                if maintype == 'text' and subtype == 'calendar':
                    part.set_param('method', 'PUBLISH')
                    part.set_param('charset', 'utf-8')
                    part.set_param('name', filename)
                msg.attach(part)
        else:
            msg = MIMEText(html_body, 'html')
        msg['to'] = to
        msg['from'] = MAIL_FROM
        msg['subject'] = subject

        raw = b64.urlsafe_b64encode(msg.as_bytes()).decode('utf-8')
        svc.users().messages().send(
            userId='me',
            body={'raw': raw},
        ).execute()
        logger.info("Email sent to %s: %s", to, subject)
        return True
    except Exception as e:
        logger.error("Gmail API failed for %s: %s", to, e)
        return False


def _escape_html(text: str) -> str:
    """Escape HTML special characters."""
    if not text:
        return ''
    return (str(text)
            .replace('&', '&amp;')
            .replace('<', '&lt;')
            .replace('>', '&gt;')
            .replace('"', '&quot;')
            .replace("'", '&#39;'))


def _format_date_display(date_val: str) -> str:
    """Format a YYYY-MM-DD date for display."""
    if not date_val:
        return ''
    try:
        d = datetime.strptime(date_val[:10], '%Y-%m-%d')
        return d.strftime('%d %b %Y')
    except Exception:
        return date_val


def _rental_days(pickup: str, return_date: str,
                 pickup_time: str = '09:00', return_time: str = '17:00') -> Optional[int]:
    """Rental days in 24-hour periods from pickup date+time to return
    date+time: same day (return after pickup) = 1, exactly 24 hours = 1,
    25 hours = 2. Returns None for an invalid range (return at or before
    pickup, or unparseable dates/times)."""
    try:
        p = datetime.strptime(f"{pickup[:10]} {(pickup_time or '09:00')[:5]}", '%Y-%m-%d %H:%M')
        r = datetime.strptime(f"{return_date[:10]} {(return_time or '17:00')[:5]}", '%Y-%m-%d %H:%M')
    except Exception:
        return None
    elapsed = (r - p).total_seconds()
    if elapsed <= 0:
        return None
    return max(1, math.ceil(elapsed / 86400))


def _calculate_days(pickup: str, return_date: str,
                    pickup_time: str = '09:00', return_time: str = '17:00') -> int:
    """Rental days for display/email paths; falls back to 1 if invalid.
    Pricing/validation paths use _rental_days and reject invalid ranges."""
    return _rental_days(pickup, return_date, pickup_time, return_time) or 1


def _email_logo_html(height: int = 48) -> str:
    """Don's Rental logo for email headers (hosted PNG, alt-text fallback)."""
    return (f'<img src="{_escape_html(LOGO_URL)}" alt="Don\'s Rental" '
            f'height="{height}" style="display:block;height:{height}px;width:auto;border:0;" />')


def _branded_email_html(body_html: str) -> str:
    """Wrap a simple transactional email body with the branded logo header."""
    return (f"<div style='font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1c1c1c'>"
            f"<div style='background:#1c1c1c;padding:16px 20px;border-bottom:4px solid #ffcc00'>"
            f"{_email_logo_html(44)}</div>"
            f"<div style='padding:20px'>{body_html}</div></div>")



def _vehicle_display_name(req: "BookingRequest") -> str:
    """Customer-facing vehicle name — never the internal id (v1 / own-*)."""
    name = (getattr(req, "vehicleName", "") or "").strip()
    if name and name != req.vehicleId:
        return name
    if (req.vehicleId or "v1") == "v1":
        return "Suzuki Swift"
    return "Rental Car"


# ── Add-to-calendar invites (customer + owner confirmations) ──
# Booking times are Barbados local (America/Barbados, UTC-4, no DST).
# Invites carry UTC times so they land correctly in any calendar/timezone.
# No licence, contact, address or DOB details go in the invite or link.

def _booking_utc_range(req: "BookingRequest"):
    """(start_utc, end_utc) naive datetimes, or None if unparseable."""
    try:
        start = datetime.strptime(f"{req.pickupDate[:10]} {(req.pickupTime or '09:00')[:5]}", '%Y-%m-%d %H:%M')
        end = datetime.strptime(f"{req.returnDate[:10]} {(req.returnTime or '17:00')[:5]}", '%Y-%m-%d %H:%M')
    except Exception:
        return None
    if end <= start:
        return None
    offset = timedelta(hours=4)  # America/Barbados = UTC-4 year-round
    return start + offset, end + offset

def _ics_escape(text: str) -> str:
    return (str(text or '').replace('\\', '\\\\').replace(';', '\\;')
            .replace(',', '\\,').replace('\r\n', '\\n').replace('\n', '\\n'))

def _ics_fold(line: str) -> str:
    """Fold a content line to <=73 octets per RFC 5545."""
    out, cur = [], ''
    for ch in line:
        if len((cur + ch).encode('utf-8')) > 73:
            out.append(cur); cur = ' ' + ch
        else:
            cur += ch
    out.append(cur)
    return '\r\n'.join(out)

def _calendar_invite(req: "BookingRequest", ref: str, audience: str, total_cost: float):
    """Return (ics_text, google_calendar_url) or (None, '') if dates invalid.

    audience: 'customer' or 'owner'. Description is audience-appropriate
    and contains no licence/contact/address details.
    """
    rng = _booking_utc_range(req)
    if not rng:
        return None, ''
    start_utc, end_utc = rng
    vehicle = _vehicle_display_name(req)
    location = req.pickupLocation or 'Barbados'
    if audience == 'owner':
        title = f"Don's Rental booking — {vehicle} ({ref})"
        commission, payout = _owner_payout_breakdown(total_cost) if total_cost else (0, 0)
        details = (f"Confirmed Don's Rental booking {ref}.\n"
                   f"Vehicle: {vehicle}\nRenter: {req.customerName}\n"
                   f"Pick-up: {req.pickupDate} {req.pickupTime or '09:00'} (Barbados time) — {location}\n"
                   f"Return: {req.returnDate} {req.returnTime or '17:00'} (Barbados time) — "
                   f"{req.dropoffLocation or location}\n"
                   + (f"Total: Bds${total_cost:.2f} · You receive (85%): Bds${payout:.2f}\n" if total_cost else "")
                   + f"Owner dashboard: {SITE_URL}/owner")
    else:
        title = f"Don's Rental pick-up — {vehicle} ({ref})"
        details = (f"Confirmed Don's Rental booking {ref}.\n"
                   f"Vehicle: {vehicle}\n"
                   f"Pick-up: {req.pickupDate} {req.pickupTime or '09:00'} (Barbados time) — {location}\n"
                   f"Return: {req.returnDate} {req.returnTime or '17:00'} (Barbados time) — "
                   f"{req.dropoffLocation or location}\n"
                   + (f"Total due at pick-up: Bds${total_cost:.2f}\n" if total_cost else "")
                   + f"{COMPANY_NAME} · {COMPANY_PHONE}")
    fmt = '%Y%m%dT%H%M%SZ'
    lines = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Don\'s Rental//Booking//EN',
        'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
        f"UID:{ref}-{audience}@rentals.onlineverywhere.com",
        f"DTSTAMP:{datetime.utcnow().strftime(fmt)}",
        f"DTSTART:{start_utc.strftime(fmt)}",
        f"DTEND:{end_utc.strftime(fmt)}",
        f"SUMMARY:{_ics_escape(title)}",
        f"DESCRIPTION:{_ics_escape(details)}",
        f"LOCATION:{_ics_escape(location)}",
        'STATUS:CONFIRMED',
        'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY',
        f"DESCRIPTION:{_ics_escape(title)}", 'END:VALARM',
        'END:VEVENT', 'END:VCALENDAR',
    ]
    ics = '\r\n'.join(_ics_fold(l) for l in lines) + '\r\n'
    from urllib.parse import urlencode
    google_url = 'https://calendar.google.com/calendar/render?' + urlencode({
        'action': 'TEMPLATE', 'text': title,
        'dates': f"{start_utc.strftime(fmt)}/{end_utc.strftime(fmt)}",
        'details': details, 'location': location, 'ctz': 'America/Barbados',
    })
    return ics, google_url

def _calendar_attachment(req, ref, audience, total_cost):
    ics, google_url = _calendar_invite(req, ref, audience, total_cost)
    attachments = [(f"dons-rental-{ref}.ics", ics, 'text/calendar')] if ics else None
    return attachments, google_url

def _send_customer_confirmation(req: BookingRequest, ref: str, total_cost: float) -> bool:
    """Send booking confirmation email to customer."""
    days = _calculate_days(req.pickupDate, req.returnDate, req.pickupTime, req.returnTime)
    cal_attachments, google_cal_url = _calendar_attachment(req, ref, 'customer', total_cost)
    subject = f"Booking Confirmation — {COMPANY_NAME} (Ref: {ref})"
    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f5f0;font-family:'Space Grotesk',Arial,Helvetica,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f0;padding:32px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border:2px solid #2d2d2d;overflow:hidden;">

  <!-- Header -->
  <tr><td style="background:#1a1a1a;padding:28px 40px 24px;border-bottom:4px solid #FFCC00;">
    <table width="100%" cellpadding="0" cellspacing="0"><tr>
      <td valign="middle">
        {_email_logo_html(52)}
      </td>
      <td style="text-align:right;vertical-align:middle;">
        
      </td>
    </tr></table>
  </td></tr>

  <!-- Confirmed Bar -->
  <tr><td style="background:#FFCC00;padding:14px 40px;">
    <table width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font-size:14px;font-weight:700;color:#1a1a1a;text-transform:uppercase;letter-spacing:1px;">&#10003;&nbsp; Booking Confirmed</td>
    </tr></table>
  </td></tr>

  <!-- Greeting -->
  <tr><td style="padding:32px 40px 8px;">
    <p style="margin:0;font-size:18px;color:#1a1a1a;font-weight:700;">Hi {_escape_html(req.customerName)},</p>
    <p style="margin:8px 0 0;font-size:14px;color:#5c5c5c;line-height:1.6;">Your vehicle is ready. Here are your booking details:</p>
  </td></tr>

  <!-- Trip Details -->
  <tr><td style="padding:16px 40px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #2d2d2d;">
      <tr><td style="background:#2d2d2d;padding:10px 20px;">
        <span style="color:#ffffff;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;">Trip Details</span>
      </td></tr>
      <tr><td style="padding:0;">
        <table width="100%" cellpadding="0" cellspacing="0">
          <tr><td style="padding:16px 20px;border-bottom:1px solid #f5f5f0;">
            <div style="font-size:11px;color:#5c5c5c;text-transform:uppercase;letter-spacing:1px;font-weight:600;">Vehicle</div>
            <div style="font-size:15px;color:#1a1a1a;font-weight:700;margin-top:4px;">{_escape_html(_vehicle_display_name(req))}</div>
          </td></tr>
          <tr><td style="padding:16px 20px;border-bottom:1px solid #f5f5f0;">
            <table width="100%" cellpadding="0" cellspacing="0"><tr>
              <td width="50%" style="vertical-align:top;">
                <div style="font-size:11px;color:#5c5c5c;text-transform:uppercase;letter-spacing:1px;font-weight:600;">Pick-up</div>
                <div style="font-size:15px;color:#1a1a1a;font-weight:700;margin-top:4px;">{_format_date_display(req.pickupDate)}</div>
                <div style="font-size:13px;color:#5c5c5c;margin-top:2px;">{_escape_html(req.pickupTime or '09:00')}</div>
              </td>
              <td width="50%" style="vertical-align:top;">
                <div style="font-size:11px;color:#5c5c5c;text-transform:uppercase;letter-spacing:1px;font-weight:600;">Return</div>
                <div style="font-size:15px;color:#1a1a1a;font-weight:700;margin-top:4px;">{_format_date_display(req.returnDate)}</div>
                <div style="font-size:13px;color:#5c5c5c;margin-top:2px;">{_escape_html(req.returnTime or '17:00')}</div>
              </td>
            </tr></table>
          </td></tr>
          <tr><td style="padding:16px 20px;">
            <div style="font-size:11px;color:#5c5c5c;text-transform:uppercase;letter-spacing:1px;font-weight:600;">Duration</div>
            <div style="font-size:15px;color:#1a1a1a;font-weight:700;margin-top:4px;">{days} day(s)</div>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </td></tr>

  <!-- License Info -->
  <tr><td style="padding:0 40px 16px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #2d2d2d;">
      <tr><td style="background:#f5f5f0;padding:10px 20px;border-bottom:2px solid #2d2d2d;">
        <span style="font-size:12px;color:#5c5c5c;font-weight:700;text-transform:uppercase;letter-spacing:1px;">Licence on File</span>
      </td></tr>
      <tr><td style="padding:16px 20px;">
        <span style="font-size:14px;color:#1a1a1a;font-weight:600;">{_escape_html(req.licenseNumber)}</span>
        <span style="font-size:13px;color:#5c5c5c;margin:0 8px;">&bull;</span>
        <span style="font-size:13px;color:#5c5c5c;">Exp {_escape_html(req.licenseExpiry)}</span>
        <span style="font-size:13px;color:#5c5c5c;margin:0 8px;">&bull;</span>
        <span style="font-size:13px;color:#5c5c5c;">{_escape_html(req.licenseIssuer)}</span>
      </td></tr>
    </table>
  </td></tr>

  <!-- Booking Summary -->
  <tr><td style="padding:0 40px 24px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #2d2d2d;">
      <tr><td style="background:#1a1a1a;padding:12px 20px;">
        <span style="color:#FFCC00;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;">Booking Summary</span>
      </td></tr>
      <tr><td style="padding:20px;">
        <table width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#5c5c5c;">Reference</td>
            <td style="padding:6px 0;font-size:13px;color:#1a1a1a;font-weight:700;text-align:right;">{_escape_html(ref)}</td>
          </tr>
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#5c5c5c;">Vehicle</td>
            <td style="padding:6px 0;font-size:13px;color:#1a1a1a;font-weight:600;text-align:right;">{_escape_html(_vehicle_display_name(req))}</td>
          </tr>
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#5c5c5c;">Duration</td>
            <td style="padding:6px 0;font-size:13px;color:#1a1a1a;font-weight:600;text-align:right;">{days} day(s)</td>
          </tr>
          <tr><td colspan="2" style="padding:8px 0;"><div style="border-top:2px solid #2d2d2d;"></div></td></tr>
          <tr>
            <td style="padding:6px 0;font-size:14px;color:#1a1a1a;font-weight:700;">Total Due</td>
            <td style="padding:6px 0;font-size:22px;color:#1a1a1a;font-weight:800;text-align:right;">Bds${total_cost:.2f}</td>
          </tr>
        </table>
        <div style="margin-top:12px;padding:10px 14px;background:#f5f5f0;border:1px solid #e0e0e0;">
          <span style="font-size:12px;color:#5c5c5c;">Pay at pick-up &mdash; Cash or Card accepted</span>
        </div>
      </td></tr>
    </table>
  </td></tr>

  <!-- Add to Calendar -->
  <tr><td style="padding:0 40px 24px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #2d2d2d;">
      <tr><td style="background:#1a1a1a;padding:12px 20px;">
        <span style="color:#FFCC00;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;">Add to Your Calendar</span>
      </td></tr>
      <tr><td style="padding:20px;text-align:center;">
        <p style="margin:0 0 12px;font-size:14px;color:#5c5c5c;line-height:1.5;">Save your pick-up and return (Barbados time) to your own calendar. The calendar file is also attached to this email.</p>
        <a href="{_escape_html(google_cal_url)}" style="display:inline-block;background:#FFCC00;border:2px solid #1a1a1a;color:#1a1a1a;padding:12px 28px;font-weight:800;text-decoration:none;">Add to Google Calendar</a>
        <p style="margin:12px 0 0;font-size:12px;color:#999;">Apple / Outlook: open the attached .ics file</p>
      </td></tr>
    </table>
  </td></tr>

  <!-- Pay Online -->
  <tr><td style="padding:0 40px 24px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #2d2d2d;">
      <tr><td style="background:#1a1a1a;padding:12px 20px;">
        <span style="color:#FFCC00;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;">Pay Online</span>
      </td></tr>
      <tr><td style="padding:20px;text-align:center;">
        <p style="margin:0 0 12px;font-size:14px;color:#5c5c5c;line-height:1.5;">Scan the QR code below to pay via <strong>CIBC 1stPay</strong></p>
        <img src="https://storage.googleapis.com/donsrental-license-photos/cibc-1stpay-qr.png" alt="CIBC 1stPay QR Code" width="220" style="display:block;margin:0 auto;border:2px solid #2d2d2d;" />
        <p style="margin:12px 0 0;font-size:12px;color:#999;">Include your booking reference in the payment memo</p>
      </td></tr>
    </table>
  </td></tr>

  <!-- Footer -->
  <tr><td style="background:#1a1a1a;padding:24px 40px;border-top:4px solid #FFCC00;">
    <p style="margin:0;font-size:13px;color:#999;line-height:1.6;">
      {_escape_html(COMPANY_NAME)} &bull; {_escape_html(COMPANY_PHONE)}<br>
      <a href="mailto:{_escape_html(MAIL_FROM)}" style="color:#FFCC00;text-decoration:none;">{_escape_html(MAIL_FROM)}</a>
    </p>
    <p style="margin:12px 0 0;font-size:11px;color:#666;">
      <a href="https://onlineverywhere.com/privacy" style="color:#FFCC00;text-decoration:none;">Privacy Policy</a>
      &nbsp;&bull;&nbsp;
      <a href="https://onlineverywhere.com/terms" style="color:#FFCC00;text-decoration:none;">Terms &amp; Conditions</a>
    </p>
    <p style="margin:12px 0 0;font-size:11px;color:#666;">Thank you for choosing us. Safe travels!</p>
  </td></tr>

</table>
</td></tr>
</table>
</body></html>"""

    text_body = f"""{COMPANY_NAME} — Booking Confirmation

Reference: {ref}
Customer: {req.customerName}
Vehicle: {_vehicle_display_name(req)}
Pick-up: {_format_date_display(req.pickupDate)} at {req.pickupTime or '09:00'} — {req.pickupLocation or 'to be confirmed'}
Return: {_format_date_display(req.returnDate)} at {req.returnTime or '17:00'} — {req.dropoffLocation or req.pickupLocation or 'to be confirmed'}
Duration: {days} day(s)
Total Due: Bds${total_cost:.2f}

Payment: Pay when you pick up the vehicle. We accept cash and card.

Licence: {req.licenseNumber} (exp {req.licenseExpiry}) \u2022 {req.licenseIssuer}

{COMPANY_NAME} \u2022 {COMPANY_PHONE} \u2022 {MAIL_FROM}

Add to your calendar: {google_cal_url}
(A calendar .ics file is also attached — open it for Apple/Outlook.)"""

    return _send_gmail(req.customerEmail, subject, html_body, text_body,
                       attachments=cal_attachments)


def _send_owner_notification(req: BookingRequest, ref: str, total_cost: float) -> bool:
    """Send new booking notification email to owner."""
    days = _calculate_days(req.pickupDate, req.returnDate, req.pickupTime, req.returnTime)
    subject = f"New Booking: {req.customerName} — {_vehicle_display_name(req)} ({ref})"

    text_body = f"""New booking received!

Reference: {ref}
Customer: {req.customerName}
Email: {req.customerEmail}
Phone: {req.customerPhone}
Vehicle: {_vehicle_display_name(req)}
Pick-up: {_format_date_display(req.pickupDate)} at {req.pickupTime or '09:00'} — {req.pickupLocation or 'not stated'}
Return: {_format_date_display(req.returnDate)} at {req.returnTime or '17:00'} — {req.dropoffLocation or req.pickupLocation or 'not stated'}
Duration: {days} day(s)
Total: Bds${total_cost:.2f}
Licence: {req.licenseNumber} (exp {req.licenseExpiry})

View in sheet: https://docs.google.com/spreadsheets/d/{SPREADSHEET_ID}/edit"""

    cal_attachments, google_cal_url = _calendar_attachment(req, ref, 'owner', total_cost)
    if google_cal_url:
        text_body += f"\n\nAdd to your calendar: {google_cal_url}\n(A calendar .ics file is also attached.)"
    html_body = _branded_email_html(
        _escape_html(text_body).replace(chr(10), "<br>")
        + (f'<p><a href="{_escape_html(google_cal_url)}">Add to Google Calendar</a></p>' if google_cal_url else ''))
    return _send_gmail(OWNER_EMAIL, subject, html_body, text_body,
                       attachments=cal_attachments)


def _send_booking_emails(req: BookingRequest, ref: str, total_cost: float) -> None:
    """Send both customer confirmation and owner notification emails."""
    _send_customer_confirmation(req, ref, total_cost)
    _send_owner_notification(req, ref, total_cost)


# ── In-memory booking store (backed by Google Sheets in prod) ──
_bookings: list[dict] = []  # Deprecated — Sheet is source of truth

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://rentals.onlineverywhere.com",
        "https://donsrental-wof62rve3a-ew.a.run.app",
        # GitHub Pages preview frontend calls this API cross-origin;
        # without this origin every preview API call fails CORS preflight
        # (e.g. calendar "Could not load booked dates" on preview only).
        "https://drawkcabdevon-dev.github.io",
        "http://localhost:5173",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Compress text responses (HTML/CSS/JS/JSON) — the landing page ships ~676 KB
# of uncompressed assets without this.
app.add_middleware(GZipMiddleware, minimum_size=1000)

# ── Simple in-memory rate limiter ──────────────────────
class RateLimiter:
    """Token-bucket rate limiter. Allows `max_requests` per `window_seconds` per IP."""
    def __init__(self, max_requests: int = 30, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, list[float]] = defaultdict(list)

    def _client_ip(self, request: Request) -> str:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()
        return request.client.host if request.client else "unknown"

    def is_allowed(self, request: Request) -> bool:
        ip = self._client_ip(request)
        now = datetime.utcnow().timestamp()
        window_start = now - self.window_seconds
        self._hits[ip] = [t for t in self._hits[ip] if t > window_start]
        if len(self._hits[ip]) >= self.max_requests:
            return False
        self._hits[ip].append(now)
        return True

_rate_limiter = RateLimiter(max_requests=30, window_seconds=60)

@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    # Only rate-limit mutation endpoints (POST), skip GETs and health checks
    if request.method == "POST" and not request.url.path.startswith("/api/health"):
        if not _rate_limiter.is_allowed(request):
            raise HTTPException(429, "Too many requests. Please try again shortly.")
    return await call_next(request)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    """Baseline response hardening for every route (HSTS, nosniff, frame, referrer)."""
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Content-Security-Policy", "frame-ancestors 'self'")
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    if proto == "https":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response

class ChatRequest(BaseModel):
    message: str
    session_id: str = ""

class ChatResponse(BaseModel):
    response: str
    booking_ref: str = ""
    session_id: str

class PhotoUploadRequest(BaseModel):
    image: str
    bookingRef: str = ""

MDS_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token"

def _get_token() -> str:
    import requests as rq
    resp = rq.get(
        MDS_URL,
        headers={"Metadata-Flavor": "Google"},
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()["access_token"]

def _extract_booking_ref(text: str) -> str:
    m = re.search(r'(BK[-:][A-Z0-9]+)', text, re.I)
    return m.group(1).upper() if m else ""

_CHAT_SESSION_SECRET = hmac.new(
    _SESSION_SECRET.encode(), b"chat-session", hashlib.sha256
).hexdigest()
_CHAT_SESSION_MAX_AGE = 30 * 24 * 60 * 60

def _make_chat_session_token(principal_id: str, agent_session_id: str = "") -> str:
    # agent_session_id is the real Agent Engine session created via
    # async_create_session; empty only for legacy tokens minted before
    # that session existed. It is signed, so clients cannot substitute
    # another customer's session.
    payload = f"chat:{principal_id}:{agent_session_id}:{int(time.time())}"
    signature = hmac.new(
        _CHAT_SESSION_SECRET.encode(), payload.encode(), hashlib.sha256
    ).hexdigest()
    encoded = base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")
    return f"{encoded}.{signature}"

def _verify_chat_session_token(token: str) -> Optional[tuple[str, str]]:
    try:
        encoded, signature = token.rsplit(".", 1)
        payload = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)).decode()
        expected = hmac.new(
            _CHAT_SESSION_SECRET.encode(), payload.encode(), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(signature, expected):
            return None
        parts = payload.split(":")
        if len(parts) == 3:  # legacy token: no Agent Engine session yet
            prefix, principal_id, issued_at = parts
            agent_session_id = ""
        elif len(parts) == 4:
            prefix, principal_id, agent_session_id, issued_at = parts
        else:
            return None
        age = int(time.time()) - int(issued_at)
        if prefix != "chat" or not principal_id or age < 0 or age > _CHAT_SESSION_MAX_AGE:
            return None
        return principal_id, agent_session_id
    except (ValueError, TypeError, UnicodeDecodeError):
        return None

async def _create_agent_session(client: httpx.AsyncClient, headers: dict, principal_id: str) -> str:
    """Create a real Agent Engine session and return its id.

    Agent Engine rejects a streamQuery whose session_id it did not
    create (400 unknown session_id), so the backend must not invent
    one from the chat principal. AdkApp exposes async_create_session;
    older deployments named it create_session, hence the fallback.
    """
    url = f"https://{LOCATION}-aiplatform.googleapis.com/v1beta1/{AGENT_ENGINE}:query"
    last_error = ""
    for class_method in ("async_create_session", "create_session"):
        resp = await client.post(
            url,
            json={"class_method": class_method, "input": {"user_id": principal_id}},
            headers=headers,
        )
        if resp.status_code == 200:
            output = resp.json().get("output") or {}
            session_id = output.get("id") or output.get("session_id") or output.get("sessionId")
            if session_id:
                return str(session_id)
            last_error = "create_session response had no session id"
            break
        last_error = f"{class_method} -> {resp.status_code}: {resp.text[:300]}"
        if resp.status_code not in (400, 404):
            break
    logger.error("Agent session creation failed: %s", last_error)
    raise HTTPException(502, "Chat assistant could not confirm that just now. Please try again.")


async def _stream_agent(client: httpx.AsyncClient, headers: dict, message: str,
                        principal_id: str, agent_session_id: str) -> tuple[Optional[str], bool]:
    """Stream one agent reply. Returns (text, session_stale).

    session_stale is True when Agent Engine says the session is
    unknown/expired, so the caller can create a fresh one and retry
    once instead of failing every message in that conversation.
    """
    url = f"https://{LOCATION}-aiplatform.googleapis.com/v1beta1/{AGENT_ENGINE}:streamQuery"
    body = {
        "input": {
            "message": message,
            "user_id": principal_id,
            "session_id": agent_session_id,
        },
    }
    async with client.stream("POST", url, json=body, headers=headers) as resp:
        if resp.status_code != 200:
            text = (await resp.aread()).decode(errors="replace")
            logger.error("Agent Engine error %s: %s", resp.status_code, text[:500])
            stale = resp.status_code in (400, 404) and "session" in text.lower()
            return None, stale
        parts = []
        agent_error = None
        async for line in resp.aiter_lines():
            if not line:
                continue
            try:
                chunk = json.loads(line)
            except json.JSONDecodeError:
                continue
            if "error_code" in chunk:
                # Do not return partial text (e.g. "Let me check...")
                # as a successful reply when the agent/tool failed:
                # the customer would see checking with no confirmation.
                agent_error = chunk
                logger.warning("Agent error: %s - %s", chunk.get("error_code"), chunk.get("error_message"))
                continue
            content = chunk.get("content") or {}
            for p in content.get("parts", []):
                if "text" in p:
                    parts.append(p["text"])
        text = " ".join(parts).strip()
        if agent_error is not None or not text:
            return None, False
        return text, False


async def _query_agent(message: str, principal_id: str, agent_session_id: str = "") -> tuple[str, str]:
    if not AGENT_ENGINE:
        raise HTTPException(503, "Agent Engine not configured (set AGENT_ENGINE env var)")

    token = _get_token()
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=50) as client:
        if not agent_session_id:
            agent_session_id = await _create_agent_session(client, headers, principal_id)
        text, stale = await _stream_agent(client, headers, message, principal_id, agent_session_id)
        if stale:
            agent_session_id = await _create_agent_session(client, headers, principal_id)
            text, _ = await _stream_agent(client, headers, message, principal_id, agent_session_id)
        if not text:
            raise HTTPException(502, "Chat assistant could not confirm that just now. Please try again.")
        return text, agent_session_id


def _chat_dates(message: str) -> list:
    """Dates a customer typed: ISO (2026-12-20) or Dec 20, 2026 / 20 Dec."""
    found = []
    for m in re.finditer(r"\b(\d{4})-(\d{2})-(\d{2})\b", message):
        try: found.append(date(int(m.group(1)), int(m.group(2)), int(m.group(3))))
        except ValueError: pass
    if len(found) >= 2:
        return found[:2]
    months = {m: i + 1 for i, m in enumerate(
        ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"])}
    today = date.today()
    for m in re.finditer(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?", message, re.I):
        year = int(m.group(3)) if m.group(3) else today.year
        try:
            d = date(year, months[m.group(1).lower()[:3]], int(m.group(2)))
        except ValueError:
            continue
        if not m.group(3) and d < today:
            d = date(year + 1, d.month, d.day)
        found.append(d)
    return found[:2]


def _clean_agent_text(text: str) -> str:
    # Agent Engine content still says "Standard Rental Car" and invents
    # weekend/weekly specials; fleet truth is one Suzuki Swift, Bds$120.
    text = re.sub(r"Standard Rental Car", "Suzuki Swift", text, flags=re.I)
    text = re.sub(r"[^.!?]*\b(weekend|weekly|specials?|packages?)\b[^.!?]*[.!?]", " ", text, flags=re.I)
    return re.sub(r"\s{2,}", " ", text).strip()


async def _deterministic_chat_reply(message: str):
    """Fleet/rate/availability from live data, not the agent: the deployed
    agent answered 'available' for booked dates and named the wrong car
    (2026-12-17). Returns None to fall through to the agent."""
    low = message.lower()
    dates = _chat_dates(message)
    if len(dates) == 2 and re.search(r"avail|book|rent|need|total|price|cost|from|car", low):
        pickup, ret = dates
        if ret < pickup:
            return "Your return date is before your pick-up date — could you check those dates?"
        result = await asyncio.to_thread(
            _check_availability_sync,
            CheckAvailabilityRequest(pickupDate=pickup.isoformat(),
                                     returnDate=ret.isoformat(), vehicleId="v1"))
        span = f"{pickup:%d %b %Y} to {ret:%d %b %Y}"
        if result.get("available"):
            times = re.findall(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", low)
            if len(times) >= 2:
                def _t(t):
                    h = int(t[0]) % 12 + (12 if t[2] == "pm" else 0)
                    return f"{h:02d}:{t[1] or '00'}"
                pt, rt = _t(times[0]), _t(times[1])
                days = _calculate_days(pickup.isoformat(), ret.isoformat(), pt, rt)
                hours = (datetime.fromisoformat(f"{ret}T{rt}") -
                         datetime.fromisoformat(f"{pickup}T{pt}")).total_seconds() / 3600
                return (f"Yes — our Suzuki Swift is available {pickup:%d %b %Y} {pt} "
                        f"to {ret:%d %b %Y} {rt}. That's {hours:g} hours, counted in "
                        f"24-hour periods = {days} day{'s' if days != 1 else ''} × "
                        f"Bds$120 = Bds${days * 120} total. Tap Book to reserve it.")
            return (f"Yes — our Suzuki Swift is available {span} at "
                    f"Bds$120/day. We recommend a 2-day minimum, but 1-day "
                    "bookings are welcome; I can only quote "
                    f"the days and total once I have your exact pick-up and "
                    f"return times, because rental days count in 24-hour "
                    f"periods. What times were you thinking?")
        return (f"Sorry — our Suzuki Swift is already booked for part of {span}. "
                f"Other listed vehicles may be free for those dates — "
                f"check the Fleet section on our homepage, or try different "
                f"dates and I'll check the Swift again straight away.")
    if re.search(r"\binsurance\b", low):
        return ("Yes — basic insurance is included in the Bds$120/day rate for "
                "our Suzuki Swift. An excess may apply if there is damage or theft.")
    if re.search(r"\b(weekend|weekly|specials?|packages?|discounts?)\b", low):
        return ("We quote our Suzuki Swift at the standard Bds$120/day, counted in "
                "24-hour periods from your exact pick-up time to your exact return "
                "time. Tell me those dates and times and I'll show the calculation.")
    if re.search(r"\b(tell me about|about the car|what car|which car)\b", low):
        return ("Our car is a Suzuki Swift — automatic, air-conditioned, seats five — "
                "at Bds$120/day. We recommend a 2-day minimum, but 1-day bookings "
                "are welcome. Tell me your pick-up and return dates and times "
                "and I'll check availability and show the total calculation.")
    if re.search(r"\b(cars?|vehicles?|fleet|daily rate|rate|price|cost per day)\b", low) \
            and not re.search(r"my name|licen[cs]e|phone|email", low):
        return ("We have one car: a Suzuki Swift at Bds$120/day. We recommend "
                "a 2-day minimum, but 1-day bookings are welcome. "
                "Tell me your pick-up and return dates and I'll check availability.")
    return None


@app.post("/api/chat")
async def chat(req: ChatRequest):
    verified = _verify_chat_session_token(req.session_id) if req.session_id else None
    principal_id, agent_session_id = verified if verified else (f"chat_{uuid.uuid4().hex}", "")
    try:
        deterministic = await _deterministic_chat_reply(req.message)
    except Exception as e:
        logger.warning("Deterministic chat reply failed, using agent: %s", e)
        deterministic = None
    if deterministic:
        return ChatResponse(response=deterministic, booking_ref="",
                            session_id=_make_chat_session_token(principal_id, agent_session_id))
    logger.info("Sending to agent (principal=%s): %s", principal_id, req.message[:100])
    try:
        text, agent_session_id = await _query_agent(req.message, principal_id, agent_session_id)
        text = _clean_agent_text(text)
        session_token = _make_chat_session_token(principal_id, agent_session_id)
        ref = _extract_booking_ref(text)
        logger.info("Agent response (len=%d, ref=%s)", len(text), ref or "none")
        return ChatResponse(response=text, booking_ref=ref, session_id=session_token)
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Agent query failed: %s", e)
        raise HTTPException(502, f"Agent error: {e}")

@app.get("/api/health")
async def health():
    return {"status": "ok", "engine_configured": bool(AGENT_ENGINE)}

VEHICLES_FALLBACK = [
    {
        "id": "v1",
        "name": "Suzuki Swift",
        "rate": 120,
        "seats": 5,
        "transmission": "automatic",
        "fuelType": "petrol",
        "description": "Clean, reliable Suzuki Swift for getting around Barbados. Airport pickup, automatic, air conditioning.",
        "imageUrl": "/vehicle.webp",
        "imageUrls": ["/vehicle.webp"],
        "features": ["Air Conditioning", "Airport Pickup", "Automatic", "5 Seats"],
    }
]

def _normalize_features(value) -> list[str]:
    """Sheet stores features as a plain string; API must always return a list."""
    if isinstance(value, (list, tuple)):
        items = [str(x).strip() for x in value]
    elif isinstance(value, str):
        items = [x.strip() for x in value.replace(';', ',').replace('|', ',').replace('\n', ',').split(',')]
    else:
        items = []
    return [x for x in items if x] or ["Air Conditioning"]

def _fetch_vehicles_from_sheet() -> list[dict]:
    if not SPREADSHEET_ID:
        return VEHICLES_FALLBACK
    try:
        svc = _get_sheets()
        result = svc.spreadsheets().values().get(
            spreadsheetId=SPREADSHEET_ID, range='Vehicles!A:Z',
        ).execute()
        rows = result.get('values', [])
        if len(rows) < 2:
            return VEHICLES_FALLBACK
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
        # Ensure every vehicle has required frontend fields
        _vehicle_defaults = {
            "features": ["Air Conditioning"],
            "description": "",
            "imageUrl": "",
            "icon": "",
            "fuelType": "petrol",
        }
        for v in vehicles:
            for key, default in _vehicle_defaults.items():
                if key not in v or not v[key]:
                    v[key] = default
            v["features"] = _normalize_features(v.get("features"))
            # Normalize lowercase sheet headers → frontend names
            if "fueltype" in v and "fuelType" not in v:
                v["fuelType"] = v.pop("fueltype")
            if v.get("imageurl"):
                v["imageUrl"] = v.pop("imageurl")
            # Multiple owner photos: prefer permanent paths (re-signed fresh),
            # fall back to stored URLs, then the single imageUrl.
            _paths = [x.strip() for x in str(v.pop("imagepaths", "") or "").splitlines() if x.strip()]
            _urls = [x.strip() for x in str(v.pop("imageurls", "") or "").splitlines() if x.strip()]
            _signed = [_signed_photo_url(x) for x in _paths]
            v["imageUrls"] = [u for u in _signed if u] or _urls or ([v["imageUrl"]] if v.get("imageUrl") else [])
            if v["imageUrls"]:
                v["imageUrl"] = v["imageUrls"][0]
        return vehicles if vehicles else VEHICLES_FALLBACK
    except Exception as e:
        logger.warning("Could not read vehicles from sheet: %s", e)
        return VEHICLES_FALLBACK

_SHEET_TO_FRONTEND = {
    'custName': 'customerName',
    'custEmail': 'customerEmail',
    'custPhone': 'customerPhone',
    'custAddress': 'customerAddress',
    'licenseNum': 'licenseNumber',
    'totalAmount': 'totalCost',
    'totalDays': 'totalDays',
    'createdAt': 'created',
    'bookingstatus': 'status',
    'pickupdate': 'pickupDate',
    'returndate': 'returnDate',
    'pickuptime': 'pickupTime',
    'returntime': 'returnTime',
    'totaldays': 'totalDays',
    'vehicleid': 'vehicleId',
    'vehicleName': 'vehicleName',
    'licenseexpiry': 'licenseExpiry',
    'licenseissuer': 'licenseIssuer',
    'licenseclass': 'licenseClass',
    'licensephotourl': 'licensePhotoUrl',
    'paymentmethod': 'paymentMethod',
    'invoicesentat': 'invoiceSentAt',
}

# Availability hot-path caches: check-availability was timing out (~20s)
# because every call re-read the whole Bookings sheet, swept lead expiry
# and fetched Calendar sequentially, all blocking the event loop.
_AVAIL_CACHE: dict = {}
_AVAIL_CACHE_LOCK = threading.Lock()
_AVAIL_TTL = 30  # seconds; booking creation still re-checks live sheet

def _cached(key, loader, ttl=_AVAIL_TTL):
    now = time.time()
    with _AVAIL_CACHE_LOCK:
        hit = _AVAIL_CACHE.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    value = loader()
    with _AVAIL_CACHE_LOCK:
        _AVAIL_CACHE[key] = (now, value)
    return value

def _calendar_event_vehicle_id(event: dict) -> str:
    """Vehicle id from a booking event description, '' if none stated
    (maintenance/blocked dates with no vehicle block every vehicle)."""
    desc = str(event.get('description') or '')
    m = re.search(r'Vehicle:[^\n]*\(([A-Za-z0-9_-]+)\)', desc)
    if m:
        return m.group(1)
    m = re.search(r'Vehicle:\s*([A-Za-z0-9_-]+)\s*$', desc, re.M)
    return m.group(1) if m else ''

def _fetch_bookings_from_sheet_live() -> list[dict]:
    if not SPREADSHEET_ID:
        return []
    try:
        svc = _get_sheets()
        result = svc.spreadsheets().values().get(
            spreadsheetId=SPREADSHEET_ID, range='Bookings!A:AZ',
        ).execute()
        rows = result.get('values', [])
        if len(rows) < 2:
            return []
        headers = [h.strip() for h in rows[0]]
        bookings = []
        for row in rows[1:]:
            obj = {}
            for i, h in enumerate(headers):
                val = row[i] if i < len(row) else ''
                frontend_key = _SHEET_TO_FRONTEND.get(h, h)
                obj[frontend_key] = val
            # Compute totalDays if missing
            if not obj.get('totalDays') and obj.get('pickupDate') and obj.get('returnDate'):
                try:
                    obj['totalDays'] = _calculate_days(
                        obj['pickupDate'], obj['returnDate'],
                        obj.get('pickupTime') or '09:00',
                        obj.get('returnTime') or '17:00')
                except Exception:
                    obj['totalDays'] = 0
            bookings.append(obj)
        return bookings
    except Exception as e:
        logger.warning("Could not read bookings from sheet: %s", e)
        return []

def _fetch_bookings_from_sheet() -> list[dict]:
    return _cached('bookings', _fetch_bookings_from_sheet_live)

def _parse_date(d: str) -> Optional[date]:
    try:
        return datetime.strptime(d, "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return None

def _parse_license_expiry(value: str) -> Optional[date]:
    """Parse a licence expiry in the formats collected by the site/agent."""
    if not value:
        return None
    v = str(value).strip()
    if not v:
        return None

    parsed = _parse_date(v)
    if parsed:
        return parsed

    # Year-only or month-year values are treated as valid through the end
    # of that period, matching the agent's licence scanner normalisation.
    m = re.fullmatch(r"(\d{4})", v)
    if m:
        try:
            return date(int(m.group(1)), 12, 31)
        except ValueError:
            return None
    m = re.fullmatch(r"([A-Za-z]+)\s+(\d{4})", v)
    if m:
        try:
            month = datetime.strptime(m.group(1)[:3], "%b").month
            year = int(m.group(2))
            return date(year, month, calendar.monthrange(year, month)[1])
        except (ValueError, TypeError):
            return None

    for fmt in ("%m/%d/%Y", "%d/%m/%Y", "%m-%d-%Y", "%d-%m-%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(v, fmt).date()
        except ValueError:
            continue
    return None

def _dates_overlap(a1: date, a2: date, b1: date, b2: date) -> bool:
    """Check if date range [a1, a2] overlaps with [b1, b2]."""
    return a1 <= b2 and b1 <= a2

def _fetch_calendar_events(start_date: str, end_date: str) -> list:
    """Fetch events from Google Calendar for the given date range (cached)."""
    return _cached(f'cal:{start_date}:{end_date}', lambda: _fetch_calendar_events_live(start_date, end_date))

def _fetch_calendar_events_live(start_date: str, end_date: str) -> list:
    try:
        svc = _get_calendar()
        # Time range for the query
        time_min = f"{start_date}T00:00:00-04:00"  # Barbados timezone
        time_max = f"{end_date}T23:59:59-04:00"
        
        events_result = svc.events().list(
            calendarId=CALENDAR_ID,
            timeMin=time_min,
            timeMax=time_max,
            singleEvents=True,
            orderBy='startTime',
            maxResults=100,
        ).execute()
        
        events = events_result.get('items', [])
        logger.info("Fetched %d calendar events for %s to %s", len(events), start_date, end_date)
        return events
    except Exception as e:
        logger.warning("Could not fetch calendar events: %s", e)
        return []


def _fetch_all_calendar_events() -> list:
    """Fetch ALL booking events from Google Calendar (paginated)."""
    try:
        svc = _get_calendar()
        all_events = []
        page_token = None
        
        while True:
            kwargs = {
                'calendarId': CALENDAR_ID,
                'singleEvents': True,
                'orderBy': 'startTime',
                'maxResults': 250,
                'q': 'BK-',  # Only fetch booking events
            }
            if page_token:
                kwargs['pageToken'] = page_token
                
            events_result = svc.events().list(**kwargs).execute()
            all_events.extend(events_result.get('items', []))
            
            page_token = events_result.get('nextPageToken')
            if not page_token:
                break
        
        logger.info("Fetched %d total booking events from calendar", len(all_events))
        return all_events
    except Exception as e:
        logger.warning("Could not fetch all calendar events: %s", e)
        return []


def _parse_calendar_event(event: dict) -> dict | None:
    """Parse a calendar event into booking fields. Returns None if not a booking event."""
    summary = event.get('summary', '')
    
    # Expect format: "BK-XXXXXXXX — Customer Name"
    if ' — ' not in summary:
        return None
    
    parts = summary.split(' — ', 1)
    if len(parts) != 2:
        return None
    
    ref = parts[0].strip()
    customer_name = parts[1].strip()
    
    # Only process booking refs (BK-XXXXXXXX)
    if not ref.startswith('BK-'):
        return None
    
    # Parse description for additional details
    description = event.get('description', '')
    desc_lines = {}
    for line in description.split('\n'):
        if ':' in line:
            key, _, value = line.partition(':')
            desc_lines[key.strip().lower()] = value.strip()
    
    # Extract dates from event times
    start = event.get('start', {})
    end = event.get('end', {})
    
    pickup_date = ''
    pickup_time = '09:00'
    return_date = ''
    return_time = '17:00'
    
    if 'dateTime' in start:
        # Format: "2024-01-15T09:00:00-04:00"
        pickup_date = start['dateTime'][:10]
        pickup_time = start['dateTime'][11:16] if len(start['dateTime']) > 16 else '09:00'
    elif 'date' in start:
        pickup_date = start['date']
    
    if 'dateTime' in end:
        return_date = end['dateTime'][:10]
        return_time = end['dateTime'][11:16] if len(end['dateTime']) > 16 else '17:00'
    elif 'date' in end:
        return_date = end['date']
    
    # Extract cost from description (format: "Total: Bds$123.45")
    total_cost = 0.0
    total_str = desc_lines.get('total', '')
    if 'Bds$' in total_str:
        try:
            total_cost = float(total_str.replace('Bds$', '').replace(',', '').strip())
        except ValueError:
            pass
    
    return {
        'bookingId': ref,
        'customerName': customer_name,
        'customerEmail': desc_lines.get('email', ''),
        'customerPhone': desc_lines.get('phone', ''),
        'vehicleId': desc_lines.get('vehicle', ''),
        'licenseNumber': desc_lines.get('license', ''),
        'pickupDate': pickup_date,
        'pickupTime': pickup_time,
        'returnDate': return_date,
        'returnTime': return_time,
        'totalCost': total_cost,
    }


def _reconcile_calendar_to_sheet_under_lock() -> dict:
    """Reconcile calendar events with sheet bookings. Backfills missing entries to sheet.
    
    Returns dict with stats: {total_calendar, total_sheet, backfilled, skipped, errors}.
    """
    stats = {
        'total_calendar': 0,
        'total_sheet': 0,
        'backfilled': 0,
        'skipped': 0,
        'errors': [],
    }
    
    if not SPREADSHEET_ID:
        stats['errors'].append('No SPREADSHEET_ID configured')
        return stats
    
    try:
        # Fetch all data
        calendar_events = _fetch_all_calendar_events()
        sheet_bookings = _fetch_bookings_from_sheet()
        
        stats['total_calendar'] = len(calendar_events)
        stats['total_sheet'] = len(sheet_bookings)
        
        # Build set of existing booking IDs in sheet
        existing_refs = set()
        for b in sheet_bookings:
            ref = b.get('bookingId') or b.get('bookingid') or ''
            if ref:
                existing_refs.add(ref.upper())
        
        # Process each calendar event
        for event in calendar_events:
            parsed = _parse_calendar_event(event)
            if not parsed:
                stats['skipped'] += 1
                continue
            
            ref = parsed['bookingId']
            
            # Skip if already in sheet
            if ref.upper() in existing_refs:
                stats['skipped'] += 1
                continue
            
            # Backfill to sheet
            try:
                svc = _get_sheets()
                
                # Calculate days
                days = _calculate_days(parsed['pickupDate'], parsed['returnDate'],
                                       parsed.get('pickupTime') or '09:00',
                                       parsed.get('returnTime') or '17:00')
                
                row = [[
                    ref,
                    'Confirmed',
                    event.get('created', datetime.utcnow().isoformat()),
                    parsed['vehicleId'] or 'v1',
                    'Standard Rental Car',
                    parsed['pickupDate'],
                    parsed['pickupTime'],
                    parsed['returnDate'],
                    parsed['returnTime'],
                    parsed['customerName'],
                    parsed['customerEmail'],
                    parsed['customerPhone'],
                    '',  # address
                    parsed['licenseNumber'],
                    '',  # license expiry
                    '',  # license issuer
                    '',  # license class
                    'pay_on_pickup',
                    parsed['totalCost'],
                    '',  # invoice sent
                    '',  # notes
                    '',  # license photo url
                ]]
                
                svc.spreadsheets().values().append(
                    spreadsheetId=SPREADSHEET_ID,
                    range='Bookings!A:V',
                    valueInputOption='USER_ENTERED',
                    body={'values': row},
                ).execute()
                
                stats['backfilled'] += 1
                existing_refs.add(ref.upper())
                logger.info("Backfilled booking %s from calendar to sheet", ref)
                
            except Exception as e:
                error_msg = f"Failed to backfill {ref}: {str(e)}"
                stats['errors'].append(error_msg)
                logger.error(error_msg)
        
        logger.info(
            "Reconciliation complete: %d calendar events, %d sheet bookings, %d backfilled, %d skipped, %d errors",
            stats['total_calendar'], stats['total_sheet'], stats['backfilled'], stats['skipped'], len(stats['errors'])
        )
        
    except Exception as e:
        stats['errors'].append(f"Reconciliation failed: {str(e)}")
        logger.error("Reconciliation failed: %s", e)
    
    return stats


def _reconcile_calendar_to_sheet() -> dict:
    """Serialize reconciliation across Cloud Run instances."""
    if not SPREADSHEET_ID:
        return _reconcile_calendar_to_sheet_under_lock()
    try:
        # The lock covers the Bookings read and every append performed by the
        # helper, making the missing-ID check duplicate-safe across instances.
        with _distributed_lock('bookings-mutations', timeout=0):
            return _reconcile_calendar_to_sheet_under_lock()
    except _DistributedLockUnavailable:
        return {"error": "Reconciliation already in progress"}

def _log_booking_notification(req: BookingRequest, ref: str):
    """Log booking details so the owner can see who booked what."""
    logger.info("=" * 50)
    logger.info("🆕 NEW BOOKING: %s", ref)
    logger.info("   Name:     %s", req.customerName)
    logger.info("   Email:    %s", req.customerEmail)
    logger.info("   Phone:    %s", req.customerPhone)
    logger.info("   Vehicle:  %s (%s)", req.vehicleId, req.vehicleId)
    logger.info("   Pickup:   %s at %s", req.pickupDate, req.pickupTime)
    logger.info("   Return:   %s at %s", req.returnDate, req.returnTime)
    logger.info("   License:  %s (exp %s)", req.licenseNumber, req.licenseExpiry)
    logger.info("   Days:     %d", req.totalDays)
    logger.info("   Cost:     Bds$%.2f", req.totalCost)
    logger.info("=" * 50)

# ── Google Sheets Integration ──────────────────────────

BOOKING_HEADERS = [
    'bookingId','status','createdAt','vehicleId','vehicleName',
    'pickupDate','pickupTime','returnDate','returnTime',
    'custName','custEmail','custPhone','custAddress',
    'licenseNum','licenseExpiry','licenseIssuer','licenseClass',
    'paymentMethod','totalAmount','totalDays','invoiceSentAt','notes',
    'licensePhotoUrl','dateOfBirth','dropoffLocation','pickupLocation',
    'licenseIssueDate','additionalDriverName','additionalDriverLicenseNumber',
]  # 29 columns, A-AC

def _booking_col_letter(i: int) -> str:
    s = ''
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s

def _append_to_sheet(req: BookingRequest, ref: str, total_cost: float = 0, status: str = 'Confirmed') -> bool:
    """Append a booking row to the Google Sheet. Returns True on success.

    The row is built by header name against the sheet's actual headers:
    the live Bookings tab predates totalDays (and the trailing licence /
    driver columns), so a positional 29-value row both overflowed its
    26-column grid (Sheets rejected the AA header write, failing the
    append) and shifted values left of their headers. Expand the grid
    to A-AC before writing any header, add missing headers at the end,
    then place every value under its own header.
    """
    if not SPREADSHEET_ID:
        logger.warning("No SPREADSHEET_ID set — skipping sheet write")
        return False

    try:
        svc = _get_sheets()

        # Look up vehicle name
        vehicle_name = ''
        for v in _fetch_vehicles_from_sheet():
            if v.get('id') == (req.vehicleId or 'v1'):
                vehicle_name = v.get('name', '')
                break

        # Compute totalDays
        total_days = 0
        if req.pickupDate and req.returnDate:
            total_days = _calculate_days(req.pickupDate, req.returnDate,
                                         req.pickupTime, req.returnTime)

        values = {
            'bookingId': ref,
            'status': status,
            'createdAt': datetime.utcnow().isoformat(),
            'vehicleId': req.vehicleId or 'v1',
            'vehicleName': vehicle_name,
            'pickupDate': req.pickupDate or '',
            'pickupTime': req.pickupTime or '',
            'returnDate': req.returnDate or '',
            'returnTime': req.returnTime or '',
            'custName': req.customerName or '',
            'custEmail': req.customerEmail or '',
            'custPhone': req.customerPhone or '',
            'custAddress': req.customerAddress or '',
            'licenseNum': req.licenseNumber or '',
            'licenseExpiry': req.licenseExpiry or '',
            'licenseIssuer': req.licenseIssuer or '',
            'licenseClass': req.licenseClass or '',
            'paymentMethod': 'pay_on_pickup',
            'totalAmount': total_cost,  # server-calculated cost
            'totalDays': total_days,
            'invoiceSentAt': '',
            'notes': '',
            'licensePhotoUrl': req.licensePhotoUrl or '',
            'dateOfBirth': req.dateOfBirth or '',
            'dropoffLocation': req.dropoffLocation or '',
            'pickupLocation': req.pickupLocation or '',
            'licenseIssueDate': req.licenseIssueDate or '',
            'additionalDriverName': req.additionalDriverName or '',
            'additionalDriverLicenseNumber': req.additionalDriverLicenseNumber or '',
        }

        # Ensure the Bookings sheet exists, its grid fits A-AC, and every
        # BOOKING_HEADERS name is present before writing headers/row.
        with _sheet_creation_lock:
            spreadsheet = svc.spreadsheets().get(spreadsheetId=SPREADSHEET_ID).execute()
            sheets = {s['properties']['title']: s['properties']
                      for s in spreadsheet.get('sheets', [])}
            if 'Bookings' not in sheets:
                try:
                    svc.spreadsheets().batchUpdate(
                        spreadsheetId=SPREADSHEET_ID,
                        body={'requests': [{'addSheet': {'properties': {
                            'title': 'Bookings',
                            'gridProperties': {'columnCount': len(BOOKING_HEADERS)},
                        }}}]},
                    ).execute()
                except HttpError as e:
                    if e.resp.status == 403 and 'conditionNotMet' in str(e):
                        logger.info("Bookings sheet created by concurrent request — continuing")
                        spreadsheet = svc.spreadsheets().get(spreadsheetId=SPREADSHEET_ID).execute()
                        sheets = {s['properties']['title']: s['properties']
                                  for s in spreadsheet.get('sheets', [])}
                    else:
                        raise
            props = sheets.get('Bookings') or {}
            grid = props.get('gridProperties') or {}
            if props and int(grid.get('columnCount') or 0) < len(BOOKING_HEADERS):
                svc.spreadsheets().batchUpdate(
                    spreadsheetId=SPREADSHEET_ID,
                    body={'requests': [{'updateSheetProperties': {
                        'properties': {
                            'sheetId': props['sheetId'],
                            'gridProperties': {'columnCount': len(BOOKING_HEADERS)},
                        },
                        'fields': 'gridProperties.columnCount',
                    }}]},
                ).execute()
                logger.info("Expanded Bookings grid to %d columns (A-AC)", len(BOOKING_HEADERS))
            result = svc.spreadsheets().values().get(
                spreadsheetId=SPREADSHEET_ID, range='Bookings!A1:AC1',
            ).execute()
            headers = [h.strip() for h in (result.get('values', [[]])[0] if result.get('values') else [])]
            while headers and not headers[-1]:
                headers.pop()
            if not headers:
                headers = list(BOOKING_HEADERS)
                svc.spreadsheets().values().update(
                    spreadsheetId=SPREADSHEET_ID,
                    range='Bookings!A1',
                    valueInputOption='RAW',
                    body={'values': [headers]},
                ).execute()
            else:
                missing = [h for h in BOOKING_HEADERS if h not in headers]
                if missing and props and int(grid.get('columnCount') or 0) < len(headers) + len(missing):
                    svc.spreadsheets().batchUpdate(
                        spreadsheetId=SPREADSHEET_ID,
                        body={'requests': [{'updateSheetProperties': {
                            'properties': {
                                'sheetId': props['sheetId'],
                                'gridProperties': {'columnCount': len(headers) + len(missing)},
                            },
                            'fields': 'gridProperties.columnCount',
                        }}]},
                    ).execute()
                if missing:
                    start_col = _booking_col_letter(len(headers))
                    svc.spreadsheets().values().update(
                        spreadsheetId=SPREADSHEET_ID,
                        range=f'Bookings!{start_col}1',
                        valueInputOption='RAW',
                        body={'values': [missing]},
                    ).execute()
                    headers.extend(missing)
                    logger.info("Added missing Bookings headers: %s", ', '.join(missing))

        row = [[values.get(h, '') for h in headers]]
        svc.spreadsheets().values().append(
            spreadsheetId=SPREADSHEET_ID,
            range='Bookings!A:AC',
            valueInputOption='RAW',
            body={'values': row},
        ).execute()
        logger.info("Booking %s written to Google Sheet", ref)
        return True
    except HttpError as e:
        logger.error(
            "Failed to write booking %s to Google Sheet (spreadsheet=%s, range=Bookings!A:AC): %s %s — %s",
            ref, SPREADSHEET_ID, e.resp.status, e.reason, e,
        )
        return False
    except Exception as e:
        logger.error("Failed to write booking %s to Google Sheet: %s", ref, e, exc_info=True)
        return False

def _find_license_photo_col(svc, spreadsheet_id: str) -> str:
    """Find the column letter for licensePhotoUrl in the Bookings sheet headers."""
    result = svc.spreadsheets().values().get(
        spreadsheetId=spreadsheet_id, range='Bookings!A1:1',
    ).execute()
    headers = result.get('values', [[]])[0] if result.get('values') else []
    for i, h in enumerate(headers):
        if h.strip().lower() == 'licensephotourl':
            # Convert 0-based index to Excel column letter
            col_idx = i + 1  # 1-based
            if col_idx <= 26:
                return chr(ord('A') + col_idx - 1)
            else:
                # For columns beyond Z, compute multi-letter
                col_letter = ''
                while col_idx > 0:
                    col_idx, remainder = divmod(col_idx - 1, 26)
                    col_letter = chr(ord('A') + remainder) + col_letter
                return col_letter
    # Fallback: return V if not found (backward compat)
    return 'V'


def _update_photo_url_in_sheet(booking_ref: str, photo_url: str) -> bool:
    """Update the licensePhotoUrl column for a booking in the Sheet. Returns True on success."""
    if not SPREADSHEET_ID or not booking_ref:
        return False
    try:
        svc = _get_sheets()
        col_letter = _find_license_photo_col(svc, SPREADSHEET_ID)
        result = svc.spreadsheets().values().get(
            spreadsheetId=SPREADSHEET_ID,
            range='Bookings!A2:A',
        ).execute()
        rows = result.get('values', [])
        for i, row in enumerate(rows):
            if row and row[0] == booking_ref:
                row_num = i + 2
                svc.spreadsheets().values().update(
                    spreadsheetId=SPREADSHEET_ID,
                    range=f'Bookings!{col_letter}{row_num}',
                    valueInputOption='USER_ENTERED',
                    body={'values': [[photo_url]]},
                ).execute()
                logger.info("Photo URL updated for booking %s", booking_ref)
                return True
        logger.warning("Booking %s not found in sheet for photo update", booking_ref)
        return False
    except Exception as e:
        logger.error("Failed to update photo URL for booking %s: %s", booking_ref, e)
        return False


@app.get("/api/vehicles")
async def get_vehicles():
    # Public fleet (hero suggestion, homepage fleet, /book list all read
    # this): owner cars only when verified AND shown AND owner-available,
    # marked test vehicles never — re-checked here at read time so a stale
    # Vehicles row can never leak onto a public surface. House vehicles
    # (e.g. v1 Suzuki Swift) have no owner inquiry; being in the Vehicles
    # sheet is what shows them, unless test-marked.
    # Owner cars: all submitted photos live on the OwnerInquiries row
    # (photoPaths permanent, re-signed in _fetch_owner_inquiries).
    owner_photos={}
    inquiries={}
    try:
        for o in _fetch_owner_inquiries():
            iid=str(o.get('inquiryId',''))
            if iid:
                vid='own-'+iid.replace('OI-','').lower()
                inquiries[vid]=o
                owner_photos[vid]=[u for u in o.get('photos',[]) if u]
    except Exception as e:
        # Fail closed for owner cars below (no inquiry => not public);
        # house vehicles still list.
        logger.warning("Owner vehicle lookup failed: %s", e)
    out=[]
    for v in _fetch_vehicles_from_sheet():
        if int(v.get("rate") or 0) > 0:
            if not _is_public_vehicle(v, inquiries.get(str(v.get("id","")))):
                continue
            v=dict(v); v["features"]=_normalize_features(v.get("features")); v["requiresOwnerConfirmation"]=str(v.get("id","")).startswith("own-")
            v["verified"]=True; v["showOnSite"]=True
            photos=owner_photos.get(str(v.get("id",""))) or v.get("imageUrls") or ([v["imageUrl"]] if v.get("imageUrl") else [])
            v["imageUrls"]=photos
            if photos:
                v["imageUrl"]=photos[0]
            out.append(v)
    return {"vehicles": out}

@app.post("/api/check-availability-batch")
async def check_availability_batch(req: dict):
    return await asyncio.to_thread(_check_availability_batch_sync, req)

def _check_availability_batch_sync(req: dict):
    """Check which dates are booked for a date range (for calendar display)."""
    start_date = req.get("startDate", "")
    end_date = req.get("endDate", "")
    if not start_date or not end_date:
        raise HTTPException(400, "startDate and endDate required")

    booked_dates = set()
    try:
        _expire_leads()
        sheet_bookings = _blocking_bookings()
        vid_filter = req.get("vehicleId","")
        for b in sheet_bookings:
            if vid_filter and (b.get("vehicleId","") or b.get("vehicleid","")) != vid_filter:
                continue
            bp = _parse_date(b.get("pickupDate", "") or b.get("pickupdate", ""))
            br = _parse_date(b.get("returnDate", "") or b.get("returndate", ""))
            if bp and br:
                current = bp
                while current <= br:
                    booked_dates.add(current.isoformat())
                    current = current + __import__('datetime').timedelta(days=1)
    except Exception as e:
        logger.warning("Batch availability check (sheet) failed: %s", e)

    # Also check Google Calendar events (blocked dates, maintenance, calendar-only bookings)
    try:
        cal_events = _fetch_calendar_events(start_date, end_date)
        for event in cal_events:
            ev_vid = _calendar_event_vehicle_id(event)
            if vid_filter and ev_vid and ev_vid != vid_filter:
                continue  # another vehicle's booking must not block this one
            start = event.get('start', {})
            end = event.get('end', {})
            if 'date' in start:
                ev_start = _parse_date(start['date'])
                ev_end = _parse_date(end.get('date', ''))
            else:
                ev_start = _parse_date(start.get('dateTime', '')[:10])
                ev_end = _parse_date(end.get('dateTime', '')[:10])
            if ev_start and ev_end:
                current = ev_start
                while current <= ev_end:
                    booked_dates.add(current.isoformat())
                    current = current + __import__('datetime').timedelta(days=1)
    except Exception as e:
        logger.warning("Batch availability check (calendar) failed: %s", e)

    return {"bookedDates": sorted(list(booked_dates))}

class CheckAvailabilityRequest(BaseModel):
    pickupDate: str
    returnDate: str
    vehicleId: str = "v1"

@app.post("/api/check-availability")
async def check_availability(req: CheckAvailabilityRequest):
    return await asyncio.to_thread(_check_availability_sync, req)

def _check_availability_sync(req: CheckAvailabilityRequest):
    """Check if a vehicle is available for the requested date range."""
    pickup = _parse_date(req.pickupDate)
    return_d = _parse_date(req.returnDate)
    if not pickup or not return_d:
        raise HTTPException(400, "Invalid date format. Use YYYY-MM-DD.")
    if return_d < pickup:
        raise HTTPException(400, "Return date must not be before pickup date.")

    # Check existing bookings from Sheet
    _expire_leads()
    sheet_bookings = _blocking_bookings()
    conflicts = []
    for b in sheet_bookings:
        bp = _parse_date(b.get("pickupDate", "") or b.get("pickupdate", ""))
        br = _parse_date(b.get("returnDate", "") or b.get("returndate", ""))
        vid = b.get("vehicleId", "") or b.get("vehicleid", "")
        if bp and br and vid == req.vehicleId:
            if _dates_overlap(pickup, return_d, bp, br):
                # Public endpoint: never expose booking ref, customer
                # details or exact times — type only.
                conflicts.append({"type": "booking"})

    # Check Google Calendar events (maintenance, blocked dates, etc.)
    cal_events = _fetch_calendar_events(req.pickupDate, req.returnDate)
    for event in cal_events:
        ev_vid = _calendar_event_vehicle_id(event)
        if ev_vid and ev_vid != req.vehicleId:
            continue  # another vehicle's booking must not block this one
        start = event.get('start', {})
        end = event.get('end', {})
        
        # Handle all-day events
        if 'date' in start:
            ev_start = _parse_date(start['date'])
            ev_end = _parse_date(end['date'])
        else:
            ev_start = _parse_date(start.get('dateTime', '')[:10])
            ev_end = _parse_date(end.get('dateTime', '')[:10])
        
        if ev_start and ev_end and _dates_overlap(pickup, return_d, ev_start, ev_end):
            # Calendar summaries contain booking ref + customer name;
            # never return them on this public endpoint.
            conflicts.append({"type": "calendar"})

    return {
        "available": len(conflicts) == 0,
        "conflicts": conflicts,
        "pickupDate": req.pickupDate,
        "returnDate": req.returnDate,
    }

@app.post("/api/bookings")
async def create_booking(req: BookingRequest):
    ref = "BK-" + os.urandom(4).hex().upper()

    # Default times to 09:00 if not provided
    req.pickupTime = req.pickupTime or '09:00'
    req.returnTime = req.returnTime or '17:00'

    # Check availability before booking
    pickup = _parse_date(req.pickupDate)
    return_d = _parse_date(req.returnDate)
    if not pickup or not return_d:
        raise HTTPException(400, "Invalid date format. Use YYYY-MM-DD.")
    if _rental_days(req.pickupDate, req.returnDate, req.pickupTime, req.returnTime) is None:
        raise HTTPException(400, "Return date and time must be after pickup date and time.")

    # A licence is mandatory on every path into a booking. A licence already
    # saved on the customer's profile counts as collected, so repeat
    # customers are not asked to re-upload it. The API is called directly by
    # clients that never see the website, so this check must live here.
    license_fields = ("licenseNumber", "licenseExpiry", "licenseIssuer", "licenseClass", "licensePhotoUrl")
    if any(not (getattr(req, field) or "").strip() for field in license_fields):
        saved_license = _saved_license_for_email(req.customerEmail)
        for field in license_fields:
            if not (getattr(req, field) or "").strip():
                setattr(req, field, saved_license.get(field, ""))
    expiry = _parse_license_expiry(req.licenseExpiry)
    if (not (req.licenseNumber or "").strip()
            or not (req.licenseExpiry or "").strip()
            or expiry is None
            or expiry < date.today()
            or not (req.licensePhotoUrl or "").strip()):
        raise HTTPException(400, "A valid driver's licence is required to create a booking.")

    # A licence is mandatory on every path into a booking. A licence already
    # saved on the customer's profile counts as collected, so repeat
    # customers are not asked to re-upload it. The API is called directly by
    # clients that never see the website, so this check must live here.
    license_fields = ("licenseNumber", "licenseExpiry", "licenseIssuer", "licenseClass", "licensePhotoUrl")
    if any(not (getattr(req, field) or "").strip() for field in license_fields):
        saved_license = _saved_license_for_email(req.customerEmail)
        for field in license_fields:
            if not (getattr(req, field) or "").strip():
                setattr(req, field, saved_license.get(field, ""))
    expiry = _parse_license_expiry(req.licenseExpiry)
    if (not (req.licenseNumber or "").strip()
            or not (req.licenseExpiry or "").strip()
            or expiry is None
            or expiry < date.today()
            or not (req.licensePhotoUrl or "").strip()):
        raise HTTPException(400, "A valid driver's licence is required to create a booking.")

    # Licence-held and additional-driver checks (#39-#43). Issue date is
    # optional at the API layer (chat/agent bookings may not collect it);
    # when supplied it must show at least one year held at pickup. Age is
    # enforced in the web flow (21+) and recorded via dateOfBirth.
    if (req.licenseIssueDate or "").strip():
        issued = _parse_date(req.licenseIssueDate)
        if not issued or (pickup - issued).days < 365:
            raise HTTPException(400, "You must have held your licence for at least one year.")
    if bool((req.additionalDriverName or "").strip()) != bool((req.additionalDriverLicenseNumber or "").strip()):
        raise HTTPException(400, "Please complete both additional-driver fields or leave both blank.")

    # Validate vehicle before availability or pricing: a missing or
    # unknown vehicleId must never produce a Confirmed $0 booking. The
    # Nov 21 frontend fix only gated the web form; the API accepted
    # anything, and the chat agent bypasses the API entirely.
    vehicles = _fetch_vehicles_from_sheet()
    vehicle = next((v for v in vehicles if v.get("id") == req.vehicleId), None)
    if vehicle is None:
        raise HTTPException(400, "A valid vehicle is required to create a booking.")
    if pickup and return_d:
        _expire_leads()
        sheet_bookings = _blocking_bookings()
        for b in sheet_bookings:
            bp = _parse_date(b.get("pickupDate", "") or b.get("pickupdate", ""))
            br = _parse_date(b.get("returnDate", "") or b.get("returndate", ""))
            vid = b.get("vehicleId", "") or b.get("vehicleid", "")
            if bp and br and vid == req.vehicleId:
                if _dates_overlap(pickup, return_d, bp, br):
                    raise HTTPException(409, "Those dates are booked — please choose different dates.")

    # Calculate cost server-side (never trust client pricing).
    # Days are 24-hour periods from pickup date+time: exactly 24h = 1 day.
    days = _rental_days(req.pickupDate, req.returnDate, req.pickupTime, req.returnTime)
    if days is None:
        raise HTTPException(400, "Return date and time must be after pickup date and time.")
    rate = int(vehicle.get("rate", 0))
    if rate <= 0:
        raise HTTPException(400, "Vehicle has no valid rate configured.")
    # Quick Packages are priced for the Suzuki Swift (v1) only and apply
    # only when the rental duration matches the package exactly; every
    # other vehicle/duration prices at the daily rate.
    pricing_packages = {'2day': (2, 240), '5day': (5, 460), '7day': (7, 650)}
    package = pricing_packages.get(req.selectedPackage) if req.vehicleId == 'v1' else None
    total_cost = package[1] if package and package[0] == days else days * rate

    # Overwrite client-sent values with server-calculated values
    req.totalDays = days
    req.totalCost = total_cost

    # Store booking
    booking = {
        "bookingId": ref,
        "vehicleId": req.vehicleId or "v1",
        "customerName": req.customerName,
        "customerEmail": req.customerEmail,
        "customerPhone": req.customerPhone,
        "pickupDate": req.pickupDate,
        "pickupTime": req.pickupTime,
        "returnDate": req.returnDate,
        "returnTime": req.returnTime,
        "licenseNumber": req.licenseNumber,
        "licenseExpiry": req.licenseExpiry,
        "licensePhotoUrl": req.licensePhotoUrl,
        "totalDays": days,
        "totalCost": total_cost,
        "created": datetime.utcnow().isoformat(),
    }

    _log_booking_notification(req, ref)
    # Owner-listed vehicle: lead, not a booking, until owner accepts.
    if str(req.vehicleId).startswith("own-"):
        inquiry_id = "OI-" + req.vehicleId[4:].upper()
        inquiry = next((o for o in _fetch_owner_inquiries() if o.get("inquiryId")==inquiry_id), {})
        owner_email = (inquiry.get("email") or OWNER_EMAIL).strip()
        pickup_dt = datetime.strptime(f"{req.pickupDate} {req.pickupTime}", "%Y-%m-%d %H:%M")
        urgent = pickup_dt - datetime.now() <= timedelta(hours=48)
        window_h = 2 if urgent else 24
        expires = datetime.utcnow() + timedelta(hours=window_h)
        sheet_ok = _append_to_sheet(req, ref, total_cost, status="PendingOwner")
        lead_ok = _append_lead(ref, inquiry_id, req.vehicleId, owner_email, expires, urgent)
        if not sheet_ok or not lead_ok:
            raise HTTPException(502, "We could not record your request. Please try again.")
        _send_lead_emails(req, ref, total_cost, owner_email, expires, window_h, vehicle)
        return {"success": True, "bookingId": ref, "vehicleId": req.vehicleId,
                "customerName": req.customerName, "totalDays": days, "totalCost": total_cost,
                "status": "PendingOwner", "responseDeadline": expires.isoformat()+"Z",
                "responseWindowHours": window_h, "urgent": urgent,
                "sheetSynced": sheet_ok, "calendarCreated": False}
    sheet_ok = _append_to_sheet(req, ref, total_cost)
    cal_ok = _add_to_calendar(req, ref)
    try:
        _send_booking_emails(req, ref, total_cost)
    except Exception as e:
        logger.error("Email sending failed for booking %s: %s", ref, e)
    response = {
        "success": True, "bookingId": ref, "vehicleId": req.vehicleId,
        "customerName": req.customerName, "totalDays": days, "totalCost": total_cost,
        "status": "Confirmed",
        "sheetSynced": sheet_ok, "calendarCreated": cal_ok is not None,
    }
    if not sheet_ok:
        logger.warning("Booking %s created but Sheet sync FAILED", ref)
    return response


OWNER_INQUIRY_HEADERS = [
    'inquiryId','status','createdAt','ownerName','phone','email','make','model',
    'year','registration','location','dailyRate','notes','photoCount',
    'photoUrls','photoPaths',
]

def _append_owner_inquiry_to_sheet(req: OwnerInquiryRequest, ref: str) -> bool:
    """Append an owner inquiry to a new OwnerInquiries tab in the bookings sheet."""
    if not SPREADSHEET_ID:
        logger.warning("No SPREADSHEET_ID set — skipping owner inquiry sheet write")
        return False
    try:
        svc = _get_sheets()
        with _sheet_creation_lock:
            spreadsheet = svc.spreadsheets().get(spreadsheetId=SPREADSHEET_ID).execute()
            existing = [sh['properties']['title'] for sh in spreadsheet.get('sheets', [])]
            if 'OwnerInquiries' not in existing:
                try:
                    svc.spreadsheets().batchUpdate(
                        spreadsheetId=SPREADSHEET_ID,
                        body={'requests': [{'addSheet': {'properties': {'title': 'OwnerInquiries'}}}]},
                    ).execute()
                except HttpError as e:
                    if not (e.resp.status == 403 and 'conditionNotMet' in str(e)):
                        raise
            existing_rows = svc.spreadsheets().values().get(
                spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A1:Z1').execute().get('values', [])
            headers = [h.strip() for h in existing_rows[0]] if existing_rows else list(OWNER_INQUIRY_HEADERS)
            for col in OWNER_INQUIRY_HEADERS + ['vehicleRules']:
                if col not in headers:
                    headers.append(col)
            svc.spreadsheets().values().update(
                spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A1',
                valueInputOption='RAW', body={'values': [headers]},
            ).execute()
        values = {'inquiryId': ref, 'status': 'New', 'createdAt': datetime.utcnow().isoformat(),
                  'ownerName': req.ownerName, 'phone': req.phone, 'email': req.email,
                  'make': req.make, 'model': req.model, 'year': req.year,
                  'registration': req.registration.upper(), 'location': req.location,
                  'dailyRate': req.dailyRate if req.dailyRate is not None else '',
                  'notes': req.notes, 'vehicleRules': req.vehicleRules,
                  'photoCount': len(req.photoUrls) or req.photoCount,
                  'photoUrls': "\n".join(req.photoUrls), 'photoPaths': "\n".join(req.photoPaths)}
        row = [[values.get(h, '') for h in headers]]
        svc.spreadsheets().values().append(
            spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A:Z',
            valueInputOption='RAW', body={'values': row},
        ).execute()
        logger.info("Owner inquiry %s written to Google Sheet", ref)
        return True
    except Exception as e:
        logger.error("Failed to write owner inquiry %s to Google Sheet: %s", ref, e)
        return False

def _send_owner_inquiry_notification(req: OwnerInquiryRequest, ref: str) -> bool:
    subject = f"New owner inquiry {ref} — {req.year} {req.make} {req.model}"
    rate = f"Bds${req.dailyRate:.0f}/day" if req.dailyRate else "not stated"
    lines = [
        f"New vehicle-listing inquiry {ref}", "",
        f"Owner: {req.ownerName}", f"Phone/WhatsApp: {req.phone}",
        f"Email: {req.email or 'not stated'}", "",
        f"Car: {req.year} {req.make} {req.model}",
        f"Daily rate wanted: {rate}",
        f"Vehicle photos uploaded: {len(req.photoUrls)}",
    ]
    if req.photoUrls:
        lines += ["Photo links (signed, expire in 7 days; paths in sheet are permanent):"] + req.photoUrls
    if req.registration:
        lines.append(f"Registration: {req.registration.upper()}")
    if req.location:
        lines.append(f"Location: {req.location}")
    if req.vehicleRules:
        lines += ["", f"Vehicle rules: {req.vehicleRules}"]
    if req.notes:
        lines += ["", f"Notes: {req.notes}"]
    if SPREADSHEET_ID:
        lines += ["", f"View in sheet (OwnerInquiries tab): https://docs.google.com/spreadsheets/d/{SPREADSHEET_ID}/edit"]
    text = "\n".join(lines)
    html = _branded_email_html("<br>".join(html_escape(line) for line in lines))
    return _send_gmail(OWNER_EMAIL, subject, html, text)

@app.post("/api/owner-inquiries")
async def create_owner_inquiry(req: OwnerInquiryRequest):
    ref = "OI-" + os.urandom(4).hex().upper()
    sheet_ok = _append_owner_inquiry_to_sheet(req, ref)
    email_ok = _send_owner_inquiry_notification(req, ref)
    if not sheet_ok and not email_ok:
        raise HTTPException(502, "We could not record your inquiry. Please try again.")
    return {"success": True, "inquiryId": ref, "sheetSynced": sheet_ok, "emailSent": email_ok}

ADMIN_KEY = os.getenv("ADMIN_KEY", "")

# ── Admin session helpers ────────────────────────────────

def _make_session_token(email: str) -> str:
    """Create an HMAC-signed session token."""
    payload = f"{email}:{int(time.time())}"
    sig = hmac.new(_SESSION_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}:{sig}"

def _verify_session_token(token: str) -> Optional[str]:
    """Verify session token, return email if valid, None otherwise."""
    try:
        parts = token.rsplit(":", 1)
        if len(parts) != 2:
            return None
        payload, sig = parts
        expected = hmac.new(_SESSION_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        email = payload.rsplit(":", 1)[0]
        return email
    except Exception:
        return None

def _get_admin_email_from_cookie(request: Request) -> Optional[str]:
    """Extract admin email from session cookie, or None if not authenticated."""
    cookie = request.cookies.get("donsrental_admin_session", "")
    if not cookie:
        return None
    return _verify_session_token(cookie)

def _verify_google_credential(credential: str) -> Optional[str]:
    """Verify a Google ID token and return the email, or None on failure."""
    try:
        from google.oauth2 import id_token
        from google.auth.transport import requests as ga_requests
        payload = id_token.verify_oauth2_token(
            credential, ga_requests.Request(), GOOGLE_OAUTH_CLIENT_ID
        )
        return payload.get("email")
    except Exception as e:
        logger.warning("Google credential verification failed: %s", e)
        return None

GOOGLE_OAUTH_CLIENT_ID = os.environ.get("GOOGLE_OAUTH_CLIENT_ID", "450188951493-kb2oaaugj0esli53sa5hroag335ahkt6.apps.googleusercontent.com")


class AdminVerifyRequest(BaseModel):
    credential: str


@app.post("/api/admin/verify")
async def admin_verify(req: AdminVerifyRequest):
    """Verify Google credential and create admin session."""
    email = _verify_google_credential(req.credential)
    if not email:
        raise HTTPException(401, "Invalid Google credential")
    if email.lower() != OWNER_EMAIL.lower():
        raise HTTPException(403, "Not authorized — admin access denied")
    token = _make_session_token(email)
    from fastapi.responses import JSONResponse
    response = JSONResponse({"email": email, "authenticated": True})
    response.set_cookie(
        "donsrental_admin_session", token,
        httponly=True, secure=True, samesite="lax", max_age=86400
    )
    return response


@app.post("/api/auth/logout")
async def auth_logout():
    """Clear admin session cookie."""
    from fastapi.responses import JSONResponse
    response = JSONResponse({"success": True})
    response.delete_cookie("donsrental_admin_session")
    return response


def _require_admin(request: Request, key: str = ""):
    if not ((ADMIN_KEY and key == ADMIN_KEY) or _get_admin_email_from_cookie(request)):
        raise HTTPException(403, "Forbidden")

def _signed_photo_url(path: str) -> str:
    try:
        blob = _get_gcs().bucket(GCS_BUCKET).blob(path)
        return blob.generate_signed_url(expiration=timedelta(days=7), method="GET")
    except Exception:
        return ""


def _truthy(v) -> bool:
    return str(v or '').strip().lower() in {'true','yes','1','y'}

def _inquiry_flags(o: dict) -> dict:
    """Verified + showOnSite flags, migrating legacy status values.

    Legacy Listed/Accepted => verified+shown (acceptance email assumed sent);
    Rejected/New => unverified+hidden. Explicit columns win when present.
    """
    legacy_listed = o.get('status') in {'Accepted','Listed'}
    verified = _truthy(o.get('verified')) if str(o.get('verified','')).strip() else legacy_listed
    show = _truthy(o.get('showOnSite')) if str(o.get('showOnSite','')).strip() else legacy_listed
    email_sent = _truthy(o.get('acceptanceEmailSent')) if str(o.get('acceptanceEmailSent','')).strip() else legacy_listed
    return {'verified': verified, 'showOnSite': bool(show and verified),
            'acceptanceEmailSent': email_sent}

_TEST_MARKER_RE = re.compile(r'\btest\b', re.IGNORECASE)

def _is_test_marked(*records) -> bool:
    """Marked test vehicle/inquiry — never public, even if verified+shown.

    There is no explicit test flag in the sheet schema today; the marking
    convention is the word TEST in the name (e.g. 'TEST PhotoUploadTest',
    'TEST DO NOT FULFIL'). An explicit isTest/testVehicle/test flag column,
    if one is ever added, is honoured too. Admin/owner views still see
    test vehicles; only public surfaces filter them out.
    """
    for rec in records:
        if not isinstance(rec, dict):
            continue
        for key in ('isTest', 'istest', 'testVehicle', 'testvehicle', 'test'):
            if key in rec and _truthy(rec.get(key)):
                return True
        for key in ('name', 'make', 'model', 'ownerName'):
            if _TEST_MARKER_RE.search(str(rec.get(key) or '')):
                return True
    return False

def _is_public_vehicle(vehicle: dict, inquiry) -> bool:
    """Public-surface gate for one Vehicles row.

    Marked test vehicles are never public. Owner cars (own-*) are public
    only when their inquiry is verified AND shown AND owner-available;
    a missing inquiry (deleted row, lookup failure) fails closed. House
    vehicles have no inquiry and are shown by being in the Vehicles sheet.
    """
    if _is_test_marked(vehicle, inquiry):
        return False
    if str(vehicle.get('id', '')).startswith('own-'):
        if not inquiry:
            return False
        flags = _inquiry_flags(inquiry)
        available = _truthy(inquiry.get('ownerAvailable')) if str(inquiry.get('ownerAvailable', '')).strip() else True
        return bool(flags['verified'] and flags['showOnSite'] and available)
    return True

def _inquiry_public_state(o: dict, verified=None, show=None) -> dict:
    """Why an owner car is / is not on the public site, for admin UI.

    Toggles alone do not put a car on site: test-marked cars never list,
    a missing/zero rate is filtered by /api/vehicles, and an owner who
    toggled unavailable is hidden. Admin must show that reason instead
    of claiming "On site" from the two toggles alone.
    """
    flags = _inquiry_flags(o)
    v = flags['verified'] if verified is None else bool(verified)
    sh = flags['showOnSite'] if show is None else bool(show and v)
    available = _truthy(o.get('ownerAvailable')) if str(o.get('ownerAvailable', '')).strip() else True
    try:
        rate = float(o.get('dailyRate') or 0)
    except (TypeError, ValueError):
        rate = 0
    reasons = []
    if _is_test_marked(o):
        reasons.append('test vehicle — never shown publicly')
    if not v:
        reasons.append('not verified')
    elif not sh:
        reasons.append('Show on site is off')
    if rate <= 0:
        reasons.append('no daily rate set')
    if not available:
        reasons.append('owner marked unavailable')
    return {'onSite': not reasons, 'blockedReasons': reasons}

def _fetch_owner_inquiries() -> list[dict]:
    if not SPREADSHEET_ID: return []
    svc=_get_sheets()
    rows=svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A:Z').execute().get('values',[])
    if len(rows)<2: return []
    headers=[h.strip() for h in rows[0]]; out=[]
    for row in rows[1:]:
        o={h:(row[i] if i<len(row) else '') for i,h in enumerate(headers)}
        paths=[x.strip() for x in str(o.get('photoPaths','')).splitlines() if x.strip()]
        urls=[x.strip() for x in str(o.get('photoUrls','')).splitlines() if x.strip()]
        o['photos']=[_signed_photo_url(x) or (urls[i] if i<len(urls) else '') for i,x in enumerate(paths)] or urls
        o.update(_inquiry_flags(o))
        o.update(_inquiry_public_state(o))
        out.append(o)
    return out[::-1]


def _sheet_id(svc, title):
    meta=svc.spreadsheets().get(spreadsheetId=SPREADSHEET_ID).execute()
    for sh in meta.get('sheets',[]):
        if sh['properties']['title']==title:
            return sh['properties']['sheetId']
    return None

def _vehicles_sheet_id(svc):
    return _sheet_id(svc, 'Vehicles')

def _delete_vehicle_rows(svc, vehicle_id: str, keep_first: bool=False) -> int:
    """Delete Vehicles rows for vehicle_id (all, or all but first). Idempotent."""
    vrows=svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range='Vehicles!A:G').execute().get('values',[])
    hits=[i for i,row in enumerate(vrows[1:],start=1) if row and row[0]==vehicle_id]  # 0-based sheet indices
    if keep_first:
        hits=hits[1:]
    if not hits:
        return 0
    sheet_id=_vehicles_sheet_id(svc)
    if sheet_id is None:
        return 0
    requests=[{'deleteDimension':{'range':{'sheetId':sheet_id,'dimension':'ROWS','startIndex':i,'endIndex':i+1}}} for i in sorted(hits,reverse=True)]
    svc.spreadsheets().batchUpdate(spreadsheetId=SPREADSHEET_ID, body={'requests':requests}).execute()
    return len(hits)

class OwnerInquiryStatusRequest(BaseModel):
    status: str

class OwnerInquiryTogglesRequest(BaseModel):
    verified: Optional[bool] = None
    showOnSite: Optional[bool] = None

class OwnerInquiryRateRequest(BaseModel):
    dailyRate: float

@app.get("/api/admin/owner-inquiries")
async def admin_owner_inquiries(request: Request, key: str = ""):
    _require_admin(request, key)
    return {"inquiries": _fetch_owner_inquiries()}

def _upsert_vehicle(svc, o: dict, vehicle_id: str):
    """Idempotent Vehicles upsert (one row per inquiry), never touches v1.

    Marked test inquiries are never materialised into the public fleet,
    even when verified+shown; any stale row for them is removed instead.
    """
    if _is_test_marked(o):
        _delete_vehicle_rows(svc, vehicle_id)
        return
    vrows=svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range='Vehicles!A:Z').execute().get('values',[])
    vheaders=[h.strip().lower() for h in vrows[0]] if vrows else ['id','name','rate','seats','transmission','fueltype','imageurl']
    paths=[x.strip() for x in str(o.get('photoPaths','')).splitlines() if x.strip()]
    for col in ('imageurls','imagepaths'):
        if col not in vheaders:
            vheaders.append(col)
    svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID, range='Vehicles!A1', valueInputOption='RAW', body={'values':[vheaders]}).execute()
    images=[u for u in (_signed_photo_url(x) for x in paths) if u]
    image=images[0] if images else ''
    vals={'id':vehicle_id,'name':f"{o.get('year','')} {o.get('make','')} {o.get('model','')}".strip(),'rate':o.get('dailyRate') or 0,'seats':5,'transmission':'automatic','fueltype':'petrol','fuelType':'petrol','imageurl':image,'imageUrl':image,'imageurls':'\n'.join(images),'imagepaths':'\n'.join(paths),'description':f"Owner-listed vehicle in {o.get('location','Barbados')}.",'features':'Air Conditioning'}
    newrow=[vals.get(h,'') for h in vheaders]
    found=None
    for vi,vr in enumerate(vrows[1:], start=2):
        if vr and vr[0]==vehicle_id: found=vi; break
    if found:
        svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID, range=f'Vehicles!A{found}', valueInputOption='RAW', body={'values':[newrow]}).execute()
    else:
        svc.spreadsheets().values().append(spreadsheetId=SPREADSHEET_ID, range='Vehicles!A:Z', valueInputOption='RAW', body={'values':[newrow]}).execute()
    _delete_vehicle_rows(svc, vehicle_id, keep_first=True)

def _apply_inquiry_toggles(inquiry_id: str, verified, show_on_site) -> dict:
    """Two-toggle model (Devon 2026-12-15):

    - Verified: one-time acceptance email on FIRST verify only. Verify off =
      rejected/blocked (no email; notification TBD), forces hidden + off site.
    - Show on site: public visibility only, never emails. Requires verified.
    - Public fleet contains the car only when verified AND shown.
    """
    if not SPREADSHEET_ID: raise HTTPException(503, "Sheet not configured")
    svc=_get_sheets()
    rows=svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A:Z').execute().get('values',[])
    if len(rows)<2: raise HTTPException(404, "Inquiry not found")
    headers=[h.strip() for h in rows[0]]
    for col in ('verified','showOnSite','acceptanceEmailSent'):
        if col not in headers:
            headers.append(col)
    svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A1', valueInputOption='RAW', body={'values':[headers]}).execute()
    for idx,row in enumerate(rows[1:], start=2):
        o={h:(row[i] if i<len(row) else '') for i,h in enumerate(headers)}
        if o.get('inquiryId')!=inquiry_id: continue
        flags=_inquiry_flags(o)
        new_verified=flags['verified'] if verified is None else bool(verified)
        new_show=flags['showOnSite'] if show_on_site is None else bool(show_on_site)
        if new_show and not new_verified:
            raise HTTPException(400, "Verify the owner before showing the car on site")
        if not new_verified:
            new_show=False
        vehicle_id='own-'+inquiry_id.replace('OI-','').lower()
        owner_available=_truthy(o.get('ownerAvailable')) if str(o.get('ownerAvailable','')).strip() else True
        state=_inquiry_public_state(o, new_verified, new_show)
        if state['onSite']:
            _upsert_vehicle(svc, o, vehicle_id)
            status='Listed'
        else:
            _delete_vehicle_rows(svc, vehicle_id)
            status='Verified' if new_verified else ('Rejected' if verified is False or o.get('status')=='Rejected' else 'New')
        email_sent=False
        email_flag=flags['acceptanceEmailSent']
        if new_verified and not flags['verified'] and not email_flag and o.get('email'):
            subj=f"Your car is verified on Don's Rental ({inquiry_id})"
            body=f"Hi {o.get('ownerName','')},\n\nGood news — your {o.get('year','')} {o.get('make','')} {o.get('model','')} has been verified and accepted on Don's Rental. Devon will be in touch about next steps, availability and payouts.\n\nRef: {inquiry_id}\nDon's Rental"
            email_sent=_send_gmail(o['email'], subj, _branded_email_html(body.replace(chr(10),"<br>")), body)
            email_flag=email_flag or email_sent
        # Persist status (B) + flags (Q:S)
        svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID, range=f'OwnerInquiries!B{idx}', valueInputOption='RAW', body={'values':[[status]]}).execute()
        svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID, range=f'OwnerInquiries!Q{idx}:S{idx}', valueInputOption='RAW', body={'values':[[str(new_verified).lower(), str(new_show).lower(), str(email_flag).lower()]]}).execute()
        return {"success":True,"inquiryId":inquiry_id,"status":status,"verified":new_verified,"showOnSite":new_show,"vehicleId":vehicle_id,"acceptanceEmailSent":email_sent,"onSite":state["onSite"],"blockedReasons":state["blockedReasons"]}
    raise HTTPException(404, "Inquiry not found")

@app.post("/api/admin/owner-inquiries/{inquiry_id}/toggles")
async def admin_owner_inquiry_toggles(inquiry_id: str, req: OwnerInquiryTogglesRequest, request: Request, key: str = ""):
    _require_admin(request, key)
    if req.verified is None and req.showOnSite is None:
        raise HTTPException(400, "Provide verified and/or showOnSite")
    return _apply_inquiry_toggles(inquiry_id, req.verified, req.showOnSite)

@app.delete("/api/admin/owner-inquiries/{inquiry_id}")
async def admin_delete_owner_inquiry(inquiry_id: str, request: Request, key: str = ""):
    """Admin deletes an owner inquiry/car (Devon 2026-12-17).

    Removes the OwnerInquiries row and any Vehicles listing for it, so the
    car leaves the public site. Booking/lead history is kept. No email.
    """
    _require_admin(request, key)
    if not SPREADSHEET_ID: raise HTTPException(503, "Sheet not configured")
    svc=_get_sheets()
    rows=svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A:Z').execute().get('values',[])
    if len(rows)<2: raise HTTPException(404, "Inquiry not found")
    headers=[h.strip() for h in rows[0]]
    for idx,row in enumerate(rows[1:], start=1):  # 0-based sheet index
        o={h:(row[i] if i<len(row) else '') for i,h in enumerate(headers)}
        if o.get('inquiryId')!=inquiry_id: continue
        vehicle_id='own-'+inquiry_id.replace('OI-','').lower()
        vehicles_removed=_delete_vehicle_rows(svc, vehicle_id)
        sheet_id=_sheet_id(svc, 'OwnerInquiries')
        if sheet_id is None: raise HTTPException(503, "OwnerInquiries tab missing")
        svc.spreadsheets().batchUpdate(spreadsheetId=SPREADSHEET_ID, body={'requests':[{'deleteDimension':{'range':{'sheetId':sheet_id,'dimension':'ROWS','startIndex':idx,'endIndex':idx+1}}}]}).execute()
        return {"success":True,"inquiryId":inquiry_id,"vehicleId":vehicle_id,"vehiclesRemoved":vehicles_removed,"deleted":True}
    raise HTTPException(404, "Inquiry not found")

def _col_letter(i: int) -> str:
    s=''
    i+=1
    while i:
        i,r=divmod(i-1,26); s=chr(65+r)+s
    return s

@app.post("/api/admin/owner-inquiries/{inquiry_id}/rate")
async def admin_owner_inquiry_rate(inquiry_id: str, req: OwnerInquiryRateRequest, request: Request, key: str = ""):
    """Admin adjusts daily rate: saves to OwnerInquiries, updates Vehicles if shown."""
    _require_admin(request, key)
    rate=req.dailyRate
    if not (rate==rate and 0 < rate <= 10000):
        raise HTTPException(400, "Daily rate must be more than Bds$0")
    if not SPREADSHEET_ID: raise HTTPException(503, "Sheet not configured")
    svc=_get_sheets()
    rows=svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A:Z').execute().get('values',[])
    if len(rows)<2: raise HTTPException(404, "Inquiry not found")
    headers=[h.strip() for h in rows[0]]
    if 'dailyRate' not in headers: raise HTTPException(503, "dailyRate column missing")
    col=_col_letter(headers.index('dailyRate'))
    for idx,row in enumerate(rows[1:], start=2):
        o={h:(row[i] if i<len(row) else '') for i,h in enumerate(headers)}
        if o.get('inquiryId')!=inquiry_id: continue
        svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID, range=f'OwnerInquiries!{col}{idx}', valueInputOption='RAW', body={'values':[[rate]]}).execute()
        o['dailyRate']=rate
        flags=_inquiry_flags(o)
        vehicle_id='own-'+inquiry_id.replace('OI-','').lower()
        shown=bool(flags['verified'] and flags['showOnSite'] and not _is_test_marked(o))
        if shown:
            _upsert_vehicle(svc, o, vehicle_id)
        return {"success":True,"inquiryId":inquiry_id,"dailyRate":rate,"vehicleId":vehicle_id,"onSite":shown}
    raise HTTPException(404, "Inquiry not found")

@app.post("/api/admin/owner-inquiries/{inquiry_id}/status")
async def admin_owner_inquiry_status(inquiry_id: str, req: OwnerInquiryStatusRequest, request: Request, key: str = ""):
    """Legacy single-toggle mapping onto the two-toggle model."""
    _require_admin(request, key)
    status=req.status.strip().title()
    mapping={"Listed":(True,True),"Accepted":(True,True),"Rejected":(False,False),"New":(False,False)}
    if status not in mapping:
        raise HTTPException(400, "Status must be New, Accepted, Listed or Rejected")
    verified, show = mapping[status]
    return _apply_inquiry_toggles(inquiry_id, verified, show)

def _fresh_license_photo_url(stored: str) -> str:
    """Re-sign a stored licence photo (signed URL or bare GCS path).

    Stored signed URLs expire in 7 days; the object path inside them is
    permanent, so derive it and mint a fresh admin-only signed URL.
    """
    v = (stored or "").strip()
    if not v:
        return ""
    path = ""
    if v.startswith("https://storage.googleapis.com/"):
        rest = v.split("storage.googleapis.com/", 1)[1].split("?", 1)[0]
        parts = rest.split("/", 1)
        if len(parts) == 2 and parts[0] == GCS_BUCKET:
            path = parts[1]
    elif "/" in v and not v.startswith("http"):
        path = v
    if not path or ".." in path:
        return ""
    return _signed_photo_url(path)

@app.get("/api/bookings")
async def list_bookings(request: Request, key: str = ""):
    """List all bookings — admin only (requires ?key=... or valid session cookie)"""
    # Allow access via API key OR session cookie
    session_email = _get_admin_email_from_cookie(request)
    if key != ADMIN_KEY and not session_email:
        raise HTTPException(403, "Forbidden")
    bookings = _fetch_bookings_from_sheet()
    for b in bookings:
        b["licensePhotoUrl"] = _fresh_license_photo_url(
            b.get("licensePhotoUrl") or b.get("licensephotourl") or "")
    return {"bookings": bookings}

@app.get("/api/bookings/mine")
async def list_my_bookings(request: Request, email: str = "", key: str = ""):
    """List bookings for a specific customer email — admin only.

    Customers do not need a booking lookup (Devon, 2026-12-15); without
    this guard anyone who knew/guessed an email could pull full booking
    rows. Same guard as the other admin booking endpoints.
    """
    _require_admin(request, key)
    if not email:
        raise HTTPException(400, "Email is required")
    
    all_bookings = _fetch_bookings_from_sheet()
    # Filter bookings where custEmail matches
    my_bookings = [
        b for b in all_bookings
        if (b.get("custEmail") or b.get("customerEmail") or b.get("customeremail") or "").lower() == email.lower()
    ]
    return {"bookings": my_bookings}

@app.delete("/api/bookings/{booking_id}")
async def cancel_booking(booking_id: str, request: Request, key: str = ""):
    """Cancel a booking — removes from Sheet and Calendar."""
    session_email = _get_admin_email_from_cookie(request)
    if key != ADMIN_KEY and not session_email:
        raise HTTPException(403, "Forbidden")
    # Find and delete from Sheet
    if SPREADSHEET_ID:
        try:
            # Hold the shared lease from before the row read through the
            # positional delete so another instance cannot shift the row.
            with _distributed_lock('bookings-mutations'):
                svc = _get_sheets()
                # Look up the actual sheetId for Bookings tab
                meta = svc.spreadsheets().get(spreadsheetId=SPREADSHEET_ID).execute()
                bookings_sheet_id = None
                for s in meta.get('sheets', []):
                    if s['properties']['title'] == 'Bookings':
                        bookings_sheet_id = s['properties']['sheetId']
                        break
                if bookings_sheet_id is None:
                    logger.warning("Bookings sheet not found — cannot cancel %s", booking_id)
                else:
                    result = svc.spreadsheets().values().get(
                        spreadsheetId=SPREADSHEET_ID, range='Bookings!A:V',
                    ).execute()
                    rows = result.get('values', [])
                    if len(rows) >= 2:
                        for i, row in enumerate(rows[1:], start=2):
                            if row and row[0] == booking_id:
                                svc.spreadsheets().batchUpdate(
                                    spreadsheetId=SPREADSHEET_ID,
                                    body={'requests': [{'deleteDimension': {'range': {'sheetId': bookings_sheet_id, 'dimension': 'ROWS', 'startIndex': i - 1, 'endIndex': i}}}]}
                                ).execute()
                                break
        except _DistributedLockUnavailable:
            logger.warning("Timed out waiting to delete booking %s from sheet", booking_id)
        except Exception as e:
            logger.warning("Failed to delete from sheet: %s", e)

    # Find and delete from Calendar
    try:
        svc = _get_calendar()
        events = svc.events().list(
            calendarId=CALENDAR_ID, q=booking_id, singleEvents=True
        ).execute()
        for event in events.get('items', []):
            svc.events().delete(calendarId=CALENDAR_ID, eventId=event['id']).execute()
    except Exception as e:
        logger.warning("Failed to delete from calendar: %s", e)

    return {"success": True, "message": f"Booking {booking_id} canceled"}

# ── Profile Endpoints ──────────────────────────────────

class ProfileRequest(BaseModel):
    email: str
    name: str = ""
    phone: str = ""
    address: str = ""
    licenseNumber: str = ""
    licenseExpiry: str = ""
    licenseIssuer: str = ""
    licenseClass: str = ""
    googleId: str = ""
    licensePhotoUrl: str = ""
    dateOfBirth: str = ""
    licenseIssueDate: str = ""
    additionalDriverName: str = ""
    additionalDriverLicenseNumber: str = ""

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        if not v or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", v):
            raise ValueError("Valid email is required")
        return v.strip().lower()

def _get_profiles_sheet_id() -> int:
    """Get the sheet ID for the Profiles tab."""
    try:
        svc = _get_sheets()
        meta = svc.spreadsheets().get(spreadsheetId=SPREADSHEET_ID).execute()
        for s in meta.get('sheets', []):
            if s['properties']['title'] == 'Profiles':
                return s['properties']['sheetId']
    except Exception as e:
        logger.warning("Failed to get Profiles sheet ID: %s", e)
    return -1

@app.get("/api/profiles/{email}")
async def get_profile(email: str):
    """Get a user profile by email."""
    if not SPREADSHEET_ID:
        raise HTTPException(503, "Sheets not configured")
    try:
        svc = _get_sheets()
        result = svc.spreadsheets().values().get(
            spreadsheetId=SPREADSHEET_ID, range='Profiles!A:K',
        ).execute()
        rows = result.get('values', [])
        if len(rows) < 2:
            raise HTTPException(404, "Profile not found")
        headers = [h.strip().lower() for h in rows[0]]
        for row in rows[1:]:
            obj = dict(zip(headers, row))
            if obj.get('email', '').strip().lower() == email.strip().lower():
                return {"profile": obj}
        raise HTTPException(404, "Profile not found")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, f"Failed to get profile: {e}")

@app.post("/api/profiles")
async def create_or_update_profile(req: ProfileRequest):
    """Create or update a user profile."""
    if not SPREADSHEET_ID:
        raise HTTPException(503, "Sheets not configured")
    try:
        svc = _get_sheets()
        result = svc.spreadsheets().values().get(
            spreadsheetId=SPREADSHEET_ID, range='Profiles!A:K',
        ).execute()
        rows = result.get('values', [])
        headers = [h.strip().lower() for h in rows[0]] if rows else []

        existing_row = None
        if len(rows) >= 2:
            for i, row in enumerate(rows[1:], start=2):
                obj = dict(zip(headers, row))
                if obj.get('email', '').strip().lower() == req.email.strip().lower():
                    existing_row = i
                    break

        profile_data = [
            req.email.strip().lower(),
            req.name.strip(),
            req.phone.strip(),
            req.address.strip(),
            req.licenseNumber.strip(),
            req.licenseExpiry.strip(),
            req.licenseIssuer.strip(),
            req.licenseClass.strip(),
            req.googleId.strip(),
            req.licensePhotoUrl.strip(),
            datetime.utcnow().isoformat(),
        ]

        if existing_row:
            svc.spreadsheets().values().update(
                spreadsheetId=SPREADSHEET_ID,
                range=f'Profiles!A{existing_row}:K{existing_row}',
                valueInputOption='RAW',
                body={'values': [profile_data]},
            ).execute()
            logger.info("Profile updated for %s", req.email)
        else:
            svc.spreadsheets().values().append(
                spreadsheetId=SPREADSHEET_ID,
                range='Profiles!A:K',
                valueInputOption='RAW',
                body={'values': [profile_data]},
            ).execute()
            logger.info("Profile created for %s", req.email)

        return {"success": True, "email": req.email}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, f"Failed to save profile: {e}")

@app.post("/api/profiles/from-booking")
async def save_profile_from_booking(req: ProfileRequest):
    """Save profile data from a completed booking (called after booking confirmation)."""
    return await create_or_update_profile(req)

@app.post("/api/scan-license")
async def scan_license(req: ScanLicenseRequest):
    """Save a licence photo to GCS, then extract its fields using Gemini.

    The photo is stored before OCR is attempted. If OCR then fails, the
    saved bucket URL is still returned so the customer can enter the
    licence details manually without losing the uploaded photo.
    """
    image_data = req.image
    # Strip data URL prefix if present (e.g. "data:image/jpeg;base64,...")
    if "," in image_data:
        image_data = image_data.split(",", 1)[1]

    MAX_SCAN_IMAGE = 5 * 1024 * 1024
    max_base64_length = 4 * ((MAX_SCAN_IMAGE + 2) // 3)
    if len(image_data) > max_base64_length:
        raise HTTPException(400, f"Image too large. Max {MAX_SCAN_IMAGE} bytes.")

    # Validate base64
    try:
        image_bytes = base64.b64decode(image_data, validate=True)
    except Exception:
        raise HTTPException(400, "Invalid base64 image data")

    if len(image_bytes) > MAX_SCAN_IMAGE:
        raise HTTPException(400, f"Image too large ({len(image_bytes)} bytes). Max {MAX_SCAN_IMAGE} bytes.")

    # Storage is part of scanning, not a later confirmation-only step.
    # If this fails, surface the error instead of returning OCR fields
    # that imply the licence photo was saved when it was not.
    try:
        loop = asyncio.get_event_loop()
        saved_photo = await loop.run_in_executor(
            _executor, _upload_license_photo_to_gcs, req.image, ""
        )
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        logger.error("Licence photo storage failed during scan: %s", e)
        raise HTTPException(502, "Licence photo could not be saved to storage. Please try again.")

    if not GEMINI_API_KEY:
        return {**saved_photo, "ocrError": "Licence OCR is not configured"}

    prompt = """Extract the following fields from this Barbados driver's license image.
Return ONLY valid JSON (no markdown, no backticks) with these exact keys:
  "customerName": full name on the license,
  "licenseNumber": the license/driver number,
  "licenseExpiry": expiration date,
  "licenseIssuer": issuing authority (e.g. 'Barbados Licensing Authority'),
  "licenseClass": license class/type,
  "customerAddress": address on the license.
If a field is not visible, set it to null."""

    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={GEMINI_API_KEY}"
    body = {
        "contents": [{
            "parts": [
                {"text": prompt},
                {"inline_data": {"mime_type": "image/jpeg", "data": image_data}}
            ]
        }]
    }

    try:
        async with httpx.AsyncClient(timeout=60) as client:
            resp = await client.post(url, json=body)
            if resp.status_code != 200:
                logger.error("Gemini API error: %s - %s", resp.status_code, resp.text[:300])
                return {**saved_photo, "ocrError": f"Vision API error ({resp.status_code})"}

            result = resp.json()
            text = result.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "")

            # Strip markdown code fences
            text = re.sub(r'^```(?:json)?\s*', '', text)
            text = re.sub(r'\s*```$', '', text)

            parsed = json.loads(text)
            if not isinstance(parsed, dict):
                raise ValueError("Vision API response was not a JSON object")
            logger.info("License scan result: name=%s license=%s", parsed.get("customerName"), parsed.get("licenseNumber"))
            return {**parsed, **saved_photo}
    except (json.JSONDecodeError, ValueError):
        return {**saved_photo, "ocrError": "Could not parse vision API response as JSON"}
    except Exception as e:
        logger.error("License scan OCR failed after photo storage: %s", e)
        return {**saved_photo, "ocrError": "Licence OCR failed; photo was saved"}

@app.post("/api/upload-photo")
async def upload_photo(req: PhotoUploadRequest):
    """Upload a license photo to GCS and return its blob path."""
    if not req.image:
        raise HTTPException(400, "No image provided")
    try:
        # Run blocking GCS upload in thread pool to avoid blocking event loop
        loop = asyncio.get_event_loop()
        blob_path = await loop.run_in_executor(_executor, _upload_to_gcs, req.image, req.bookingRef)
        
        # Update the photo URL in the Sheet if we have a booking reference
        if req.bookingRef:
            await loop.run_in_executor(_executor, _update_photo_url_in_sheet, req.bookingRef, blob_path)
        
        return {"url": blob_path}
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        logger.error("Photo upload failed: %s", e)
        raise HTTPException(500, f"Failed to upload photo to GCS: {e}")


@app.post("/api/upload-vehicle-photo")
async def upload_vehicle_photo(req: PhotoUploadRequest):
    """Upload an owner vehicle photo to the existing GCS bucket (vehicle-photos/)."""
    if not req.image:
        raise HTTPException(400, "No image provided")
    try:
        loop = asyncio.get_event_loop()
        result = await loop.run_in_executor(
            _executor, _upload_photo_to_gcs, req.image, "vehicle-photos", "owner-inquiry")
        return result
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        logger.error("Vehicle photo upload failed: %s", e)
        raise HTTPException(500, "Photo upload failed. Please try again.")


# ── Admin Dashboard Endpoint ──────────────────────────

def _fetch_profiles_from_sheet() -> list[dict]:
    """Fetch all profiles from the Profiles sheet."""
    if not SPREADSHEET_ID:
        return []
    try:
        svc = _get_sheets()
        result = svc.spreadsheets().values().get(
            spreadsheetId=SPREADSHEET_ID, range='Profiles!A:K',
        ).execute()
        rows = result.get('values', [])
        if len(rows) < 2:
            return []
        headers = [h.strip().lower() for h in rows[0]]
        profiles = []
        for row in rows[1:]:
            obj = {}
            for i, h in enumerate(headers):
                obj[h] = row[i] if i < len(row) else ''
            # Ensure licensePhotoUrl key exists
            if 'licensephotourl' not in obj and len(row) > 10:
                obj['licensephotourl'] = row[10] if len(row) > 10 else ''
            profiles.append(obj)
        return profiles
    except Exception as e:
        logger.warning("Could not read profiles from sheet: %s", e)
        return []


def _saved_license_for_email(email: str) -> dict:
    """Return licence fields saved on a customer's profile (if any).

    A saved profile licence is a collected licence: repeat customers must
    not have to re-upload a photo or retype their number on every booking.
    """
    target = (email or '').strip().lower()
    if not target:
        return {}
    for profile in _fetch_profiles_from_sheet():
        if (profile.get('email', '') or '').strip().lower() != target:
            continue
        return {
            field: str(profile.get(key, '') or '').strip()
            for field, key in (
                ('licenseNumber', 'licensenumber'),
                ('licenseExpiry', 'licenseexpiry'),
                ('licenseIssuer', 'licenseissuer'),
                ('licenseClass', 'licenseclass'),
                ('licensePhotoUrl', 'licensephotourl'),
            )
        }
    return {}


def _parse_cost(raw) -> float:
    """Parse a totalCost value that may be a string with $/commas."""
    if raw is None or raw == '':
        return 0.0
    try:
        cleaned = str(raw).replace('$', '').replace(',', '').strip()
        return float(cleaned)
    except (ValueError, TypeError):
        return 0.0


@app.get("/api/admin/dashboard")
async def admin_dashboard(key: str = ""):
    """Aggregate dashboard data: revenue, booking counts, breakdowns."""
    if not ADMIN_KEY or key != ADMIN_KEY:
        raise HTTPException(403, "Forbidden")
    bookings = _fetch_bookings_from_sheet()
    vehicles = _fetch_vehicles_from_sheet()
    profiles = _fetch_profiles_from_sheet()

    # Build vehicle lookup for display
    vehicle_by_id = {
        v.get('id', ''): v.get('name', v.get('id', 'Unknown'))
        for v in vehicles
    }

    # Build profile lookup keyed by email (lowercased)
    profile_by_email = {}
    for p in profiles:
        email = (p.get('email', '') or '').strip().lower()
        if email:
            profile_by_email[email] = p

    today = date.today()

    total_revenue = 0.0
    current_bookings = 0
    by_month: dict[str, dict] = {}
    by_vehicle: dict[str, dict] = {}

    enriched_bookings = []
    for b in bookings:
        cost = _parse_cost(b.get('totalAmount') or b.get('totalCost') or b.get('totalcost') or 0)
        total_revenue += cost

        # Active/upcoming: return date is today or later
        ret_str = b.get('returnDate') or b.get('returndate') or ''
        ret_d = _parse_date(ret_str)
        if ret_d and ret_d >= today:
            current_bookings += 1

        # Group by month (use created date; fall back to pickup)
        month_key_raw = b.get('created') or b.get('pickupDate') or b.get('pickupdate') or ''
        month_key = ''
        if month_key_raw:
            parsed_month = _parse_date(month_key_raw[:10])
            if parsed_month:
                month_key = parsed_month.strftime('%Y-%m')
        if month_key:
            entry = by_month.setdefault(month_key, {'month': month_key, 'revenue': 0.0, 'count': 0})
            entry['revenue'] += cost
            entry['count'] += 1

        # Group by vehicle
        vid = b.get('vehicleId') or b.get('vehicleid') or 'unknown'
        v_entry = by_vehicle.setdefault(
            vid,
            {
                'vehicleId': vid,
                'vehicleName': vehicle_by_id.get(vid, vid),
                'revenue': 0.0,
                'count': 0,
            },
        )
        v_entry['revenue'] += cost
        v_entry['count'] += 1

        # Enrich with profile
        cust_email = (b.get('custEmail') or b.get('customerEmail') or b.get('customeremail') or '').strip().lower()
        profile = profile_by_email.get(cust_email) or {}

        # Get license photo URL from the booking record (may be empty if not uploaded yet)
        license_photo_url = b.get('licensePhotoUrl') or b.get('licensephotourl') or ''

        enriched_bookings.append({
            'bookingId': b.get('bookingId') or b.get('bookingid') or '',
            'customerName': b.get('custName') or b.get('customerName') or b.get('customername') or '',
            'customerEmail': b.get('custEmail') or b.get('customerEmail') or b.get('customeremail') or '',
            'customerPhone': b.get('custPhone') or b.get('customerPhone') or b.get('customerphone') or '',
            'vehicleId': b.get('vehicleId') or b.get('vehicleid') or '',
            'vehicleName': vehicle_by_id.get(b.get('vehicleId') or b.get('vehicleid') or '', ''),
            'pickupDate': b.get('pickupDate') or b.get('pickupdate') or '',
            'returnDate': b.get('returnDate') or b.get('returndate') or '',
            'totalDays': int(b.get('totalDays') or b.get('totaldays') or 0),
            'totalCost': cost,
            'created': b.get('created') or '',
            'licensePhotoUrl': license_photo_url,
            'profile': {
                'email': profile.get('email', cust_email),
                'name': profile.get('name', ''),
                'phone': profile.get('phone', ''),
                'address': profile.get('address', ''),
                'licenseNumber': profile.get('licensenumber', ''),
                'licenseExpiry': profile.get('licenseexpiry', ''),
                'licenseIssuer': profile.get('licenseissuer', ''),
                'licenseClass': profile.get('licenseclass', ''),
                'licensePhotoUrl': profile.get('licensephotourl', ''),
            },
        })

    # Sort recent bookings newest first
    enriched_bookings.sort(key=lambda x: x.get('created') or '', reverse=True)
    recent = enriched_bookings[:10]

    # Sort breakdowns
    months_sorted = sorted(by_month.values(), key=lambda m: m['month'], reverse=True)
    vehicles_sorted = sorted(by_vehicle.values(), key=lambda v: v['revenue'], reverse=True)

    return {
        'totalRevenue': round(total_revenue, 2),
        'totalBookings': len(bookings),
        'currentBookings': current_bookings,
        'recentBookings': recent,
        'bookingsByMonth': months_sorted,
        'bookingsByVehicle': vehicles_sorted,
    }


@app.post("/api/admin/reconcile")
async def reconcile_sheet(key: str = ""):
    """Reconcile calendar events with sheet bookings. Backfills missing entries to sheet.
    
    Run this to sync any bookings that exist in the calendar but not in the sheet.
    """
    if not ADMIN_KEY or key != ADMIN_KEY:
        raise HTTPException(403, "Forbidden")
    if _reconcile_lock.locked():
        return {"error": "Reconciliation already in progress"}
    
    with _reconcile_lock:
        stats = await asyncio.get_event_loop().run_in_executor(
            _executor, _reconcile_calendar_to_sheet
        )
        return stats


@app.get("/api/admin/reconcile/status")
async def reconcile_status(key: str = ""):
    """Check reconciliation status without triggering sync.
    
    Returns counts of calendar events, sheet bookings, and any discrepancies.
    """
    if not ADMIN_KEY or key != ADMIN_KEY:
        raise HTTPException(403, "Forbidden")
    
    try:
        calendar_events = await asyncio.get_event_loop().run_in_executor(
            _executor, _fetch_all_calendar_events
        )
        sheet_bookings = await asyncio.get_event_loop().run_in_executor(
            _executor, _fetch_bookings_from_sheet
        )
        
        # Build set of existing booking IDs in sheet
        existing_refs = set()
        for b in sheet_bookings:
            ref = b.get('bookingId') or b.get('bookingid') or ''
            if ref:
                existing_refs.add(ref.upper())
        
        # Check which calendar events are missing from sheet
        missing_from_sheet = []
        for event in calendar_events:
            parsed = _parse_calendar_event(event)
            if parsed and parsed['bookingId'].upper() not in existing_refs:
                missing_from_sheet.append({
                    'bookingId': parsed['bookingId'],
                    'customerName': parsed['customerName'],
                    'pickupDate': parsed['pickupDate'],
                    'returnDate': parsed['returnDate'],
                })
        
        return {
            'totalCalendarEvents': len(calendar_events),
            'totalSheetBookings': len(sheet_bookings),
            'missingFromSheet': len(missing_from_sheet),
            'missingBookings': missing_from_sheet,
        }
    except Exception as e:
        raise HTTPException(500, f"Status check failed: {e}")


# ── SPA catch-all (serves index.html for client-side routes) ──
FRONTEND_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "frontend", "dist")
INDEX_HTML = os.path.join(FRONTEND_DIR, "index.html")

# Real React Router routes (frontend/src/App.tsx). Anything else is a 404 —
# the old behaviour served index.html with a 200 for every unknown path,
# which is a soft-404 and hides dead URLs from crawlers.
# ── Owner leads + magic-link dashboard (test phase, Devon 2026-12-15) ──
# Renter request for an own-* vehicle = lead, soft-held 24h (2h urgent,
# pickup within 48h). Owner accepts/declines by email link or dashboard.
# Magic email link login; request a new link if lost/expired.

SITE_URL = os.environ.get("SITE_URL", "https://rentals.onlineverywhere.com").rstrip("/")
LEAD_HEADERS = ['leadId','inquiryId','vehicleId','ownerEmail','status','createdAt','expiresAt','decidedAt','urgent']
AUTH_HEADERS = ['jti','email','purpose','expiresAt','usedAt']
_NON_BLOCKING = {'declined','expired','cancelled','canceled','rejected'}

def _ensure_tab(svc, title, headers):
    meta = svc.spreadsheets().get(spreadsheetId=SPREADSHEET_ID).execute()
    titles = [sh['properties']['title'] for sh in meta.get('sheets', [])]
    if title not in titles:
        try:
            svc.spreadsheets().batchUpdate(spreadsheetId=SPREADSHEET_ID,
                body={'requests':[{'addSheet':{'properties':{'title':title}}}]}).execute()
        except HttpError as e:
            if not (e.resp.status == 403 and 'conditionNotMet' in str(e)):
                raise
        svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID,
            range=f'{title}!A1', valueInputOption='RAW', body={'values':[headers]}).execute()

def _sheet_rows(svc, title, headers, rng):
    _ensure_tab(svc, title, headers)
    rows = svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range=rng).execute().get('values', [])
    if len(rows) < 2:
        return [], headers
    hdrs = [h.strip() for h in rows[0]]
    out = []
    for idx, row in enumerate(rows[1:], start=2):
        o = {h: (row[i] if i < len(row) else '') for i, h in enumerate(hdrs)}
        o['_row'] = idx
        out.append(o)
    return out, hdrs

def _set_cell(svc, title, headers, row_idx, col, value):
    if col not in headers:
        return
    svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID,
        range=f'{title}!{_col_letter(headers.index(col))}{row_idx}',
        valueInputOption='RAW', body={'values':[[value]]}).execute()

def _make_token(purpose: str, subject: str, ttl_seconds: int) -> str:
    payload = {'p': purpose, 'sub': subject, 'exp': int(time.time()) + ttl_seconds,
               'jti': uuid.uuid4().hex}
    raw = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip('=')
    sig = hmac.new(_SESSION_SECRET.encode(), f"{purpose}.{raw}".encode(), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"

def _verify_token(token: str, purpose: str) -> Optional[dict]:
    try:
        raw, sig = (token or '').rsplit('.', 1)
        expected = hmac.new(_SESSION_SECRET.encode(), f"{purpose}.{raw}".encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        payload = json.loads(base64.urlsafe_b64decode(raw + '=' * (-len(raw) % 4)))
        if payload.get('p') != purpose or int(payload.get('exp', 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None

def _append_lead(ref, inquiry_id, vehicle_id, owner_email, expires, urgent) -> bool:
    if not SPREADSHEET_ID:
        return False
    try:
        svc = _get_sheets()
        _ensure_tab(svc, 'Leads', LEAD_HEADERS)
        svc.spreadsheets().values().append(spreadsheetId=SPREADSHEET_ID, range='Leads!A:I',
            valueInputOption='RAW', body={'values':[[
                ref, inquiry_id, vehicle_id, owner_email, 'Pending',
                datetime.utcnow().isoformat(), expires.isoformat(), '', str(bool(urgent)).lower()]]}).execute()
        return True
    except Exception as e:
        logger.error("Lead write failed %s: %s", ref, e)
        return False

def lead_status_label(status: str) -> str:
    return 'CONFIRMED' if status in ('Accepted', 'Confirmed') else str(status or '').upper()

def _fetch_leads() -> list[dict]:
    if not SPREADSHEET_ID:
        return []
    try:
        rows, _ = _sheet_rows(_get_sheets(), 'Leads', LEAD_HEADERS, 'Leads!A:I')
        return rows
    except Exception as e:
        logger.warning("Leads read failed: %s", e)
        return []

def _blocking_bookings() -> list[dict]:
    return [b for b in _fetch_bookings_from_sheet()
            if str(b.get('status','')).strip().lower() not in _NON_BLOCKING]

def _booking_row(ref: str) -> Optional[dict]:
    return next((b for b in _fetch_bookings_from_sheet() if b.get('bookingId') == ref), None)

def _set_booking_status(ref: str, status: str):
    svc = _get_sheets()
    rows = svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range='Bookings!A:B').execute().get('values', [])
    for idx, row in enumerate(rows[1:], start=2):
        if row and row[0] == ref:
            svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID,
                range=f'Bookings!B{idx}', valueInputOption='RAW', body={'values':[[status]]}).execute()
            return

def _req_from_row(b: dict) -> BookingRequest:
    return BookingRequest(
        vehicleId=b.get('vehicleId',''), customerName=b.get('customerName','') or 'Customer',
        customerEmail=b.get('customerEmail',''), customerPhone=b.get('customerPhone','') or '-',
        customerAddress=b.get('customerAddress',''), pickupDate=b.get('pickupDate',''),
        pickupTime=b.get('pickupTime','09:00'), returnDate=b.get('returnDate',''),
        returnTime=b.get('returnTime','17:00'), licenseNumber=b.get('licenseNumber',''),
        licenseExpiry=b.get('licenseExpiry',''), licenseIssuer=b.get('licenseIssuer',''),
        licenseClass=b.get('licenseClass',''), dateOfBirth=b.get('dateOfBirth',''),
        dropoffLocation=b.get('dropoffLocation',''), pickupLocation=b.get('pickupLocation',''),
        vehicleName=b.get('vehicleName',''), totalDays=int(float(b.get('totalDays') or 1)),
        totalCost=float(b.get('totalCost') or 0), licensePhotoUrl=b.get('licensePhotoUrl',''))

def _age_at(date_of_birth: str, on_date: str) -> Optional[int]:
    dob, on = _parse_date(date_of_birth or ''), _parse_date(on_date or '')
    if not dob or not on or dob > on:
        return None
    years = on.year - dob.year - ((on.month, on.day) < (dob.month, dob.day))
    return years if 0 < years < 120 else None

COMMISSION_RATE = 0.15  # Don's keeps 15%, owner receives 85%

def _owner_payout_breakdown(total_cost: float):
    """(commission, owner_payout): owner = 85% of rental total."""
    payout = round(total_cost * (1 - COMMISSION_RATE), 2)
    return round(total_cost - payout, 2), payout

def _owner_payout_fields(total_cost: float) -> dict:
    commission, payout = _owner_payout_breakdown(total_cost)
    return {'commission': commission, 'ownerPayout': payout}

def _send_lead_emails(req, ref, total_cost, owner_email, expires, window_h, vehicle=None):
    """Booking-card lead email to the owner + pending notice to the renter.

    Decision details only: no renter email/phone/address/licence number.
    Licence image is NOT attached and no direct signed URL is emailed
    (both forwardable); the owner views it on the tokenised lead page /
    dashboard, which mints a fresh signed URL only after authorisation.
    """
    token = _make_token('lead', ref, window_h * 3600)
    base = f"{SITE_URL}/owner/leads/{ref}?token={token}"
    vehicle = vehicle or {}
    veh_name = str(vehicle.get('name') or req.vehicleId)
    rate = float(vehicle.get('rate') or 0) or (total_cost / req.totalDays if req.totalDays else 0)
    commission, payout = _owner_payout_breakdown(total_cost)
    age = _age_at(getattr(req, 'dateOfBirth', ''), req.pickupDate)
    age_text = f"{age} years old at pickup" if age is not None else "Not provided — check licence image"
    licence_text = req.licenseExpiry or "Not provided"
    if req.licenseClass:
        licence_text += f" · Class {req.licenseClass}"
    if req.licenseIssuer:
        licence_text += f" · {req.licenseIssuer}"
    rows = [
        ("Renter", req.customerName),
        ("Age", age_text),
        ("Licence expiry", licence_text),
        ("Vehicle", veh_name),
        ("Rental period", f"{req.totalDays} day(s) — from {req.pickupDate} at {req.pickupTime} "
                          f"to {req.returnDate} at {req.returnTime}"),
        ("Drop-off location", req.dropoffLocation or "Not stated"),
        ("Rental", f"{req.totalDays} day(s) × Bds${rate:.0f}/day = Bds${total_cost:.0f}"),
        ("Don's Rental commission (15%)", f"−Bds${commission:.0f}"),
        ("You receive (85%)", f"Bds${payout:.0f}"),
        ("Respond by", f"{expires.strftime('%d %b %Y %H:%M')} UTC ({window_h}h window)"),
    ]
    card_rows = "".join(
        f"<tr><td style='padding:8px 12px;border-bottom:1px solid #e5e0d0;color:#666;"
        f"font-size:12px;text-transform:uppercase;letter-spacing:.05em;white-space:nowrap'>{html_escape(k)}</td>"
        f"<td style='padding:8px 12px;border-bottom:1px solid #e5e0d0;font-weight:600'>{html_escape(str(v))}</td></tr>"
        for k, v in rows)
    html = (
        f"<div style='font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1c1c1c'>"
        f"<div style='background:#1c1c1c;color:#ffcc00;padding:16px 20px'>"
        f"{_email_logo_html(44)}"
        f"<div style='font-size:12px;text-transform:uppercase;letter-spacing:.08em;margin-top:10px'>New rental request</div>"
        f"<div style='font-size:22px;font-weight:800'>{html_escape(veh_name)}</div>"
        f"<div style='color:#fff;font-size:13px'>Request {ref} · dates held while you decide</div></div>"
        f"<table style='width:100%;border-collapse:collapse;border:2px solid #1c1c1c'>{card_rows}</table>"
        f"<p style='margin:18px 0 6px'><a href='{base}' style='display:inline-block;background:#fff;"
        f"border:2px solid #1c1c1c;color:#1c1c1c;padding:10px 18px;font-weight:700;text-decoration:none'>"
        f"View licence image &amp; full request</a></p>"
        f"<p style='color:#666;font-size:12px;margin:0 0 18px'>Licence image opens only through your "
        f"secure request link — it is not attached to this email.</p>"
        f"<p><a href='{base}&action=accept' style='display:inline-block;background:#ffcc00;border:2px solid #1c1c1c;"
        f"color:#1c1c1c;padding:12px 28px;font-weight:800;text-decoration:none'>Accept</a> &nbsp; "
        f"<a href='{base}&action=decline' style='display:inline-block;background:#fff;border:2px solid #1c1c1c;"
        f"color:#1c1c1c;padding:12px 28px;font-weight:800;text-decoration:none'>Decline</a></p>"
        f"<p style='color:#666;font-size:13px'>Buttons open a confirmation page — nothing is decided "
        f"until you confirm there. Or sign in at {SITE_URL}/owner</p></div>")
    text = "\n".join([f"New rental request {ref} — {veh_name}"] +
                     [f"{k}: {v}" for k, v in rows] +
                     [f"View licence image and respond: {base}",
                      f"Accept: {base}&action=accept",
                      f"Decline: {base}&action=decline"])
    _send_gmail(owner_email, f"Rental request {ref} — please respond within {window_h}h", html, text)
    if req.customerEmail:
        body = (f"Hi {req.customerName},\n\nYour request {ref} has been sent to the vehicle owner. "
                f"This is not confirmed yet — confirmation of booking will come within {window_h} hours. "
                f"Your dates are held while the owner decides.\n\nDon's Rental")
        _send_gmail(req.customerEmail, f"Request received {ref} — confirmation within {window_h} hours",
                    _branded_email_html(body.replace(chr(10), "<br>")), body)

def _notify_renter_decision(b: dict, accepted: bool) -> bool:
    """Email the renter the owner decision; return/log the send result.

    Accept sends the full booking confirmation (secondary email after the
    initial request-received notice). The result is surfaced to the caller
    and logged so a failed send is never silent.
    """
    email = b.get('customerEmail','')
    ref = b.get('bookingId','')
    if not email:
        logger.error("Lead %s decision email skipped: no customerEmail on booking row", ref)
        return False
    if accepted:
        sent = _send_customer_confirmation(_req_from_row(b), ref, float(b.get('totalCost') or 0))
    else:
        body = (f"Hi {b.get('customerName','')},\n\nSorry — the owner could not confirm request {ref}, "
                f"so it has not been booked and the hold on your dates is released. "
                f"Please choose another car or dates at {SITE_URL}/book\n\nDon's Rental")
        sent = _send_gmail(email, f"Request {ref} not confirmed", _branded_email_html(body.replace(chr(10), "<br>")), body)
    logger.info("Lead %s renter decision email accepted=%s sent=%s", ref, accepted, sent)
    if not sent:
        logger.error("Lead %s renter decision email FAILED accepted=%s", ref, accepted)
    return bool(sent)

def _notify_owner_decision(lead: dict, b: dict, accepted: bool) -> bool:
    """Secondary confirmation to the owner after they accept/decline."""
    email = str(lead.get('ownerEmail','') or '').strip()
    ref = lead.get('leadId','') or b.get('bookingId','')
    if not email:
        logger.error("Lead %s owner decision email skipped: no ownerEmail", ref)
        return False
    total = float(b.get('totalCost') or 0)
    commission, payout = _owner_payout_breakdown(total)
    if accepted:
        subject = f"Booking confirmed {ref} — your car is booked"
        body = (f"Hi,\n\nYou accepted request {ref} and the booking is now confirmed.\n\n"
                f"Renter: {b.get('customerName','')}\n"
                f"Rental: {b.get('pickupDate','')} {b.get('pickupTime','')} to {b.get('returnDate','')} {b.get('returnTime','')}\n"
                f"Total: Bds${total:.0f} · Don's Rental commission (15%): Bds${commission:.0f} · You receive (85%): Bds${payout:.0f}\n\n"
                f"The customer has been sent their booking confirmation and the dates are on the calendar. "
                f"See the full booking in your owner dashboard: {SITE_URL}/owner\n\nDon's Rental")
    else:
        subject = f"Request {ref} declined"
        body = (f"Hi,\n\nYou declined request {ref}. The hold on those dates is released and the customer has been notified.\n\n"
                f"Owner dashboard: {SITE_URL}/owner\n\nDon's Rental")
    cal_attachments, google_cal_url = (None, '')
    if accepted:
        cal_attachments, google_cal_url = _calendar_attachment(_req_from_row(b), ref, 'owner', total)
        if google_cal_url:
            body += (f"\n\nAdd this booking to your own calendar: {google_cal_url}"
                     f"\n(A calendar .ics file is also attached — open it for Apple/Outlook.)")
    html_body = _branded_email_html(
        _escape_html(body).replace(chr(10), "<br>")
        + (f'<p><a href="{_escape_html(google_cal_url)}">Add to Google Calendar</a></p>' if google_cal_url else ''))
    sent = _send_gmail(email, subject, html_body, body, attachments=cal_attachments)
    logger.info("Lead %s owner decision email accepted=%s sent=%s", ref, accepted, sent)
    return bool(sent)

def _decide_lead(lead: dict, action: str) -> dict:
    """Accept/decline/expire a pending lead. Caller checks authorisation."""
    ref = lead.get('leadId','')
    b = _booking_row(ref) or {}
    svc = _get_sheets()
    _, hdrs = _sheet_rows(svc, 'Leads', LEAD_HEADERS, 'Leads!A:I')
    status = {'accept':'Accepted','decline':'Declined','expire':'Expired'}[action]
    _set_cell(svc, 'Leads', hdrs, lead['_row'], 'status', status)
    _set_cell(svc, 'Leads', hdrs, lead['_row'], 'decidedAt', datetime.utcnow().isoformat())
    _set_booking_status(ref, 'Confirmed' if action == 'accept' else status)
    if action == 'accept' and b:
        _add_to_calendar(_req_from_row(b), ref)
    renter_sent = _notify_renter_decision(b, action == 'accept') if b else False
    owner_sent = _notify_owner_decision(lead, b, action == 'accept') if action in ('accept','decline') else False
    return {'success': True, 'leadId': ref, 'status': status,
            'renterEmailSent': renter_sent, 'ownerEmailSent': owner_sent}

_LAST_LEAD_SWEEP = [0.0]

def _expire_leads(force: bool = False):
    # Throttled: availability checks call this on every request.
    now_ts = time.time()
    if not force and now_ts - _LAST_LEAD_SWEEP[0] < 60:
        return
    _LAST_LEAD_SWEEP[0] = now_ts
    try:
        now = datetime.utcnow()
        for lead in _fetch_leads():
            if lead.get('status') != 'Pending':
                continue
            try:
                exp = datetime.fromisoformat(str(lead.get('expiresAt','')).replace('Z',''))
            except ValueError:
                continue
            if exp < now:
                _decide_lead(lead, 'expire')
    except Exception as e:
        logger.warning("Lead expiry sweep failed: %s", e)

# ── Owner auth (magic link) ──

class OwnerLinkRequest(BaseModel):
    email: str = ""

class OwnerTokenRequest(BaseModel):
    token: str = ""

def _owner_inquiries(email: str) -> list[dict]:
    return [o for o in _fetch_owner_inquiries()
            if str(o.get('email','')).strip().lower() == email.strip().lower()]

def _owner_email_from_cookie(request: Request) -> Optional[str]:
    payload = _verify_token(request.cookies.get('donsrental_owner_session',''), 'owner-session')
    return payload.get('sub') if payload else None

def _require_owner(request: Request) -> str:
    email = _owner_email_from_cookie(request)
    if not email:
        raise HTTPException(403, "Forbidden")
    return email

@app.post("/api/owner/auth/request-link")
async def owner_request_link(req: OwnerLinkRequest):
    email = req.email.strip().lower()
    # Generic response either way: never reveal whether an owner exists.
    if email and _owner_inquiries(email):
        token = _make_token('owner-magic', email, 30 * 60)
        payload = _verify_token(token, 'owner-magic')
        try:
            svc = _get_sheets()
            _ensure_tab(svc, 'OwnerAuth', AUTH_HEADERS)
            svc.spreadsheets().values().append(spreadsheetId=SPREADSHEET_ID, range='OwnerAuth!A:E',
                valueInputOption='RAW', body={'values':[[
                    payload['jti'], email, 'owner-magic',
                    datetime.utcfromtimestamp(payload['exp']).isoformat(), '']]}).execute()
        except Exception as e:
            logger.warning("OwnerAuth write failed: %s", e)
        link = f"{SITE_URL}/owner/auth?token={token}"
        body = (f"Hi,\n\nSign in to your Don's Rental owner dashboard:\n{link}\n\n"
                f"This link expires in 30 minutes and works once. "
                f"If it expires or you lose it, request a new one at {SITE_URL}/owner\n\nDon's Rental")
        _send_gmail(email, "Your Don's Rental owner sign-in link", _branded_email_html(body.replace(chr(10), "<br>")), body)
    return {"success": True, "message": "If that email is registered, a sign-in link is on its way."}

@app.post("/api/owner/auth/exchange")
async def owner_exchange(req: OwnerTokenRequest):
    payload = _verify_token(req.token, 'owner-magic')
    if not payload:
        raise HTTPException(401, "This sign-in link is invalid or expired. Request a new one.")
    # Single-use: consume the jti.
    try:
        svc = _get_sheets()
        rows, hdrs = _sheet_rows(svc, 'OwnerAuth', AUTH_HEADERS, 'OwnerAuth!A:E')
        match = next((r for r in rows if r.get('jti') == payload.get('jti')), None)
        if not match or match.get('usedAt'):
            raise HTTPException(401, "This sign-in link was already used. Request a new one.")
        _set_cell(svc, 'OwnerAuth', hdrs, match['_row'], 'usedAt', datetime.utcnow().isoformat())
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("OwnerAuth consume failed: %s", e)
        raise HTTPException(503, "Sign-in is temporarily unavailable.")
    from fastapi.responses import JSONResponse
    resp = JSONResponse({"success": True, "email": payload['sub']})
    resp.set_cookie("donsrental_owner_session", _make_token('owner-session', payload['sub'], 7 * 86400),
                    httponly=True, secure=True, samesite="lax", max_age=7 * 86400)
    return resp

@app.post("/api/owner/auth/logout")
async def owner_logout():
    from fastapi.responses import JSONResponse
    resp = JSONResponse({"success": True})
    resp.delete_cookie("donsrental_owner_session")
    return resp

def _owner_car_view(o: dict) -> dict:
    flags = _inquiry_flags(o)
    available = _truthy(o.get('ownerAvailable')) if str(o.get('ownerAvailable','')).strip() else True
    return {'inquiryId': o.get('inquiryId'), 'vehicleId': 'own-' + str(o.get('inquiryId','')).replace('OI-','').lower(),
            'name': f"{o.get('year','')} {o.get('make','')} {o.get('model','')}".strip(),
            'registration': o.get('registration',''), 'dailyRate': o.get('dailyRate',''),
            'verified': flags['verified'], 'showOnSite': flags['showOnSite'],
            'available': available, 'onSite': bool(flags['verified'] and flags['showOnSite'] and available and not _is_test_marked(o)),
            'photos': o.get('photos', [])}

def _owner_booking_view(b: dict) -> dict:
    """Full booking card for the authenticated owner of that vehicle only.

    Devon directed owners see the same booking detail as the admin
    dashboard, licence included, for bookings on their own car.
    """
    row = {k: b.get(k, '') for k in
        ('bookingId', 'vehicleId', 'vehicleName', 'customerName', 'customerEmail',
         'customerPhone', 'customerAddress', 'pickupDate', 'pickupTime',
         'returnDate', 'returnTime', 'pickupLocation', 'dropoffLocation',
         'licenseNumber', 'licenseExpiry', 'licenseIssuer', 'licenseClass',
         'paymentMethod', 'totalCost', 'totalDays', 'status', 'created')}
    row['ageAtPickup'] = _age_at(b.get('dateOfBirth', ''), b.get('pickupDate', ''))
    row['licensePhotoUrl'] = _fresh_license_photo_url(
        b.get('licensePhotoUrl') or b.get('licensephotourl') or '')
    row.update(_owner_payout_fields(float(b.get('totalCost') or 0)))
    row['statusLabel'] = lead_status_label(row.get('status', ''))
    return row

@app.get("/api/owner/me")
async def owner_me(request: Request):
    email = _require_owner(request)
    _expire_leads()
    cars = [_owner_car_view(o) for o in _owner_inquiries(email)]
    vehicle_ids = {c['vehicleId'] for c in cars}
    leads, bookings = [], []
    for lead in _fetch_leads():
        if lead.get('vehicleId') not in vehicle_ids:
            continue
        b = _booking_row(lead.get('leadId','')) or {}
        view = _owner_booking_view(b) if b else {}
        leads.append({**view,
                      'leadId': lead.get('leadId'), 'vehicleId': lead.get('vehicleId'),
                      'status': lead.get('status'), 'statusLabel': lead_status_label(lead.get('status','')),
                      'expiresAt': lead.get('expiresAt'), 'urgent': _truthy(lead.get('urgent'))})
    for b in _fetch_bookings_from_sheet():
        if b.get('vehicleId') in vehicle_ids and str(b.get('status','')).lower() == 'confirmed':
            bookings.append(_owner_booking_view(b))
    today = date.today().isoformat()
    totals = {
        'bookingCount': len(bookings),
        'totalRevenue': round(sum(float(b.get('totalCost') or 0) for b in bookings), 2),
        'totalCommission': round(sum(float(b.get('commission') or 0) for b in bookings), 2),
        'totalPayout': round(sum(float(b.get('ownerPayout') or 0) for b in bookings), 2),
        'upcoming': sum(1 for b in bookings if str(b.get('returnDate') or '') >= today),
        'pendingLeads': sum(1 for l in leads if l.get('status') == 'Pending'),
    }
    totals['past'] = totals['bookingCount'] - totals['upcoming']
    return {'email': email, 'cars': cars, 'leads': leads[::-1],
            'bookings': bookings[::-1], 'totals': totals}

class OwnerAvailabilityRequest(BaseModel):
    available: bool

def _owner_inquiry_row(email: str, inquiry_id: str):
    svc = _get_sheets()
    rows = svc.spreadsheets().values().get(spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A:Z').execute().get('values', [])
    if len(rows) < 2:
        raise HTTPException(404, "Car not found")
    headers = [h.strip() for h in rows[0]]
    for col in ('verified','showOnSite','acceptanceEmailSent','ownerAvailable'):
        if col not in headers:
            headers.append(col)
    svc.spreadsheets().values().update(spreadsheetId=SPREADSHEET_ID, range='OwnerInquiries!A1',
        valueInputOption='RAW', body={'values':[headers]}).execute()
    for idx, row in enumerate(rows[1:], start=2):
        o = {h: (row[i] if i < len(row) else '') for i, h in enumerate(headers)}
        if o.get('inquiryId') == inquiry_id:
            if str(o.get('email','')).strip().lower() != email.strip().lower():
                raise HTTPException(403, "Forbidden")
            return svc, headers, idx, o
    raise HTTPException(404, "Car not found")

@app.post("/api/owner/cars/{inquiry_id}/availability")
async def owner_car_availability(inquiry_id: str, req: OwnerAvailabilityRequest, request: Request):
    email = _require_owner(request)
    svc, headers, idx, o = _owner_inquiry_row(email, inquiry_id)
    _set_cell(svc, 'OwnerInquiries', headers, idx, 'ownerAvailable', str(req.available).lower())
    vehicle_id = 'own-' + inquiry_id.replace('OI-','').lower()
    flags = _inquiry_flags(o)
    if req.available and flags['verified'] and flags['showOnSite']:
        _upsert_vehicle(svc, o, vehicle_id)
    else:
        _delete_vehicle_rows(svc, vehicle_id)
    return {"success": True, "inquiryId": inquiry_id, "available": req.available}

@app.post("/api/owner/cars/{inquiry_id}/rate")
async def owner_car_rate(inquiry_id: str, req: OwnerInquiryRateRequest, request: Request):
    email = _require_owner(request)
    rate = req.dailyRate
    if not (rate == rate and 0 < rate <= 10000):
        raise HTTPException(400, "Daily rate must be more than Bds$0")
    svc, headers, idx, o = _owner_inquiry_row(email, inquiry_id)
    _set_cell(svc, 'OwnerInquiries', headers, idx, 'dailyRate', rate)
    o['dailyRate'] = rate
    flags = _inquiry_flags(o)
    available = _truthy(o.get('ownerAvailable')) if str(o.get('ownerAvailable','')).strip() else True
    if flags['verified'] and flags['showOnSite'] and available:
        _upsert_vehicle(svc, o, 'own-' + inquiry_id.replace('OI-','').lower())
    return {"success": True, "inquiryId": inquiry_id, "dailyRate": rate}

def _authorised_lead(request: Request, lead_id: str, token: str) -> dict:
    _expire_leads()
    lead = next((l for l in _fetch_leads() if l.get('leadId') == lead_id), None)
    if not lead:
        raise HTTPException(404, "Lead not found")
    payload = _verify_token(token, 'lead') if token else None
    if payload and payload.get('sub') == lead_id:
        return lead
    email = _owner_email_from_cookie(request)
    if email and str(lead.get('ownerEmail','')).strip().lower() == email.strip().lower():
        return lead
    raise HTTPException(403, "Forbidden")

@app.get("/api/owner/leads/{lead_id}")
async def owner_lead_preview(lead_id: str, request: Request, token: str = ""):
    lead = _authorised_lead(request, lead_id, token)
    b = _booking_row(lead_id) or {}
    total = float(b.get('totalCost') or 0)
    return {'leadId': lead_id, 'status': lead.get('status'), 'statusLabel': lead_status_label(lead.get('status','')), 'expiresAt': lead.get('expiresAt'),
            'urgent': _truthy(lead.get('urgent')), 'vehicleId': lead.get('vehicleId'),
            'vehicleName': b.get('vehicleName',''), 'customerName': b.get('customerName',''),
            'ageAtPickup': _age_at(b.get('dateOfBirth',''), b.get('pickupDate','')),
            'licenseExpiry': b.get('licenseExpiry',''), 'licenseClass': b.get('licenseClass',''),
            'licenseIssuer': b.get('licenseIssuer',''),
            'licensePhotoUrl': _fresh_license_photo_url(
                b.get('licensePhotoUrl') or b.get('licensephotourl') or ''),
            'pickupDate': b.get('pickupDate',''), 'pickupTime': b.get('pickupTime',''),
            'returnDate': b.get('returnDate',''), 'returnTime': b.get('returnTime',''),
            'dropoffLocation': b.get('dropoffLocation',''),
            'totalCost': b.get('totalCost',''), 'totalDays': b.get('totalDays',''),
            **_owner_payout_fields(total)}

class LeadRespondRequest(BaseModel):
    action: str
    token: str = ""

@app.post("/api/owner/leads/{lead_id}/respond")
async def owner_lead_respond(lead_id: str, req: LeadRespondRequest, request: Request):
    if req.action not in ('accept','decline'):
        raise HTTPException(400, "Action must be accept or decline")
    lead = _authorised_lead(request, lead_id, req.token)
    if lead.get('status') != 'Pending':
        return {'success': True, 'leadId': lead_id, 'status': lead.get('status'), 'alreadyDecided': True}
    with _distributed_lock('bookings-mutations'):
        lead = next((l for l in _fetch_leads() if l.get('leadId') == lead_id), lead)
        if lead.get('status') != 'Pending':
            return {'success': True, 'leadId': lead_id, 'status': lead.get('status'), 'alreadyDecided': True}
        return _decide_lead(lead, req.action)

@app.get("/api/admin/leads")
async def admin_leads(request: Request, key: str = ""):
    _require_admin(request, key)
    _expire_leads()
    return {"leads": [{**l, 'statusLabel': lead_status_label(l.get('status',''))} for l in _fetch_leads()[::-1]]}


SPA_ROUTES = {"", "book", "admin", "terms", "privacy", "list-your-car", "owner", "owner/auth", "how-it-works"}

# Short-lived because these change on deploy/crawl, not per build.
_REVALIDATE_DAILY = {"robots.txt", "sitemap.xml", "manifest.json", "seo-routes.json"}

_SEO_CONFIG_CACHE: dict = {"mtime": None, "data": None}

import mimetypes
mimetypes.init()


def _seo_config() -> dict | None:
    config_path = os.path.join(FRONTEND_DIR, "seo-routes.json")
    try:
        mtime = os.stat(config_path).st_mtime
    except OSError:
        return None
    if _SEO_CONFIG_CACHE["mtime"] != mtime:
        try:
            with open(config_path, encoding="utf-8") as config_file:
                _SEO_CONFIG_CACHE["data"] = json.load(config_file)
            _SEO_CONFIG_CACHE["mtime"] = mtime
        except (OSError, ValueError):
            return None
    return _SEO_CONFIG_CACHE["data"]


def _set_head_meta(source: str, attribute: str, key: str, value: str) -> str:
    pattern = re.compile(rf'(<meta\s+{attribute}="{re.escape(key)}"\s+content=")[^"]*(")')
    escaped = html_escape(value, quote=True)
    updated, count = pattern.subn(lambda match: match.group(1) + escaped + match.group(2), source)
    if count:
        return updated
    tag = f'<meta {attribute}="{key}" content="{escaped}" />'
    return updated.replace("</head>", f"  {tag}\n</head>", 1)


def _html_for_route(full_path: str, source: str) -> tuple[str, dict]:
    config = _seo_config()
    if not config:
        return source, {}

    path = "/" + full_path.strip("/")
    routes = config.get("routes", {})
    meta = routes.get(path) or routes.get("/")
    if not meta:
        return source, {}

    site_url = str(config.get("siteUrl", "")).rstrip("/")
    canonical = site_url + path
    description = str(meta.get("description", ""))
    title = str(meta.get("title", ""))
    robots = str(meta.get("robots", config.get("defaultRobots", "index, follow")))

    result = re.sub(r"<title>.*?</title>", f"<title>{html_escape(title)}</title>", source, count=1, flags=re.S)
    result = _set_head_meta(result, "name", "description", description)
    result = _set_head_meta(result, "name", "robots", robots)
    result = _set_head_meta(result, "property", "og:title", title)
    result = _set_head_meta(result, "property", "og:description", description)
    result = _set_head_meta(result, "property", "og:url", canonical)
    result = _set_head_meta(result, "name", "twitter:title", title)
    result = _set_head_meta(result, "name", "twitter:description", description)

    canonical_pattern = re.compile(r'(<link\s+rel="canonical"\s+href=")[^"]*(")')
    escaped_canonical = html_escape(canonical, quote=True)
    result, count = canonical_pattern.subn(
        lambda match: match.group(1) + escaped_canonical + match.group(2), result, count=1
    )
    if not count:
        result = result.replace(
            "</head>",
            f'  <link rel="canonical" href="{escaped_canonical}" />\n</head>',
            1,
        )

    headers = {}
    if "noindex" in robots.lower():
        headers["X-Robots-Tag"] = "noindex, nofollow"
    return result, headers


def _static_cache_control(rel_path: str) -> str:
    """Cache-Control for a file served out of frontend/dist."""
    if rel_path == "index.html":
        # Always revalidate so a new deploy shows up immediately.
        return "no-cache"
    if rel_path.startswith("assets/"):
        # Vite content-hashes these; they are immutable for the build.
        return "public, max-age=31536000, immutable"
    if rel_path in _REVALIDATE_DAILY:
        return "public, max-age=3600"
    return "public, max-age=86400"


if os.path.isdir(FRONTEND_DIR):
    from fastapi.responses import FileResponse, HTMLResponse, Response

    _SPA_CATCH_ALL_DEFINED = True

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        """Serve static files, a real SPA route, or a genuine 404."""
        root = os.path.abspath(FRONTEND_DIR)

        # Try to serve the exact file first
        if full_path:
            file_path = os.path.abspath(os.path.join(FRONTEND_DIR, full_path))
            if file_path.startswith(root + os.sep) and os.path.isfile(file_path):
                rel_path = os.path.relpath(file_path, root).replace(os.sep, "/")
                content_type, _ = mimetypes.guess_type(file_path)
                return FileResponse(
                    file_path,
                    media_type=content_type or "application/octet-stream",
                    headers={"Cache-Control": _static_cache_control(rel_path)},
                )

        # Real SPA route → index.html with route-specific head metadata
        if (full_path.strip("/") in SPA_ROUTES or full_path.strip("/").startswith("owner/leads/")) and os.path.isfile(INDEX_HTML):
            with open(INDEX_HTML, encoding="utf-8") as index_file:
                html_content, route_headers = _html_for_route(full_path, index_file.read())
            headers = {"Cache-Control": _static_cache_control("index.html"), **route_headers}
            return HTMLResponse(content=html_content, headers=headers)

        # Everything else is a genuine 404, explicitly non-indexable.
        return Response(
            content="404 Not Found",
            status_code=404,
            media_type="text/plain",
            headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"},
        )
