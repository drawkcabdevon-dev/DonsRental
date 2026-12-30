import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import '../styles/list-your-car.css';
import { api } from '../services/api';
import { BookingCard } from './OwnerDashboard';

/* Marketplace — list-your-car landing + owner intake. Submissions POST to
 * /api/owner-inquiries. Vehicle photos (max 8) upload first; their
 * URLs/paths ride with the inquiry.
 *
 * Redesign 2026-12-16 (Devon, via Google Stitch direction): real hero,
 * 85/15 earnings bar that fills on scroll, numbered process panels,
 * marquee, interactive earnings calculator, example tracking panel,
 * scroll-driven reveals (grey-to-black text, panels slide up).
 * Form logic unchanged. Example figures are labelled as examples —
 * no invented renters or payouts. */

const COMMISSION_RATE = 0.15; // Don's keeps 15%, owner 85%

interface IntakeFields {
  ownerName: string;
  phone: string;
  email: string;
  make: string;
  model: string;
  year: string;
  dailyRate: string;
  vehicleRules: string;
}

const EMPTY_FIELDS: IntakeFields = {
  ownerName: '',
  phone: '',
  email: '',
  make: '',
  model: '',
  year: '',
  dailyRate: '',
  vehicleRules: '',
};

type FieldErrors = Partial<Record<keyof IntakeFields, string>>;

function validate(fields: IntakeFields): FieldErrors {
  const errors: FieldErrors = {};
  if (!fields.ownerName.trim()) errors.ownerName = 'Tell us your name.';
  if (!fields.phone.trim()) errors.phone = 'We need a WhatsApp number to reach you about your car.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) {
    errors.email = 'Email is required — your owner sign-in link and rental requests go there.';
  }
  if (!fields.make.trim()) errors.make = 'For example: Suzuki, Toyota, Kia.';
  if (!fields.model.trim()) errors.model = 'For example: Swift, Vitz, Rio.';
  const year = Number(fields.year);
  if (!fields.year.trim() || !Number.isInteger(year) || year < 1990 || year > 2027) {
    errors.year = 'Enter the year, for example 2019.';
  }
  const rate = Number(fields.dailyRate);
  if (!fields.dailyRate.trim() || !Number.isFinite(rate) || rate <= 0) {
    errors.dailyRate = 'Enter the daily rate you would like, in Bds$.';
  }
  return errors;
}

// Convert any browser-decodable image to a bounded JPEG data URL, matching
// the backend's JPEG-only / 5MB upload contract.
async function fileToJpegDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`"${file.name}" could not be read as a photo. Try a JPG or PNG.`);
  });
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Photo upload is not supported in this browser.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.82);
}

/* Scroll reveal: content starts readable; when it enters view it fades
 * grey-to-black and slides up once. No observer / reduced motion =
 * shown as-is. */
function Reveal({
  children,
  className = '',
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15, rootMargin: '0px 0px -40px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`lyc-reveal ${shown ? 'lyc-reveal-shown' : ''} ${className}`}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </div>
  );
}

const MARQUEE_ITEMS = [
  'More bookings online',
  'Flat 15% commission',
  'You keep 85% of every booking',
  'Approve every renter',
  'Bookings & earnings tracked',
  'Every rental tracked',
];

function money(value: number): string {
  return `Bds$${Math.round(value).toLocaleString('en-GB')}`;
}

