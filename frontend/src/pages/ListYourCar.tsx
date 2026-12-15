import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import '../styles/list-your-car.css';

/*
 * Marketplace Slice 1 — "List your car" landing + owner intake.
 *
 * Honest-handoff rule: there is no owner-intake backend yet, so this form
 * does not pretend to submit anywhere. It builds the owner's details into a
 * WhatsApp (or email) message to Don's Rental, and says plainly that the car
 * is only listed after Devon reviews it and confirms with the owner.
 * Payout and insurance are settled on that follow-up call, not in this form.
 */

const WHATSAPP_NUMBER = '12462682842';
const CONTACT_EMAIL = 'bookings@onlineverywhere.com';
const COMMISSION_RATE = 0.2;

interface IntakeFields {
  ownerName: string;
  phone: string;
  email: string;
  make: string;
  model: string;
  year: string;
  registration: string;
  location: string;
  dailyRate: string;
  notes: string;
}

const EMPTY_FIELDS: IntakeFields = {
  ownerName: '',
  phone: '',
  email: '',
  make: '',
  model: '',
  year: '',
  registration: '',
  location: '',
  dailyRate: '',
  notes: '',
};

type FieldErrors = Partial<Record<keyof IntakeFields, string>>;

function validate(fields: IntakeFields): FieldErrors {
  const errors: FieldErrors = {};
  if (!fields.ownerName.trim()) errors.ownerName = 'Tell us your name.';
  if (!fields.phone.trim()) errors.phone = 'A WhatsApp number is how Devon reaches you.';
  if (fields.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) {
    errors.email = 'That email does not look complete.';
  }
  if (!fields.make.trim()) errors.make = 'For example: Suzuki, Toyota, Kia.';
  if (!fields.model.trim()) errors.model = 'For example: Swift, Vitz, Rio.';
  const year = Number(fields.year);
  if (!fields.year.trim() || !Number.isInteger(year) || year < 1990 || year > 2027) {
    errors.year = 'Enter the year, for example 2019.';
  }
  if (!fields.registration.trim()) errors.registration = 'The plate number on the car.';
  if (!fields.location.trim()) errors.location = 'Parish or area where the car is kept.';
  if (fields.dailyRate.trim()) {
    const rate = Number(fields.dailyRate);
    if (!Number.isFinite(rate) || rate <= 0) errors.dailyRate = 'Enter a daily rate in Bds$, or leave it blank.';
  }
  return errors;
}

function buildMessage(fields: IntakeFields, photoNames: string[]): string {
  const lines = [
    "Hi Don's Rental — I'd like to list my car.",
    '',
    `Name: ${fields.ownerName.trim()}`,
    `WhatsApp: ${fields.phone.trim()}`,
  ];
  if (fields.email.trim()) lines.push(`Email: ${fields.email.trim()}`);
  lines.push(
    '',
    `Car: ${fields.year.trim()} ${fields.make.trim()} ${fields.model.trim()}`,
    `Registration: ${fields.registration.trim().toUpperCase()}`,
    `Location: ${fields.location.trim()}`,
  );
  if (fields.dailyRate.trim()) lines.push(`Daily rate I'd like: Bds$${Number(fields.dailyRate).toFixed(0)}`);
  if (fields.notes.trim()) lines.push('', `Notes: ${fields.notes.trim()}`);
  if (photoNames.length > 0) {
    lines.push('', `I have ${photoNames.length} photo${photoNames.length === 1 ? '' : 's'} of the car to send here.`);
  }
  return lines.join('\n');
}

