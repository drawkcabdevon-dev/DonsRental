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
  const vehicleName = vehicle?.name || booking.vehicleName || booking.vehicleId || 'Your car';
  const heroImage = vehicle?.imageUrls?.[0] || vehicle?.imageUrl || (vehicle?.id === 'v1' || booking.vehicleId === 'v1' ? '/vehicle.webp' : '');
  const groups: { title: string; step: number; rows: [string, string | undefined][] }[] = [
    { title: 'Car & Dates', step: 2, rows: [
      ['Vehicle', vehicleName],
      ['Pick-up', [formatBookingDate(booking.pickupDate), booking.pickupTime].filter(Boolean).join(' at ')],
      ['Return', [formatBookingDate(booking.returnDate), booking.returnTime].filter(Boolean).join(' at ')],
      ['Duration', booking.totalDays ? `${booking.totalDays} day${booking.totalDays === 1 ? '' : 's'}` : ''],
    ]},
    { title: 'Pick-up & Drop-off', step: 5, rows: [
      ['Pick-up location', booking.pickupLocation],
      ['Drop-off location', booking.dropoffLocation || booking.pickupLocation],
    ]},
    { title: 'Your Details', step: 4, rows: [
      ['Name', booking.customerName],
      ['Email', booking.customerEmail],
      ['Phone', booking.customerPhone],
      ['Address', booking.customerAddress],
    ]},
    { title: 'Licence', step: 3, rows: [
      ['Licence number', booking.licenseNumber],
      ['Expiry', formatBookingDate(booking.licenseExpiry)],
      ['Issuer', booking.licenseIssuer],
      ['Class', booking.licenseClass],
      ['Date of birth', formatBookingDate(booking.dateOfBirth)],
      ['Held since', formatBookingDate(booking.licenseIssueDate)],
      ['Additional driver', booking.additionalDriverName || ''],
    ]},
  ];

  return (
    <div className="review-summary">
      <section className="summary-hero" aria-label={`${vehicleName} booking summary`}>
        {heroImage && <img className="summary-hero-img" src={heroImage} alt={`${vehicleName} rental car`} />}
        <div className="summary-hero-body">
          <div className="summary-hero-top">
            <h3>{vehicleName}</h3>
            {vehicle && <span className="summary-rate">Bds${vehicle.rate}/day</span>}
          </div>
          <div className="summary-hero-dates">
            <div>
              <span className="summary-hero-label">Pick-up</span>
              <strong>{formatBookingDate(booking.pickupDate)}{booking.pickupTime ? `, ${booking.pickupTime}` : ''}</strong>
            </div>
            <div>
              <span className="summary-hero-label">Return</span>
              <strong>{formatBookingDate(booking.returnDate)}{booking.returnTime ? `, ${booking.returnTime}` : ''}</strong>
            </div>
          </div>
          {booking.totalDays ? <span className="summary-days">{booking.totalDays} rental day{booking.totalDays === 1 ? '' : 's'}</span> : null}
          <p className="summary-hero-note">Rental days counted in 24-hour blocks from pick-up time.</p>
        </div>
      </section>

      {groups.map((group) => {
        const rows = group.rows.filter(([, value]) => value);
        if (!rows.length) return null;
        return (
          <section key={group.title} className="summary-group" aria-label={group.title}>
            <div className="summary-group-head">
              <h3>{group.title}</h3>
              {onEdit && (
                <button type="button" onClick={() => onEdit(group.step)} className="summary-group-edit" aria-label={`Edit ${group.title}`}>Edit</button>
              )}
            </div>
            {rows.map(([label, value]) => (
              <div key={label} className="summary-group-row">
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </section>
        );
      })}

      {capturedPhotoPreview && (
        <section className="summary-group" aria-labelledby="license-photo-heading">
          <div className="summary-group-head"><h3 id="license-photo-heading">Licence Photo</h3></div>
          <p className="summary-photo-note">
            {booking.licensePhotoUrl && !booking.licensePhotoUrl.startsWith('data:')
              ? 'Your licence photo was saved during the scan and is attached to this booking.'
              : 'Your licence photo will be uploaded when you confirm this booking.'}
          </p>
          <img src={capturedPhotoPreview} alt="Preview of your captured driver's licence photo" className="summary-photo" />
        </section>
      )}

      <section className="summary-payment" aria-labelledby="payment-heading">
        <h3 id="payment-heading">Payment</h3>
        <p><strong>Pay at pick-up.</strong> No card taken online. Free cancellation up to 24 hours before pick-up. Driver age 21+.</p>
        <p>Please bring a valid credit or debit card to pick-up for the security deposit. The deposit amount is confirmed with you before pick-up.</p>
      </section>

      <section className="summary-total" aria-label={`Total cost: ${booking.totalCost} Barbados dollars`}>
        <div className="summary-total-top">
          <span>Total</span>
          <strong>Bds${booking.totalCost}</strong>
        </div>
        {vehicle && booking.totalDays ? (
          <p>
            {booking.totalCost === booking.totalDays * vehicle.rate
              ? `${booking.totalDays} day${booking.totalDays === 1 ? '' : 's'} × Bds$${vehicle.rate}/day`
              : `${booking.totalDays} rental day${booking.totalDays === 1 ? '' : 's'} at the package price (standard rate Bds$${vehicle.rate}/day)`}
          </p>
        ) : null}
      </section>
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