export function ListYourCar() {
  const [fields, setFields] = useState<IntakeFields>(EMPTY_FIELDS);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [photos, setPhotos] = useState<File[]>([]);
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  // Easy sign-up (Devon 2026-12-17): one short screen at a time
  // instead of one long form. Same fields, same backend submit.
  const [signupStep, setSignupStep] = useState(0);
  const [ruleChips, setRuleChips] = useState<string[]>([]);
  const [carChips, setCarChips] = useState<string[]>([]);
  const [coverIndex, setCoverIndex] = useState(0);
  const [uploadState, setUploadState] = useState<Record<string, 'uploading' | 'done' | 'failed'>>({});
  const uploadedRef = useRef<Record<string, { url: string; path: string }>>({});
  const [formInView, setFormInView] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const draftLoaded = useRef(false);
  const signupHeadingRef = useRef<HTMLHeadingElement>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const errorSummaryRef = useRef<HTMLParagraphElement>(null);
  const hscrollRef = useRef<HTMLDivElement>(null);
  const [panelIndex, setPanelIndex] = useState(0);

  // Direct link straight to the owner inquiry form, e.g.
  // /list-your-car#list-your-car-form (alias #owner-inquiry).
  // The browser's own anchor jump fires before React renders, so
  // scroll once mounted — and again shortly after, once images and
  // layout settle — landing the visitor on the form, not the hero.
  useEffect(() => {
    const hash = window.location.hash;
    if (hash !== '#list-your-car-form' && hash !== '#owner-inquiry') return;
    const scrollToForm = () => {
      document
        .getElementById('list-your-car-form')
        ?.scrollIntoView({ behavior: 'auto', block: 'start' });
    };
    const raf = requestAnimationFrame(scrollToForm);
    const timer = window.setTimeout(scrollToForm, 400);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, []);

  // Draft save/restore (fields + chips + step; photos cannot persist).
  useEffect(() => {
    try {
      const raw = localStorage.getItem('lyc-draft');
      if (raw) {
        const d = JSON.parse(raw);
        if (d.fields) setFields({ ...EMPTY_FIELDS, ...d.fields });
        if (Array.isArray(d.ruleChips)) setRuleChips(d.ruleChips);
        if (Array.isArray(d.carChips)) setCarChips(d.carChips);
        if (Number.isInteger(d.step)) setSignupStep(Math.min(3, Math.max(0, d.step)));
      }
    } catch { /* ignore */ }
    draftLoaded.current = true;
  }, []);
  useEffect(() => {
    if (!draftLoaded.current || status === 'sent') return;
    try { localStorage.setItem('lyc-draft', JSON.stringify({ fields, ruleChips, carChips, step: signupStep })); } catch { /* ignore */ }
  }, [fields, ruleChips, carChips, signupStep, status]);

  useEffect(() => {
    const el = document.getElementById('list-your-car-form');
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => setFormInView(entries.some((e) => e.isIntersecting)),
      { rootMargin: '-20% 0px -20% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const scrollToPanel = (index: number) => {
    const el = hscrollRef.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(2, index));
    el.scrollTo({ left: clamped * el.clientWidth, behavior: 'smooth' });
    setPanelIndex(clamped);
  };

  // Carousel auto-advance (Devon): moves on its own every 4.5s,
  // pauses while the visitor is touching/hovering/focused in it or
  // has just used the arrows, and respects reduced motion.
  const hscrollPausedUntil = useRef(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      const el = hscrollRef.current;
      if (!el || Date.now() < hscrollPausedUntil.current) return;
      const rect = el.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) return;
      const current = Math.round(el.scrollLeft / el.clientWidth);
      const next = (current + 1) % 3;
      el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
      setPanelIndex(next);
    }, 4500);
    return () => window.clearInterval(timer);
  }, []);

  // Container height follows the current panel so shorter panels
  // do not leave dead space under them (Devon, 2026-12-16).
  useEffect(() => {
    const el = hscrollRef.current;
    if (!el) return;
    const sync = () => {
      const panel = el.children[panelIndex] as HTMLElement | undefined;
      if (panel) el.style.height = `${panel.offsetHeight}px`;
    };
    sync();
    window.addEventListener('resize', sync);
    const ro = new ResizeObserver(sync);
    if (el.children[panelIndex]) ro.observe(el.children[panelIndex] as HTMLElement);
    return () => { window.removeEventListener('resize', sync); ro.disconnect(); };
  }, [panelIndex]);

  const pauseCarousel = () => {
    hscrollPausedUntil.current = Date.now() + 10000;
  };

  const onHscroll = () => {
    const el = hscrollRef.current;
    if (!el || el.clientWidth === 0) return;
    setPanelIndex(Math.round(el.scrollLeft / el.clientWidth));
  };

  // Earnings calculator (example only — nothing is submitted from here).
  const [calcRate, setCalcRate] = useState('120');
  const [calcDays, setCalcDays] = useState(15);
  const calcRateNumber = Number(calcRate);
  const calcValid = Number.isFinite(calcRateNumber) && calcRateNumber > 0;
  const calcOwnerDay = calcValid ? calcRateNumber * (1 - COMMISSION_RATE) : 0;
  const calcFeeDay = calcValid ? calcRateNumber * COMMISSION_RATE : 0;

  const photoPreviews = useMemo(
    () => photos.map((file) => ({ name: file.name, url: URL.createObjectURL(file) })),
    [photos],
  );

  const rate = Number(fields.dailyRate);
  const ownerKeeps = Number.isFinite(rate) && rate > 0 ? rate * (1 - COMMISSION_RATE) : null;

  const setField = (key: keyof IntakeFields) => (
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    if (status === 'sent' || status === 'sending') return;
    setFields((prev) => ({ ...prev, [key]: event.target.value }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setStatus('idle');
  };

  const onPhotos = (event: ChangeEvent<HTMLInputElement>) => {
    if (status === 'sent' || status === 'sending') return;
    const picked = Array.from(event.target.files ?? []).filter((file) => file.type.startsWith('image/'));
    setPhotos((prev) => [...prev, ...picked].slice(0, 8));
    setPhotoError('');
    setStatus('idle');
  };

  const SIGNUP_STEPS: { title: string; hint: string; fields: (keyof IntakeFields)[] }[] = [
    { title: 'Your car', hint: 'Just the basics — make, model and year.', fields: ['make', 'model', 'year'] },
    { title: 'Rate & rules', hint: 'You set the price. Our Swift rents at Bds$120/day as a guide.', fields: ['dailyRate', 'vehicleRules'] },
    { title: 'About you', hint: 'So we can reach you about your car.', fields: ['ownerName', 'phone', 'email'] },
    { title: 'Photos & review', hint: 'Add photos, check everything, then submit.', fields: [] },
  ];
  const RULE_CHIPS = ['Drivers 25+ only (your rule)', 'No smoking', 'Barbados only', '2-day minimum', 'No pets'];
  const CAR_CHIPS = ['5 seats', '7 seats', 'Automatic', 'Manual', 'Air conditioning', 'Christ Church', 'St. Michael', 'St. James', 'St. Philip'];
  const toggleChip = (list: string[], setList: (v: string[]) => void, chip: string) =>
    setList(list.includes(chip) ? list.filter((c) => c !== chip) : [...list, chip]);
  const lastStep = SIGNUP_STEPS.length - 1;

  const goToStep = (step: number) => {
    const next = Math.max(0, Math.min(lastStep, step));
    if (next === 1 && !fields.dailyRate.trim() && calcValid) {
      setFields((prev) => (prev.dailyRate.trim() ? prev : { ...prev, dailyRate: calcRate }));
    }
    setSignupStep(next);
    requestAnimationFrame(() => signupHeadingRef.current?.focus());
  };

  const continueSignup = () => {
    const all = validate(fields);
    const stepErrors: FieldErrors = {};
    for (const key of SIGNUP_STEPS[signupStep].fields) {
      if (all[key]) stepErrors[key] = all[key];
    }
    setErrors(stepErrors);
    if (Object.keys(stepErrors).length > 0) {
      requestAnimationFrame(() => errorSummaryRef.current?.focus());
      return;
    }
    goToStep(signupStep + 1);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (status === 'sending' || status === 'sent') return;
    // Enter / Continue on an early screen just moves to the next one.
    if (signupStep < lastStep) {
      continueSignup();
      return;
    }
    const nextErrors = validate(fields);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setStatus('idle');
      const firstBad = SIGNUP_STEPS.findIndex((step) =>
        step.fields.some((key) => nextErrors[key]),
      );
      if (firstBad >= 0) setSignupStep(firstBad);
      requestAnimationFrame(() => errorSummaryRef.current?.focus());
      return;
    }
    if (photos.length === 0) {
      setPhotoError('Add at least one photo of your car so renters can see it — front, side, interior and dash are ideal.');
      return;
    }
    setStatus('sending');
    setStatusMessage('');
    try {
      const ordered = [photos[coverIndex], ...photos.filter((_, i) => i !== coverIndex)].filter(Boolean);
      const uploaded: { url: string; path: string }[] = [];
      for (const photo of ordered) {
        const key = `${photo.name}-${photo.size}`;
        if (uploadedRef.current[key]) { uploaded.push(uploadedRef.current[key]); continue; }
        setUploadState((prev) => ({ ...prev, [key]: 'uploading' }));
        try {
          const result = await api.uploadVehiclePhoto(await fileToJpegDataUrl(photo));
          uploadedRef.current[key] = result;
          setUploadState((prev) => ({ ...prev, [key]: 'done' }));
          uploaded.push(result);
        } catch (uploadErr) {
          setUploadState((prev) => ({ ...prev, [key]: 'failed' }));
          throw new Error(`"${photo.name}" did not upload. Check your connection and submit again — photos already uploaded are kept, only the failed one retries.`);
        }
      }
      const result = await api.submitOwnerInquiry({
        ownerName: fields.ownerName.trim(),
        phone: fields.phone.trim(),
        email: fields.email.trim(),
        make: fields.make.trim(),
        model: fields.model.trim(),
        year: Number(fields.year),
        registration: '',
        location: carChips.filter((c) => c.startsWith('St.') || c === 'Christ Church').join(', '),
        dailyRate: Number(fields.dailyRate),
        notes: carChips.length ? `Car details: ${carChips.join(', ')}` : '',
        vehicleRules: [...ruleChips, fields.vehicleRules.trim()].filter(Boolean).join('. '),
        photoCount: uploaded.length,
        photoUrls: uploaded.map((u) => u.url),
        photoPaths: uploaded.map((u) => u.path),
      });
      setStatus('sent');
      try { localStorage.removeItem('lyc-draft'); } catch { /* ignore */ }
      setStatusMessage(`Thanks — your details are in (ref ${result.inquiryId}). ${uploaded.length} photo${uploaded.length === 1 ? '' : 's'} uploaded. What happens next: Devon reviews your car, rate and photos and approves it before anything is listed — your car is not live yet. He checks the details match the photos and the rate works, then contacts you on WhatsApp at ${fields.phone.trim()} to confirm listing. Questions meanwhile? WhatsApp (246) 268-2842.`);
    } catch (err) {
      setStatus('error');
      setStatusMessage(err instanceof Error ? err.message : 'Submission failed. Please try again.');
    }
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
      {/* ── Hero ─────────────────────────────────────── */}
      <section className="lyc-hero">
        <div className="lyc-hero-inner">
          <Reveal className="lyc-hero-copy">
            <img className="lyc-hero-logo" src="/dons-rental-logo.png" alt="Don's Rental" />
            <div className="lyc-hero-rule" aria-hidden="true" />
            <p className="lyc-kicker-chip">For Barbados rental businesses · bookings managed online</p>
            <h1>
              More bookings. <span className="lyc-highlight">Every booking tracked.</span>
            </h1>
            <p className="lyc-lede">
              Already running a rental business? Put your cars on one standard online system:
              customers book on the website, requests come straight to you to accept, and every
              rental, day and dollar is tracked in one place — so you can see exactly what each
              car is earning. You set your daily rate; we take a flat 15% on each booking and
              you keep 85%.
            </p>
            <div className="lyc-hero-actions">
              <a className="lyc-cta" href="#list-your-car-form">
                Tell us about your car <span aria-hidden="true">→</span>
              </a>
              <p className="lyc-hero-note">Your cars · your rates · your rules</p>
            </div>
          </Reveal>
          <Reveal delay={120}>
            <figure className="lyc-hero-photo">
              <img
                src="/vehicle.webp"
                alt="The Suzuki Swift currently renting through Don's Rental in Barbados"
                width={800}
                height={560}
                fetchPriority="high"
              />
              <figcaption>
                <span>Our own Suzuki Swift</span>
                <span className="lyc-price-chip">Bds$120 / day</span>
              </figcaption>
            </figure>
            <p className="lyc-hero-caption">How are you tracking your bookings?</p>
          </Reveal>
        </div>
      </section>

      {/* ── Earnings strip ───────────────────────────── */}
      <section className="lyc-earnings" aria-label="How the money splits">
        <div className="lyc-earnings-inner">
          <Reveal>
            <p className="lyc-earnings-line">
              Bds$120/day = <span className="lyc-highlight">Bds$102 to you</span>
            </p>
            <div
              className="lyc-split-bar"
              role="img"
              aria-label="Of every booking, you keep 85 percent and Don's Rental keeps 15 percent"
            >
              <div className="lyc-split-owner">
                <span>85% owner keep (Bds$102)</span>
              </div>
              <div className="lyc-split-fee">
                <span>15%</span>
              </div>
            </div>
            <p className="lyc-earnings-note">
              Flat 15% commission on bookings you accept — tracked against every rental, so
              the split is always clear.
            </p>
          </Reveal>
        </div>
      </section>

            {/* ── Marquee ──────────────────────────────────── */}
      <div className="lyc-marquee" aria-label={MARQUEE_ITEMS.join('. ')}>
        <div className="lyc-marquee-track" aria-hidden="true">
          {[0, 1].map((copy) => (
            <div className="lyc-marquee-group" key={copy}>
              {MARQUEE_ITEMS.map((item) => (
                <span className="lyc-marquee-item" key={item}>
                  {item} <span className="lyc-marquee-dot">•</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
      {/* ── Horizontal flow: how / money / tracking ──── */}
      <div className="lyc-hscroll-wrap">
        <div className="lyc-hscroll-controls">
          <p className="lyc-hscroll-label" aria-live="polite">
            {['How it works', 'The money, plainly', 'Every rental tracked'][panelIndex]}
            <span> {panelIndex + 1} / 3 — scroll sideways</span>
          </p>
          <div className="lyc-hscroll-buttons">
            <button type="button" onClick={() => { pauseCarousel(); scrollToPanel(panelIndex - 1); }} disabled={panelIndex === 0} aria-label="Previous section">←</button>
            <button type="button" onClick={() => { pauseCarousel(); scrollToPanel(panelIndex + 1); }} disabled={panelIndex === 2} aria-label="Next section">→</button>
          </div>
        </div>
        <div className="lyc-hscroll" ref={hscrollRef} onScroll={onHscroll} onPointerDown={pauseCarousel} onTouchStart={pauseCarousel} onMouseEnter={pauseCarousel} onFocus={pauseCarousel} tabIndex={0} aria-label="How it works, the money, and tracking — scroll sideways">
      {/* ── How it works ─────────────────────────────── */}
      <section className="lyc-section lyc-panel" aria-labelledby="lyc-how-heading">
        <Reveal>
          <p className="lyc-eyebrow">Process</p>
          <h2 id="lyc-how-heading">How it works</h2>
        </Reveal>
        <ol className="lyc-steps">
          <li>
            <Reveal>
              <div className="lyc-step-panel">
                <p className="lyc-step-number" aria-hidden="true">01</p>
                <h3>Your details</h3>
                <p>
                  Your name, WhatsApp number, and email. Your email is where rental requests
                  and your owner sign-in link are sent, so use one you check.
                </p>
                <p className="lyc-step-foot">Step 01 / 03</p>
              </div>
            </Reveal>
          </li>
          <li>
            <Reveal delay={80}>
              <div className="lyc-step-panel lyc-step-panel-alt">
                <p className="lyc-step-number" aria-hidden="true">02</p>
                <h3>Your car&rsquo;s details</h3>
                <p>
                  Make, model, year, photos, and the daily rate you would like — plus any
                  rules for the car, like minimum driver age or where it can go. We hold
                  renters to them.
                </p>
                <p className="lyc-step-foot">You set the rate</p>
              </div>
            </Reveal>
          </li>
          <li>
            <Reveal delay={160}>
              <div className="lyc-step-panel">
                <p className="lyc-step-number" aria-hidden="true">03</p>
                <h3>You approve every request</h3>
                <p>
                  We market and host your car. When someone wants it, the request comes to
                  you with the renter&rsquo;s details and dates. Nothing is booked until you
                  accept it.
                </p>
                <p className="lyc-step-foot">Full control</p>
              </div>
            </Reveal>
          </li>
        </ol>
      </section>

      {/* ── The money, plainly ───────────────────────── */}
      <section className="lyc-section lyc-panel" aria-labelledby="lyc-money-heading">
        <Reveal>
          <p className="lyc-eyebrow">Transparent math</p>
          <h2 id="lyc-money-heading">The money, plainly.</h2>
          <p className="lyc-section-lede">
            You set the daily rate. Don&rsquo;s Rental keeps 15% of each booking for hosting
            and marketing your car, managing rentals, and tracking every booking — you keep
            85%. Try your own numbers:
          </p>
        </Reveal>
        <Reveal delay={80}>
          <div className="lyc-calculator">
            <div className="lyc-calc-controls">
              <div className="lyc-field">
                <label htmlFor="lyc-calc-rate">Your daily rate (Bds$)</label>
                <input
                  id="lyc-calc-rate"
                  type="number"
                  inputMode="decimal"
                  min={1}
                  value={calcRate}
                  onChange={(event) => setCalcRate(event.target.value)}
                />
              </div>
              <div className="lyc-field">
                <label htmlFor="lyc-calc-days">
                  Days rented per month: <strong>{calcDays} days</strong>
                </label>
                <input
                  id="lyc-calc-days"
                  type="range"
                  min={1}
                  max={30}
                  step={1}
                  value={calcDays}
                  onChange={(event) => setCalcDays(Number(event.target.value))}
                />
              </div>
              <div className="lyc-calc-callouts">
                <p>
                  <strong>Tracked per booking</strong>
                  <span>Every accepted rental shows gross, commission and your share.</span>
                </p>
                <p>
                  <strong>Monthly breakdown</strong>
                  <span>Bookings, days rented and earnings in one record for your books.</span>
                </p>
              </div>
            </div>
            <div className="lyc-calc-result" aria-live="polite">
              <p className="lyc-calc-result-head">
                <span>You keep 85%</span>
                <span className="lyc-price-chip">Flat 15% fee</span>
              </p>
              <dl>
                <div>
                  <dt>Per day to you</dt>
                  <dd>{calcValid ? money(calcOwnerDay) : '—'}</dd>
                </div>
                <div>
                  <dt>Don&rsquo;s Rental (15%)</dt>
                  <dd>{calcValid ? `${money(calcFeeDay)} / day` : '—'}</dd>
                </div>
              </dl>
              <p className="lyc-calc-monthly-label">
                Example — {calcDays} {calcDays === 1 ? 'day' : 'days'} a month
              </p>
              <p className="lyc-calc-monthly">
                <span className="lyc-highlight">
                  {calcValid ? money(calcOwnerDay * calcDays) : '—'}
                </span>{' '}
                <span className="lyc-calc-monthly-note">to you / month</span>
              </p>
              <p className="lyc-hint">
                Example only, at the rate and days above. What your car earns depends on
                the bookings you accept.
              </p>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ── Tracking / control ───────────────────────── */}
      <section className="lyc-section lyc-panel" aria-labelledby="lyc-tracking-heading">
        <Reveal>
          <p className="lyc-eyebrow">Owner dashboard</p>
          <h2 id="lyc-tracking-heading">Every rental tracked. Total control.</h2>
          <p className="lyc-section-lede">
            Most car rentals in Barbados are managed offline — sporadic, spontaneous, and
            with no tracking for future reference. Managed online with us, every booking is
            recorded: who the car was sent to, how many bookings it had, and what it
            earned. You get a clear monthly breakdown — bookings, days rented, earnings,
            and your payout — for future reference, banking, and accounting.
          </p>
        </Reveal>
        <Reveal delay={80}>
          <div className="lyc-dashboard" role="img" aria-label="Example owner dashboard showing tracked rentals, gross amounts, and your 85 percent share">
            <div className="lyc-dashboard-head">
              <span>Your car · active listing</span>
              <span className="lyc-dashboard-example">Example</span>
            </div>
            <div className="lyc-dashboard-body">
              <table className="lyc-dashboard-table">
                <thead>
                  <tr>
                    <th scope="col">Rental</th>
                    <th scope="col">Gross</th>
                    <th scope="col">Your 85%</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Example booking · 3 days</td>
                    <td>Bds$360</td>
                    <td className="lyc-dashboard-share">Bds$306</td>
                  </tr>
                  <tr>
                    <td>Example booking · 4 days</td>
                    <td>Bds$480</td>
                    <td className="lyc-dashboard-share">Bds$408</td>
                  </tr>
                  <tr>
                    <td>Example booking · 5 days</td>
                    <td>Bds$600</td>
                    <td className="lyc-dashboard-share">Bds$510</td>
                  </tr>
                </tbody>
              </table>
              <div className="lyc-dashboard-side">
                <p className="lyc-dashboard-side-head">You set your rate &amp; your rules</p>
                <dl>
                  <div>
                    <dt>Daily rate</dt>
                    <dd>Yours to set</dd>
                  </div>
                  <div>
                    <dt>Availability</dt>
                    <dd>Mark unavailable when you need it</dd>
                  </div>
                  <div>
                    <dt>Requests</dt>
                    <dd>Accept or decline</dd>
                  </div>
                </dl>
                <p className="lyc-dashboard-total">
                  Example total <strong>Bds$1,224</strong>
                </p>
              </div>
            </div>
          </div>
        </Reveal>
        <Reveal delay={120}>
          <ul className="lyc-control-list">
            <li>
              <h3>Marketing and management handled</h3>
              <p>
                We host the listing, pay for the marketing, and manage the rental side
                online — bringing you renters without you chasing bookings or keeping
                paper records.
              </p>
            </li>
            <li>
              <h3>You stay in control</h3>
              <p>
                Accept or decline each request, set your rate, and mark the car unavailable
                whenever you need it yourself.
              </p>
            </li>
            <li>
              <h3>A record you can keep</h3>
              <p>
                Every rental tracked — who the car went to, how many bookings it had, and
                what it earned — so you always have a record to look back on.
              </p>
            </li>
          </ul>
        </Reveal>
      </section>

        </div>
        <div className="lyc-hscroll-dots" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span key={i} className={i === panelIndex ? 'lyc-dot-active' : ''} />
          ))}
        </div>
      </div>


      {/* ── Owner dashboard example ──────────────────── */}
      <section className="lyc-section lyc-owner-example" aria-labelledby="lyc-owner-example-heading">
        <Reveal>
          <p className="lyc-eyebrow">Owner dashboard</p>
          <h2 id="lyc-owner-example-heading">See your owner dashboard</h2>
          <p className="lyc-section-lede">
            This is exactly what you see when tracking your rentals — example screens with
            example details, so you know what you are signing up for.
          </p>
        </Reveal>
        <div className="lyc-phone-row" tabIndex={0} aria-label="Example owner dashboard screens — swipe sideways">
          <figure className="lyc-phone">
            <span className="lyc-example-chip">Example</span>
            <div className="lyc-phone-screen">
              <p className="lyc-phone-title">Owner dashboard</p>
              <p className="lyc-phone-sub">owner@example.com</p>
              <div className="lyc-phone-stats">
                <div><span>Bookings</span><strong>12</strong></div>
                <div><span>You earned</span><strong>Bds$1,224</strong></div>
                <div><span>Upcoming</span><strong>2</strong></div>
                <div><span>Pending</span><strong>1</strong></div>
              </div>
              <img src="/vehicle.webp" alt="Example listed car" className="lyc-phone-car" />
              <p className="lyc-phone-car-name">2019 Suzuki Swift</p>
              <p className="lyc-phone-sub">Bds$120/day · Listed on site</p>
              <p className="lyc-phone-toggle">Available for rent <span className="lyc-toggle-on" aria-hidden="true" /></p>
            </div>
            <figcaption>Track bookings &amp; earnings</figcaption>
          </figure>
          <figure className="lyc-phone">
            <span className="lyc-example-chip">Example</span>
            <div className="lyc-phone-screen lyc-phone-screen-card">
              <p className="lyc-phone-title">Rental requests</p>
              <BookingCard
                refLabel="BK-EXAMPLE"
                b={{ bookingId: 'BK-EXAMPLE', vehicleName: '2019 Suzuki Swift', customerName: 'Example Renter', pickupDate: '2027-01-10', pickupTime: '09:00', returnDate: '2027-01-13', returnTime: '09:00', pickupLocation: 'Airport', totalCost: '360', totalDays: '3', status: 'Pending', ownerPayout: 306, commission: 54 }}
                actions={<span className="lyc-example-actions"><button type="button" disabled>Accept</button><button type="button" disabled>Decline</button></span>}
              />
              <p className="lyc-phone-sub">Respond by the time shown on the request. Nothing is booked until you accept.</p>
            </div>
            <figcaption>Approve every request</figcaption>
          </figure>
          <figure className="lyc-phone">
            <span className="lyc-example-chip">Example</span>
            <div className="lyc-phone-screen">
              <p className="lyc-phone-title">Earnings by month</p>
              <table className="lyc-phone-table">
                <thead><tr><th>Month</th><th>Gross</th><th>Your 85%</th></tr></thead>
                <tbody>
                  <tr><td>Example month</td><td>Bds$720</td><td>Bds$612</td></tr>
                  <tr><td>Example month</td><td>Bds$720</td><td>Bds$612</td></tr>
                </tbody>
              </table>
              <p className="lyc-phone-total">Example total <strong>Bds$1,224</strong></p>
              <button type="button" className="lyc-phone-csv" disabled>Export CSV</button>
              <p className="lyc-phone-sub">A monthly record for your books, banking and accounting.</p>
            </div>
            <figcaption>Monthly record for your books</figcaption>
          </figure>
        </div>
      </section>

      {/* ── Intake form ──────────────────────────────── */}
      <section className="lyc-section lyc-form-section" id="list-your-car-form" aria-labelledby="lyc-form-heading">
        <Reveal>
          <p className="lyc-eyebrow">Get started</p>
          <h2 id="lyc-form-heading">Tell us about your car</h2>
          <p className="lyc-form-intro">
            Want to see your car listed here online? Submit your details if you are
            interested.
          </p>
        </Reveal>

        <Reveal delay={80}>
          <form className="lyc-form lyc-signup" onSubmit={onSubmit} noValidate>
            <div className="lyc-signup-progress" aria-label={`Sign-up step ${signupStep + 1} of ${SIGNUP_STEPS.length}: ${SIGNUP_STEPS[signupStep].title}`}>
              <p className="lyc-signup-step-label">
                Step {signupStep + 1} of {SIGNUP_STEPS.length} — {SIGNUP_STEPS[signupStep].title}
              </p>
              <div className="lyc-signup-bar" aria-hidden="true">
                <span style={{ width: `${((signupStep + 1) / SIGNUP_STEPS.length) * 100}%` }} />
              </div>
              <ol className="lyc-signup-dots" aria-hidden="true">
                {SIGNUP_STEPS.map((step, i) => (
                  <li key={step.title} className={i === signupStep ? 'lyc-dot-active' : i < signupStep ? 'lyc-dot-done' : ''}>
                    {step.title}
                  </li>
                ))}
              </ol>
            </div>

            <h3 className="lyc-signup-heading" tabIndex={-1} ref={signupHeadingRef}>
              {SIGNUP_STEPS[signupStep].title}
            </h3>
            <p className="lyc-signup-hint">{SIGNUP_STEPS[signupStep].hint}</p>

            {Object.values(errors).some(Boolean) && (
              <p className="lyc-error-summary" role="alert" tabIndex={-1} ref={errorSummaryRef}>
                A few details are missing below — nothing has been sent yet.
              </p>
            )}

            {signupStep === 2 && (
              <fieldset>
                <legend className="lyc-visually-hidden">About you</legend>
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
                    <label htmlFor="lyc-email">Email</label>
                    <input {...inputProps('email')} type="email" autoComplete="email" spellCheck={false} />
                    {fieldError('email')}
                  </div>
                </div>
              </fieldset>
            )}

            {signupStep === 0 && (
              <fieldset>
                <legend className="lyc-visually-hidden">Your car</legend>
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
                </div>
                <p className="lyc-chip-label">Car details <span className="lyc-optional">(optional — tap any that apply)</span></p>
                <div className="lyc-chips">
                  {CAR_CHIPS.map((chip) => (
                    <button key={chip} type="button" className={`lyc-chip${carChips.includes(chip) ? ' lyc-chip-on' : ''}`} aria-pressed={carChips.includes(chip)} onClick={() => toggleChip(carChips, setCarChips, chip)}>{chip}</button>
                  ))}
                </div>
              </fieldset>
            )}

            {signupStep === 1 && (
              <fieldset>
                <legend className="lyc-visually-hidden">Your rate and rules</legend>
                <div className="lyc-grid">
                  <div className="lyc-field">
                    <label htmlFor="lyc-dailyRate">
                      Daily rate you&rsquo;d like, Bds$
                    </label>
                    <input {...inputProps('dailyRate')} type="number" inputMode="decimal" min={1} placeholder="120" required />
                    {ownerKeeps !== null && !errors.dailyRate && (
                      <p className="lyc-hint">
                        At that rate you keep <strong>Bds${ownerKeeps.toFixed(0)} a day</strong>{' '}
                        (85%) after the 15% commission.
                      </p>
                    )}
                    <p className="lyc-hint">Guide: our own Suzuki Swift rents at Bds$120/day.</p>
                    {fieldError('dailyRate')}
                  </div>
                  <div className="lyc-field lyc-field-wide">
                    <p className="lyc-chip-label">Rules <span className="lyc-optional">(tap any that apply)</span></p>
                    <div className="lyc-chips">
                      {RULE_CHIPS.map((chip) => (
                        <button key={chip} type="button" className={`lyc-chip${ruleChips.includes(chip) ? ' lyc-chip-on' : ''}`} aria-pressed={ruleChips.includes(chip)} onClick={() => toggleChip(ruleChips, setRuleChips, chip)}>{chip}</button>
                      ))}
                    </div>
                    <label htmlFor="lyc-vehicleRules">
                      Anything else? <span className="lyc-optional">(optional note)</span>
                    </label>
                    <textarea
                      {...inputProps('vehicleRules')}
                      rows={3}
                      placeholder="For example: drivers 25 and over only, no smoking, Barbados only."
                    />
                  </div>
                </div>
              </fieldset>
            )}

            {signupStep === 3 && (
              <fieldset>
                <legend className="lyc-visually-hidden">Photos and finish</legend>
                <div className="lyc-grid">
                  <div className="lyc-field lyc-field-wide">
                    <label htmlFor="lyc-photos">
                      Photos of the car
                    </label>
                    <div className="lyc-photo-drop">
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
                        Up to 8 photos — front, side, interior and dash are ideal. Tap
                        "Cover" on the photo renters see first. They upload when you submit.
                      </p>
                    </div>
                    {photoError && <p className="lyc-error" role="alert">{photoError}</p>}
                    {photoPreviews.length > 0 && (
                      <ul className="lyc-photo-list">
                        {photoPreviews.map((photo, i) => {
                          const file = photos[i];
                          const state = file ? uploadState[`${file.name}-${file.size}`] : undefined;
                          return (
                          <li key={`${photo.name}-${i}`}>
                            <img src={photo.url} alt="" width={96} height={72} loading="lazy" decoding="async" />
                            <span>{photo.name}{state === 'uploading' ? ' — uploading…' : state === 'done' ? ' — uploaded ✓' : state === 'failed' ? ' — failed, will retry on submit' : ''}</span>
                            <button type="button" className={`lyc-photo-cover${coverIndex === i ? ' lyc-chip-on' : ''}`} aria-pressed={coverIndex === i} onClick={() => setCoverIndex(i)}>{coverIndex === i ? 'Cover ✓' : 'Cover'}</button>
                            <button type="button" className="lyc-photo-remove" aria-label={`Remove ${photo.name}`} onClick={() => { setPhotos((prev) => prev.filter((_, j) => j !== i)); if (coverIndex >= i) setCoverIndex(0); }}>Remove</button>
                          </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
                <div className="lyc-signup-review">
                  <p className="lyc-signup-review-head">Check your details</p>
                  {photoPreviews[coverIndex] && <img className="lyc-review-thumb" src={photoPreviews[coverIndex].url} alt="Your car cover photo" />}
                  {[
                    { title: 'Your car', step: 0, rows: [['Car', `${fields.year} ${fields.make} ${fields.model}`], ['Details', carChips.join(', ')]] },
                    { title: 'Rate & rules', step: 1, rows: [['Rate', `Bds$${fields.dailyRate} a day${ownerKeeps !== null ? ` — you keep Bds$${ownerKeeps.toFixed(0)} (85%)` : ''}`], ['Rules', [...ruleChips, fields.vehicleRules.trim()].filter(Boolean).join('. ')]] },
                    { title: 'About you', step: 2, rows: [['Name', fields.ownerName], ['WhatsApp', fields.phone], ['Email', fields.email]] },
                    { title: 'Photos', step: 3, rows: [['Photos', photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'} ready` : 'None yet — at least one is needed']] },
                  ].map((group) => (
                    <section key={group.title} className="lyc-review-group" aria-label={group.title}>
                      <div className="lyc-review-group-head"><h4>{group.title}</h4><button type="button" onClick={() => goToStep(group.step)}>Edit</button></div>
                      {group.rows.filter(([, v]) => v).map(([label, value]) => (
                        <div key={label} className="lyc-review-row"><span>{label}</span><strong>{value}</strong></div>
                      ))}
                    </section>
                  ))}
                </div>
              </fieldset>
            )}

            <div className="lyc-signup-nav">
              {signupStep > 0 && status !== 'sent' && (
                <button type="button" className="lyc-signup-back" onClick={() => goToStep(signupStep - 1)} disabled={status === 'sending'}>
                  ← Back
                </button>
              )}
              {signupStep < lastStep ? (
                <button className="lyc-submit lyc-signup-next" type="submit">
                  Continue →
                </button>
              ) : (
                <button className="lyc-submit lyc-signup-next" type="submit" disabled={status === 'sending' || status === 'sent'}>
                  {status === 'sending' ? 'Submitting…' : status === 'sent' ? 'Submitted' : 'Submit your details'}
                </button>
              )}
            </div>
            <p className="lyc-submit-note">
              {signupStep < lastStep
                ? 'One short screen at a time — nothing is sent until the last step.'
                : "Submitting sends your details to Don\u2019s Rental so we can get your car listed and managed."}
            </p>
            {status === 'sent' && <p className="lyc-handoff" role="status">{statusMessage}</p>}
            {status === 'error' && <p className="lyc-error" role="alert">{statusMessage}</p>}
          </form>
        </Reveal>

        <p className="lyc-back">
          Just here to rent? <Link to="/book">Book the Swift instead</Link>.
        </p>
      </section>

      {!formInView && status !== 'sent' && (
        <div className="lyc-sticky-bar" role="region" aria-label="List your car">
          <div className="lyc-sticky-info">
            <span>Example: Bds$120/day</span>
            <strong>You keep Bds$102</strong>
          </div>
          <a className="lyc-sticky-cta" href="#list-your-car-form">List your car</a>
        </div>
      )}
      {formInView && status !== 'sent' && (
        <div className="lyc-sticky-bar" role="region" aria-label="Sign-up progress">
          <div className="lyc-sticky-info">
            <span>Step {signupStep + 1} of {SIGNUP_STEPS.length} — {SIGNUP_STEPS[signupStep].title}</span>
            <strong>{ownerKeeps !== null ? `You keep Bds$${ownerKeeps.toFixed(0)}/day (85%)` : 'You keep 85%'}</strong>
          </div>
          {signupStep > 0 && (
            <button type="button" className="lyc-sticky-back" onClick={() => goToStep(signupStep - 1)} disabled={status === 'sending'}>Back</button>
          )}
          <button type="button" className="lyc-sticky-cta" disabled={status === 'sending'}
            onClick={() => {
              if (signupStep < lastStep) { continueSignup(); return; }
              document.querySelector<HTMLFormElement>('.lyc-signup')?.requestSubmit();
            }}>
            {signupStep < lastStep ? 'Continue' : status === 'sending' ? 'Submitting…' : 'Submit'}
          </button>
        </div>
      )}
    </div>
  );
}