export function ListYourCar() {
  const [fields, setFields] = useState<IntakeFields>(EMPTY_FIELDS);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [photos, setPhotos] = useState<File[]>([]);
  const [handoff, setHandoff] = useState<'whatsapp' | 'email' | null>(null);
  const errorSummaryRef = useRef<HTMLParagraphElement>(null);

  const photoPreviews = useMemo(
    () => photos.map((file) => ({ name: file.name, url: URL.createObjectURL(file) })),
    [photos],
  );

  const rate = Number(fields.dailyRate);
  const ownerKeeps = Number.isFinite(rate) && rate > 0 ? rate * (1 - COMMISSION_RATE) : null;

  const setField = (key: keyof IntakeFields) => (
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    setFields((prev) => ({ ...prev, [key]: event.target.value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
    setHandoff(null);
  };

  const onPhotos = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []).filter((file) => file.type.startsWith('image/'));
    setPhotos(picked.slice(0, 8));
    setHandoff(null);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const nextErrors = validate(fields);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setHandoff(null);
      requestAnimationFrame(() => errorSummaryRef.current?.focus());
      return;
    }
    const message = buildMessage(fields, photos.map((file) => file.name));
    const url = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
    setHandoff('whatsapp');
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const emailHref = () => {
    const message = buildMessage(fields, photos.map((file) => file.name));
    return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("List my car — Don's Rental")}&body=${encodeURIComponent(message)}`;
  };

  const fieldError = (key: keyof IntakeFields) =>
    errors[key] ? (
      <p className="lyc-error" id={`lyc-${key}-error`}>
        {errors[key]}
      </p>
    ) : null;

  const inputProps = (key: keyof IntakeFields) => ({
    id: `lyc-${key}`,
    name: key,
    value: fields[key],
    onChange: setField(key),
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `lyc-${key}-error` : undefined,
  });

  return (
    <div className="lyc-page">
      <section className="lyc-hero">
        <div className="lyc-hero-copy">
          <p className="lyc-kicker">For car owners in Barbados</p>
          <h1>Your car could be earning while it sits.</h1>
          <p className="lyc-lede">
            Don&rsquo;s Rental is opening up to local owners. List your car with us, set your own
            daily rate, and we bring you the renters. We take a flat 20% commission on each
            booking — nothing up front.
          </p>
          <a className="lyc-cta" href="#list-your-car-form">
            Tell us about your car
          </a>
          <p className="lyc-hero-note">
            Every car is reviewed by Devon before it goes on the site. Nothing is listed
            automatically.
          </p>
        </div>
        <figure className="lyc-hero-photo">
          <img
            src="/vehicle.webp"
            alt="The Suzuki Swift currently renting through Don's Rental in Barbados"
            width={800}
            height={560}
            fetchPriority="high"
          />
          <figcaption>
            Our own Suzuki Swift rents at Bds$120 a day. Yours sets its own price.
          </figcaption>
        </figure>
      </section>

      <section className="lyc-how" aria-labelledby="lyc-how-heading">
        <h2 id="lyc-how-heading">How listing works</h2>
        <ol className="lyc-steps">
          <li>
            <h3>Tell us about the car</h3>
            <p>
              Fill in the short form below. It opens WhatsApp with your details filled in, so
              you can add photos of the car in the same chat.
            </p>
          </li>
          <li>
            <h3>Devon reviews it and calls you</h3>
            <p>
              We check the car over with you and settle the practical side on that call —
              payout, insurance, and the owner agreement. None of that is decided by a form.
            </p>
          </li>
          <li>
            <h3>Approved cars go on the site</h3>
            <p>
              Once you&rsquo;re approved, your car is listed at the rate you set. When a booking
              request comes in, you confirm the car is available before anything is booked.
            </p>
          </li>
        </ol>

        <div className="lyc-money">
          <h3>The money, plainly</h3>
          <p>
            You set the daily rate. Don&rsquo;s Rental keeps 20% of each booking for bringing
            the renter, handling the booking, and running the site. At Bds$120 a day, that is{' '}
            <strong>Bds$96 a day to you</strong> and Bds$24 to us. No listing fee, and no
            commission on days your car does not rent.
          </p>
        </div>
      </section>

      <section className="lyc-form-section" aria-labelledby="lyc-form-heading">
        <h2 id="lyc-form-heading">List your car</h2>
        <p className="lyc-form-intro" id="list-your-car-form">
          Two minutes of details. This form does not submit to a database — it hands your
          details to us on WhatsApp, where you can attach photos. Your car is only listed after
          Devon reviews it and confirms with you.
        </p>

        <form className="lyc-form" onSubmit={onSubmit} noValidate>
          {Object.keys(errors).length > 0 && (
            <p className="lyc-error-summary" role="alert" tabIndex={-1} ref={errorSummaryRef}>
              A few details are missing below — nothing has been sent yet.
            </p>
          )}

          <fieldset>
            <legend>About you</legend>
            <div className="lyc-grid">
              <div className="lyc-field">
                <label htmlFor="lyc-ownerName">Your name</label>
                <input {...inputProps('ownerName')} type="text" autoComplete="name" required />
                {fieldError('ownerName')}
              </div>
              <div className="lyc-field">
                <label htmlFor="lyc-phone">WhatsApp number</label>
                <input
                  {...inputProps('phone')}
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  placeholder="(246) 555-0123"
                  required
                />
                {fieldError('phone')}
              </div>
              <div className="lyc-field lyc-field-wide">
                <label htmlFor="lyc-email">Email <span className="lyc-optional">(optional)</span></label>
                <input {...inputProps('email')} type="email" autoComplete="email" spellCheck={false} />
                {fieldError('email')}
              </div>
            </div>
          </fieldset>

          <fieldset>
            <legend>About the car</legend>
            <div className="lyc-grid">
              <div className="lyc-field">
                <label htmlFor="lyc-make">Make</label>
                <input {...inputProps('make')} type="text" placeholder="Suzuki" required />
                {fieldError('make')}
              </div>
              <div className="lyc-field">
                <label htmlFor="lyc-model">Model</label>
                <input {...inputProps('model')} type="text" placeholder="Swift" required />
                {fieldError('model')}
              </div>
              <div className="lyc-field">
                <label htmlFor="lyc-year">Year</label>
                <input {...inputProps('year')} type="number" inputMode="numeric" min={1990} max={2027} placeholder="2019" required />
                {fieldError('year')}
              </div>
              <div className="lyc-field">
                <label htmlFor="lyc-registration">Registration plate</label>
                <input {...inputProps('registration')} type="text" autoCapitalize="characters" spellCheck={false} required />
                {fieldError('registration')}
              </div>
              <div className="lyc-field">
                <label htmlFor="lyc-location">Where the car is kept</label>
                <input {...inputProps('location')} type="text" placeholder="Parish or area" required />
                {fieldError('location')}
              </div>
              <div className="lyc-field">
                <label htmlFor="lyc-dailyRate">
                  Daily rate you&rsquo;d like, Bds$ <span className="lyc-optional">(optional)</span>
                </label>
                <input {...inputProps('dailyRate')} type="number" inputMode="decimal" min={1} placeholder="120" />
                {ownerKeeps !== null && !errors.dailyRate && (
                  <p className="lyc-hint">
                    At that rate you keep <strong>Bds${ownerKeeps.toFixed(0)} a day</strong> after
                    the 20% commission.
                  </p>
                )}
                {fieldError('dailyRate')}
              </div>
              <div className="lyc-field lyc-field-wide">
                <label htmlFor="lyc-photos">
                  Photos of the car <span className="lyc-optional">(optional here)</span>
                </label>
                <input
                  id="lyc-photos"
                  name="photos"
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={onPhotos}
                  aria-describedby="lyc-photos-hint"
                />
                <p className="lyc-hint" id="lyc-photos-hint">
                  Pick them now to check them over — you&rsquo;ll attach the actual photos in the
                  WhatsApp chat, since this page can&rsquo;t upload them yet.
                </p>
                {photoPreviews.length > 0 && (
                  <ul className="lyc-photo-list">
                    {photoPreviews.map((photo) => (
                      <li key={photo.name}>
                        <img src={photo.url} alt="" width={96} height={72} loading="lazy" decoding="async" />
                        <span>{photo.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="lyc-field lyc-field-wide">
                <label htmlFor="lyc-notes">
                  Anything else <span className="lyc-optional">(optional)</span>
                </label>
                <textarea
                  {...inputProps('notes')}
                  rows={3}
                  placeholder="Mileage, condition, when it is usually free — whatever matters."
                />
              </div>
            </div>
          </fieldset>

          <button className="lyc-submit" type="submit">
            Send my car details on WhatsApp
          </button>
          <p className="lyc-submit-note">
            Opens WhatsApp to Don&rsquo;s Rental at (246) 268-2842 with the details above filled
            in. Prefer email?{' '}
            <a href={emailHref()} onClick={() => setHandoff('email')}>
              Send the same details by email
            </a>
            .
          </p>
          {handoff && (
            <p className="lyc-handoff" role="status">
              {handoff === 'whatsapp'
                ? 'WhatsApp should have opened with your details — press send there, attach your photos, and Devon will review your car and get back to you. Nothing is listed until he confirms with you.'
                : 'Your email app should have opened with your details — send it, attach your photos, and Devon will review your car and get back to you. Nothing is listed until he confirms with you.'}
            </p>
          )}
        </form>

        <p className="lyc-back">
          Just here to rent? <Link to="/book">Book the Swift instead</Link>.
        </p>
      </section>
    </div>
  );
}

export default ListYourCar;
