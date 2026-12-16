import type { BookingData, Vehicle } from '../types';
import type { RefObject } from 'react';
import { Card } from './index';
import { Check, Image, Mail } from 'lucide-react';

export function formatBookingDate(value?: string): string {
  if (!value) return '';
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

interface BookingSummaryProps {
  booking: BookingData;
  vehicle?: Vehicle;
  capturedPhotoPreview?: string | null;
  onEdit?: (step: number) => void;
}

export function BookingSummary({ booking, vehicle, capturedPhotoPreview, onEdit }: BookingSummaryProps) {
  const reviewItems = [
    { label: 'Vehicle', value: vehicle?.name || booking.vehicleName || booking.vehicleId, step: 1 },
    { label: 'Pick-up', value: [formatBookingDate(booking.pickupDate), booking.pickupTime].filter(Boolean).join(' at '), step: 2 },
    { label: 'Pick-up Location', value: booking.pickupLocation, step: 2 },
    { label: 'Return', value: [formatBookingDate(booking.returnDate), booking.returnTime].filter(Boolean).join(' at '), step: 2 },
    { label: 'Drop-off Location', value: booking.dropoffLocation || booking.pickupLocation, step: 2 },
    { label: 'Duration', value: booking.totalDays ? `${booking.totalDays} day(s)` : '', step: 2 },
    { label: 'Your Name', value: booking.customerName, step: 4 },
    { label: 'Email', value: booking.customerEmail, step: 4 },
    { label: 'Phone', value: booking.customerPhone, step: 4 },
    { label: 'Address', value: booking.customerAddress, step: 4 },
    { label: 'Licence Number', value: booking.licenseNumber, step: 3 },
    { label: 'Licence Expiry', value: formatBookingDate(booking.licenseExpiry), step: 3 },
    { label: 'Licence Issuer', value: booking.licenseIssuer, step: 3 },
    { label: 'Licence Class', value: booking.licenseClass, step: 3 },
    { label: 'Date of Birth', value: formatBookingDate(booking.dateOfBirth), step: 3 },
    { label: 'Licence Held Since', value: formatBookingDate(booking.licenseIssueDate), step: 3 },
    { label: 'Additional Driver', value: booking.additionalDriverName ? `${booking.additionalDriverName} (${booking.additionalDriverLicenseNumber || 'licence to be checked'})` : '', step: 3 },
  ];

  return (
    <div className="space-y-lg">
      <Card className="border-4 border-bau-yellow" aria-labelledby="booking-summary-heading">
        <h3 id="booking-summary-heading" className="text-2xl font-bold text-uppercase mb-lg">Booking Summary</h3>
        
        <div className="space-y-md">
          {reviewItems.map((item, idx) => (
            item.value && (
              <div key={idx} className="summary-row flex justify-between items-start border-b-2 border-bau-light-gray pb-md">
                <span className="font-semibold text-bau-black text-uppercase">{item.label}</span>
                <span className="font-bold text-right">
                  {item.value}
                  {onEdit && (
                    <button type="button" onClick={() => onEdit(item.step)} className="summary-edit-btn" aria-label={`Edit ${item.label}`} style={{ marginLeft: '8px', textDecoration: 'underline', fontWeight: 600 }}>Edit</button>
                  )}
                </span>
              </div>
            )
          ))}
        </div>
      </Card>

      {/* Licence Photo Preview */}
      {capturedPhotoPreview && (
        <Card className="border-4 border-bau-yellow" aria-labelledby="license-photo-heading">
          <h3 id="license-photo-heading" className="text-2xl font-bold text-uppercase mb-lg">Licence Photo</h3>
          <p className="text-sm text-bau-gray mb-md">
            {booking.licensePhotoUrl && !booking.licensePhotoUrl.startsWith('data:')
              ? 'Your licence photo was saved during the scan and is attached to this booking.'
              : 'Your licence photo will be uploaded when you confirm this booking.'}
          </p>
          <img
            src={capturedPhotoPreview}
            alt="Preview of your captured driver's licence photo"
            style={{ maxHeight: '200px', borderRadius: '8px', border: '2px solid var(--color-yellow)', display: 'block', margin: '0 auto' }}
          />
        </Card>
      )}

      <Card className="border-4 border-bau-black" aria-labelledby="payment-heading">
        <h3 id="payment-heading" className="text-2xl font-bold text-uppercase mb-lg">Payment &amp; Cancellation</h3>
        <ul className="text-left space-y-sm text-sm">
          <li><strong>Pay at pick-up</strong> — cash or card accepted. No card is taken online.</li>
          <li>A valid credit or debit card must be presented at pick-up for the security deposit; the deposit amount is confirmed with you before pick-up and released on satisfactory return.</li>
          <li><strong>Free cancellation</strong> up to 24 hours before pick-up; less than 24 hours is a 50% charge (see Terms).</li>
        </ul>
      </Card>

      <Card className="bg-bau-black text-white p-2xl border-4 border-bau-yellow" aria-label={`Total cost: ${booking.totalCost} Barbados dollars`}>
        <p className="text-sm text-uppercase opacity-75 mb-sm">Total Cost (BBD)</p>
        <p className="text-4xl font-extrabold text-bau-yellow">Bds${booking.totalCost}</p>
        {vehicle && booking.totalDays ? (
          <p className="text-sm opacity-75 mt-sm">
            {booking.totalDays} day{booking.totalDays === 1 ? '' : 's'} × Bds${vehicle.rate}/day = Bds${booking.totalCost}.
            Rental days are counted in 24-hour periods from your pickup time:
            same-day return = 1 day, exactly 24 hours = 1 day, past 24 hours
            starts another rental day.
          </p>
        ) : null}
      </Card>
    </div>
  );
}

interface BookingConfirmationProps {
  bookingRef: string;
  email: string;
  pendingOwner?: boolean;
  responseWindowHours?: number;
  photoUrl?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  booking?: BookingData;
  vehicle?: Vehicle;
}

export function BookingConfirmation({ bookingRef, email, photoUrl, headingRef, pendingOwner, responseWindowHours, booking, vehicle }: BookingConfirmationProps) {
  const addToCalendar = () => {
    if (!booking?.pickupDate || !booking?.returnDate) return;
    const stamp = (d: string, time?: string) => `${d.replace(/-/g, '')}T${(time || '09:00').replace(':', '')}00`;
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${bookingRef}@rentals.onlineverywhere.com`, `DTSTART:${stamp(booking.pickupDate, booking.pickupTime)}`, `DTEND:${stamp(booking.returnDate, booking.returnTime)}`, `SUMMARY:Don's Rental pick-up — ${vehicle?.name || booking.vehicleName || 'rental car'} (${bookingRef})`, `LOCATION:${booking.pickupLocation || 'Barbados'}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${bookingRef}.ics`; a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="text-center space-y-lg">
      <div className="confirm-checkmark-wrapper" aria-hidden="true">
        <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="24" cy="24" r="22" stroke="var(--color-yellow)" strokeWidth="4" className="confirm-checkmark" fill="none" />
          <path d="M14 24l7 7 13-13" stroke="var(--color-yellow)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" className="confirm-checkmark" fill="none" style={{ animationDelay: '0.4s' }} />
        </svg>
      </div>
      <h2 ref={headingRef} tabIndex={-1} style={{ outline: 'none' }} className="text-3xl font-extrabold text-uppercase">{pendingOwner ? 'Request Sent' : 'Booking Confirmed'}</h2>
      
      <Card className="border-4 border-bau-yellow bg-bau-off-white confirm-card-enter" aria-labelledby="booking-ref-heading">
        <p id="booking-ref-heading" className="text-sm text-bau-gray text-uppercase font-semibold mb-md">Booking Reference</p>
        <p className="text-2xl font-mono font-bold text-bau-black mb-lg confirm-ref-typein">{bookingRef}</p>
        <p className="text-sm text-bau-gray">
          {pendingOwner
            ? <>This car is owner-listed, so it is not confirmed yet. Confirmation of booking will come within {responseWindowHours || 24} hours — your dates are held while the owner decides. Updates go to <span className="font-bold">{email}</span></>
            : <>A confirmation email has been sent to <span className="font-bold">{email}</span></>}
        </p>
      </Card>

      {booking && (
        <Card className="border-4 border-bau-yellow bg-bau-off-white confirm-card-enter" aria-labelledby="confirm-details-heading">
          <p id="confirm-details-heading" className="text-sm text-bau-gray text-uppercase font-semibold mb-md">Your Booking</p>
          <div className="space-y-md text-left">
            {[
              ['Vehicle', vehicle?.name || booking.vehicleName || booking.vehicleId],
              ['Pick-up', [formatBookingDate(booking.pickupDate), booking.pickupTime].filter(Boolean).join(' at ')],
              ['Pick-up Location', booking.pickupLocation],
              ['Return', [formatBookingDate(booking.returnDate), booking.returnTime].filter(Boolean).join(' at ')],
              ['Drop-off Location', booking.dropoffLocation || booking.pickupLocation],
              ['Duration', booking.totalDays ? `${booking.totalDays} day(s)` : ''],
              ['Total (pay at pick-up)', booking.totalCost ? `Bds$${booking.totalCost}` : ''],
            ].filter(([, v]) => v).map(([label, value]) => (
              <div key={label} className="summary-row flex justify-between items-start border-b-2 border-bau-light-gray pb-md">
                <span className="font-semibold text-bau-black text-uppercase">{label}</span>
                <span className="font-bold text-right">{value}</span>
              </div>
            ))}
          </div>
          <p className="text-sm text-bau-gray mt-md">Bring your driving licence and the card for the security deposit to pick-up.</p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center', marginTop: '12px' }}>
            <button type="button" className="btn btn-outline" onClick={addToCalendar}>Add to calendar</button>
            <button type="button" className="btn btn-outline" onClick={() => window.print()}>Print</button>
            <a className="btn btn-outline" href={`mailto:bookings@onlineverywhere.com?subject=${encodeURIComponent(`Manage or cancel booking ${bookingRef}`)}`}>Manage / cancel</a>
            <a className="btn btn-outline" href="tel:+12462682842">Call +1 (246) 268-2842</a>
          </div>
        </Card>
      )}

      {photoUrl && (
        <Card className="border-4 border-bau-yellow bg-bau-off-white confirm-card-enter" aria-labelledby="license-uploaded-heading">
          <p id="license-uploaded-heading" className="text-sm text-bau-gray text-uppercase font-semibold mb-md"><Image size={16} aria-hidden="true" style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Licence Photo Saved</p>
          <img
            src={photoUrl}
            alt="Saved driver's licence photo"
            style={{ maxHeight: '200px', borderRadius: '8px', border: '2px solid var(--color-yellow)', display: 'block', margin: '0 auto' }}
          />
          <p className="text-xs text-bau-gray mt-sm">Securely stored for your booking record</p>
        </Card>
      )}
      
      <div className="bg-bau-light-gray border-2 border-bau-black p-lg rounded-lg confirm-card-enter">
        <p className="text-sm text-bau-gray mb-md"><Mail size={16} aria-hidden="true" style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Check your email for:</p>
        <ul className="text-left space-y-sm text-sm">
          <li><Check size={14} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Booking confirmation details</li>
          <li><Check size={14} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Vehicle pickup instructions</li>
          <li><Check size={14} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Terms &amp; conditions</li>
          <li><Check size={14} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Insurance information</li>
        </ul>
      </div>

      <div style={{ marginTop: 'var(--space-4)', fontSize: 'var(--font-size-sm)', color: '#666' }}>
        By booking, you agree to our{' '}
        <a href="/terms" target="_blank" style={{ color: '#0f3460', textDecoration: 'underline' }}>Terms &amp; Conditions</a>
        {' '}and{' '}
        <a href="/privacy" target="_blank" style={{ color: '#0f3460', textDecoration: 'underline' }}>Privacy Policy</a>.
      </div>
    </div>
  );
}
