import { motion, useInView, AnimatePresence, useReducedMotion } from 'motion/react';
import { useRef, useState, useEffect, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import type { Vehicle } from '../types';

interface LandingPageProps {
  onBookNow: () => void;
  user: { email: string; name: string; googleId: string } | null;
  onRenderGoogleButton: (containerId: string) => void;
}

/* ─── SVG Icons ────────────────────────────────────── */
const Icons = {
  car: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M5 17h14M5 17a2 2 0 01-2-2V9a2 2 0 012-2h1l2-3h8l2 3h1a2 2 0 012 2v6a2 2 0 01-2 2M5 17a2 2 0 100 4 2 2 0 000-4zm14 0a2 2 0 100 4 2 2 0 000-4z" />
    </svg>
  ),
  calendar: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" />
    </svg>
  ),
  camera: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z" /><circle cx="12" cy="13" r="4" />
    </svg>
  ),
  check: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M20 6L9 17l-5-5" />
    </svg>
  ),
  bolt: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
    </svg>
  ),
  shield: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  ),
  clock: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />
    </svg>
  ),
  globe: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
    </svg>
  ),
  star: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
    </svg>
  ),
  arrowRight: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M5 12h14M12 5l7 7-7 7" />
    </svg>
  ),
  phone: (props: React.SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="5" y="2" width="14" height="20" rx="2" /><path d="M12 18h.01" />
    </svg>
  ),
};

/* ─── Animated Counter ─────────────────────────────── */
function AnimCounter({ target, prefix = '', suffix = '' }: { target: number; prefix?: string; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const isInView = useInView(ref, { once: true });
  const [val, setVal] = useState(target);
  useEffect(() => {
    if (!isInView) return;
    let start = 0; setVal(0);
    const dur = 1200;
    const step = (ts: number) => {
      if (!start) start = ts;
      const p = Math.min((ts - start) / dur, 1);
      setVal(Math.floor(p * target));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, [isInView, target]);
  return <span ref={ref}>{prefix}{val}{suffix}</span>;
}

/* ─── Marquee ──────────────────────────────────────── */
const MARQUEE = ['Airport Pickup', 'Guest Booking', '24/7 Online', 'Pay At Pick-up', 'Insurance Included', 'Barbados Fleet', 'Owner-Listed Cars', 'Fast & Easy'];
function Marquee() {
  const reduced = useReducedMotion();
  const itemStyle: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-black)', textTransform: 'uppercase', letterSpacing: '0.08em', whiteSpace: 'nowrap' };
  if (reduced) {
    return (
      <div style={{ width: '100%', overflow: 'hidden', backgroundColor: 'var(--color-yellow)', padding: 'var(--space-3) var(--space-4)', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', columnGap: 'var(--space-6)', rowGap: 'var(--space-1)' }}>
          {MARQUEE.map((item) => <span key={item} style={itemStyle}>{item}</span>)}
        </div>
      </div>
    );
  }
  return (
    <div aria-label={MARQUEE.join(', ')} style={{ width: '100%', maxWidth: '100vw', overflow: 'hidden', backgroundColor: 'var(--color-yellow)', padding: 'var(--space-3) 0', boxSizing: 'border-box' }}>
      <motion.div animate={{ x: ['0%', '-50%'] }} transition={{ duration: 18, repeat: Infinity, ease: 'linear' }} style={{ display: 'flex', width: 'max-content', willChange: 'transform' }}>
        {[0, 1].map((copy) => (
          <div key={copy} aria-hidden={copy === 1} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-12)', paddingRight: 'var(--space-12)', flexShrink: 0 }}>
            {MARQUEE.map((item) => <span key={item} style={itemStyle}>{item}</span>)}
          </div>
        ))}
      </motion.div>
    </div>
  );
}

/* ─── Step Screen Content ──────────────────────────── */
function StepScreen({ step, title, children }: { step: number; title: string; children: React.ReactNode }) {
  return (
    <div style={{ padding: 24, fontFamily: 'var(--font-sans)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
        <div style={{ width: 36, height: 36, borderRadius: '50%', backgroundColor: 'var(--color-yellow)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 16, color: 'var(--color-black)' }}>{step}</div>
        <div>
          <div style={{ fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#999' }}>Step {step}</div>
          <div style={{ fontSize: 18, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '-0.01em' }}>{title}</div>
        </div>
      </div>
      {children}
    </div>
  );
}

const STEPS = [
  {
    label: 'Choose',
    title: 'Pick Your Ride',
    icon: Icons.car,
    content: (
      <div style={{ background: 'var(--color-light-gray)', borderRadius: 14, padding: 18, border: '2px solid var(--color-charcoal)' }}>
        <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
          {['Swift'].map((name) => (
            <div key={name} style={{ flex: 1, padding: 10, borderRadius: 8, border: '2px solid var(--color-yellow)', backgroundColor: '#fffef0', textAlign: 'center' }}>
              <div style={{ marginBottom: 6 }}><Icons.car style={{ width: 28, height: 28, stroke: 'var(--color-yellow)' }} /></div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase' }}>{name}</div>
              <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--color-yellow)', marginTop: 4 }}>Bds$120</div>
            </div>
          ))}
        </div>
        <div style={{ padding: '10px 14px', backgroundColor: 'var(--color-yellow)', borderRadius: 8, textAlign: 'center', fontWeight: 800, fontSize: 13, color: 'var(--color-black)' }}>
          <Icons.bolt style={{ width: 14, height: 14, stroke: 'var(--color-black)', strokeWidth: 2.5, display: 'inline', verticalAlign: 'middle', marginRight: 4 }} /> Select Suzuki Swift
        </div>
      </div>
    ),
  },
  {
    label: 'Dates',
    title: 'Set Your Dates',
    icon: Icons.calendar,
    content: (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {[
          { label: 'Pick-up', value: 'Aug 26, 2026 — 9:00 AM', icon: Icons.bolt },
          { label: 'Return', value: 'Aug 28, 2026 — 9:00 AM', icon: Icons.bolt },
        ].map((f) => (
          <div key={f.label} style={{ padding: '12px 14px', border: '2px solid #e5e5e5', borderRadius: 10, backgroundColor: '#fafafa' }}>
            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: '#999', marginBottom: 4, letterSpacing: '0.05em' }}>{f.label}</div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{f.value}</div>
          </div>
        ))}
        <div style={{ padding: 12, backgroundColor: 'var(--color-yellow)', borderRadius: 10, textAlign: 'center', fontWeight: 800, fontSize: 14, color: 'var(--color-black)' }}>
          48 hours ÷ 24 = 2 Days × Bds$120 = <strong>Bds$240</strong>
        </div>
      </div>
    ),
  },
  {
    label: 'Scan',
    title: 'Snap Licence',
    icon: Icons.camera,
    content: (
      <div>
        <div style={{ padding: 32, border: '3px dashed #d4d4d4', borderRadius: 14, textAlign: 'center', marginBottom: 12 }}>
          <Icons.camera style={{ width: 44, height: 44, stroke: '#bbb', margin: '0 auto 10px' }} />
          <div style={{ fontSize: 14, fontWeight: 700, color: '#666' }}>Tap to upload or take photo</div>
          <div style={{ fontSize: 11, color: '#999', marginTop: 4 }}>JPEG, PNG, or HEIC</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', backgroundColor: '#f0fdf4', borderRadius: 10, border: '1px solid #bbf7d0' }}>
          <Icons.bolt style={{ width: 16, height: 16, stroke: '#16a34a' }} />
          <span style={{ fontSize: 12, color: '#16a34a', fontWeight: 700 }}>Licence details read for checking</span>
        </div>
      </div>
    ),
  },
  {
    label: 'Details',
    title: 'Your Details',
    icon: Icons.phone,
    content: (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {['Full Name *', 'Email Address *', 'Phone Number *'].map((label) => (
          <div key={label} style={{ padding: '12px 14px', border: '2px solid #e5e5e5', borderRadius: 10, backgroundColor: '#fafafa' }}>
            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: '#999', marginBottom: 6, letterSpacing: '0.05em' }}>{label}</div>
            <div style={{ height: 2, width: '70%', backgroundColor: '#e0e0e0', borderRadius: 2 }} />
          </div>
        ))}
        <div style={{ padding: 12, backgroundColor: 'var(--color-yellow)', borderRadius: 10, textAlign: 'center', fontWeight: 800, fontSize: 14, color: 'var(--color-black)' }}>
          <Icons.bolt style={{ width: 14, height: 14, stroke: 'var(--color-black)', strokeWidth: 2.5, display: 'inline', verticalAlign: 'middle', marginRight: 4 }} /> Auto-filled From Profile
        </div>
      </div>
    ),
  },
  {
    label: 'Confirm',
    title: 'Book & Go',
    icon: Icons.check,
    content: (
      <div style={{ backgroundColor: 'var(--color-light-gray)', borderRadius: 14, padding: 18, border: '2px solid var(--color-charcoal)' }}>
        <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 12, textTransform: 'uppercase', letterSpacing: '0.03em' }}>Booking Summary</div>
        {[
          ['Vehicle', 'Suzuki Swift'],
          ['Dates', 'Aug 26 → Aug 28'],
          ['Customer', 'John Smith'],
        ].map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid #e5e5e5', fontSize: 12 }}>
            <span style={{ color: '#999', fontWeight: 600 }}>{k}</span>
            <span style={{ fontWeight: 700 }}>{v}</span>
          </div>
        ))}
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', fontSize: 12 }}>
          <span style={{ color: '#999', fontWeight: 600 }}>License</span>
          <span style={{ fontWeight: 700, color: '#16a34a', display: 'flex', alignItems: 'center', gap: 4 }}><Icons.check style={{ width: 14, height: 14, stroke: '#16a34a', strokeWidth: 3 }} /> Scanned</span>
        </div>
        <div style={{ marginTop: 14, padding: 12, backgroundColor: 'var(--color-yellow)', borderRadius: 10, textAlign: 'center', fontWeight: 800, fontSize: 14, color: 'var(--color-black)' }}>
          <Icons.bolt style={{ width: 14, height: 14, stroke: 'var(--color-black)', strokeWidth: 2.5, display: 'inline', verticalAlign: 'middle', marginRight: 4 }} /> Confirm Booking
        </div>
      </div>
    ),
  },
];

/* ─── How It Works — Tabbed Walkthrough ──────────── */
function HowItWorksTabs() {
  const [active, setActive] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setActive((p) => (p + 1) % STEPS.length), 4000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="landing-how-it-works-grid" style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 'var(--space-10)', alignItems: 'center' }}>
      {/* Tabs */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const isActive = i === active;
          return (
            <button key={i} onClick={() => setActive(i)} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)', padding: 'var(--space-4) var(--space-5)', backgroundColor: isActive ? 'var(--color-yellow)' : 'transparent', color: isActive ? 'var(--color-black)' : 'var(--color-dark-gray)', border: isActive ? '2px solid var(--color-yellow)' : '2px solid transparent', cursor: 'pointer', fontFamily: 'var(--font-sans)', textAlign: 'left' }}>
              <div style={{ width: 44, height: 44, borderRadius: '50%', backgroundColor: isActive ? 'var(--color-black)' : 'var(--color-charcoal)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <Icon style={{ width: 20, height: 20, stroke: isActive ? 'var(--color-yellow)' : 'var(--color-medium-gray)' }} />
              </div>
              <div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.1em', opacity: 0.6, marginBottom: 2 }}>Step {i + 1}</div>
                <div style={{ fontWeight: 800, fontSize: 16, textTransform: 'uppercase' }}>{s.label}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Device frame */}
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <div style={{ width: '100%', maxWidth: 420, backgroundColor: 'var(--color-charcoal)', borderRadius: 28, padding: '14px 14px 0', boxShadow: '0 30px 80px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.05)' }}>
          {/* Notch */}
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
            <div style={{ width: 90, height: 6, backgroundColor: '#444', borderRadius: 3 }} />
          </div>
          {/* Screen */}
          <AnimatePresence mode="wait">
            <div key={active} style={{ backgroundColor: '#fff', borderRadius: 20, overflow: 'hidden', minHeight: 340 }}>
              <StepScreen step={active + 1} title={STEPS[active].title}>
                {STEPS[active].content}
              </StepScreen>
            </div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

/* ─── Main Landing Page ────────────────────────────── */
export function LandingPage({ onBookNow, user, onRenderGoogleButton }: LandingPageProps) {
  const navigate = useNavigate();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  useEffect(() => { api.getVehicles().then(setVehicles).catch(() => {}); }, []);
  const [heroPickup, setHeroPickup] = useState('');
  const [heroReturn, setHeroReturn] = useState('');
  const [availChecking, setAvailChecking] = useState(false);
  const [availMessage, setAvailMessage] = useState('');
  const [availResults, setAvailResults] = useState<{ vehicle: Vehicle; available: boolean | null }[] | null>(null);
  const [pastHero, setPastHero] = useState(false);
  const [widgetInView, setWidgetInView] = useState(true);
  useEffect(() => {
    const onScroll = () => setPastHero(window.scrollY > window.innerHeight * 0.85);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    const widget = document.querySelector('.hero-booking-search');
    let io: IntersectionObserver | undefined;
    if (widget && typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver((entries) => setWidgetInView(entries.some((e) => e.isIntersecting)));
      io.observe(widget);
    }
    return () => { window.removeEventListener('scroll', onScroll); io?.disconnect(); };
  }, []);

  // Homepage availability: check our own Swift first; if it is booked
  // for the chosen dates, suggest the other vehicles that are free.
  const checkHeroAvailability = async () => {
    setAvailResults(null);
    if (!heroPickup || !heroReturn) {
      setAvailMessage('Choose a pickup and return date first.');
      return;
    }
    if (heroReturn <= heroPickup) {
      setAvailMessage('Return date must be after pickup date.');
      return;
    }
    setAvailChecking(true);
    setAvailMessage('');
    try {
      const fleet = vehicles.length > 0 ? vehicles : await api.getVehicles();
      if (vehicles.length === 0) setVehicles(fleet);
      const ordered = [...fleet].sort((a, b) => (a.id === 'v1' ? -1 : b.id === 'v1' ? 1 : 0));
      const results = await Promise.all(
        ordered.map(async (vehicle) => {
          try {
            const result = await api.checkAvailability(heroPickup, heroReturn, vehicle.id);
            return { vehicle, available: result.available };
          } catch {
            // A failed check is not a booking — never report it as booked.
            return { vehicle, available: null };
          }
        }),
      );
      setAvailResults(results);
    } catch {
      setAvailMessage('Could not check availability just now — try again, or continue to booking and we will confirm there.');
    } finally {
      setAvailChecking(false);
    }
  };

  const bookVehicle = (vehicleId: string) => {
    const q = new URLSearchParams();
    if (heroPickup) q.set('pickup', heroPickup);
    if (heroReturn) q.set('return', heroReturn);
    q.set('vehicle', vehicleId);
    navigate(`/book?${q.toString()}`);
  };

  // Render Google button in modal when it opens
  useEffect(() => {
    if (showProfileModal && !user) {
      const timer = setTimeout(() => onRenderGoogleButton('landing-google-signin'), 300);
      return () => clearTimeout(timer);
    }
  }, [showProfileModal, user, onRenderGoogleButton]);

  const handleBookNowClick = (event?: MouseEvent<HTMLAnchorElement>) => {
    event?.preventDefault();
    // Guest booking is the primary path — sign-in is optional and
    // offered after booking, never a gate before it.
    onBookNow();
  };

  // Close modal on Escape
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowProfileModal(false);
    };
    if (showProfileModal) {
      document.addEventListener('keydown', handleEsc);
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.removeEventListener('keydown', handleEsc);
      document.body.style.overflow = '';
    };
  }, [showProfileModal]);

  return (
    <div className="landing-page" style={{ backgroundColor: 'var(--color-black)', width: '100%', minHeight: '100vh', paddingTop: 64 }}>
      {/* ═══ STICKY NAV HEADER ═══════════════════════════ */}
      <motion.nav initial={{ y: -80 }} animate={{ y: 0 }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }} style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 100, backgroundColor: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', borderBottom: '1px solid rgba(255,204,0,0.15)' }}>
        <div style={{ maxWidth: 'var(--max-width-container)', margin: '0 auto', padding: '0 var(--space-6)', height: 64, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <a href="/" aria-label="Don's Rental — home" style={{ display: 'flex', alignItems: 'center', textDecoration: 'none' }}>
            <Icons.bolt aria-hidden="true" style={{ width: 36, height: 36, stroke: 'var(--color-yellow)', fill: 'var(--color-yellow)' }} />
          </a>
          {/* Desktop nav */}
          <div className="nav-desktop" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-8)' }}>
            <a href="#how-it-works" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)', color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', letterSpacing: '0.1em', textDecoration: 'none', transition: 'color 0.2s' }}>How It Works</a>
            <a href="#fleet" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)', color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', letterSpacing: '0.1em', textDecoration: 'none', transition: 'color 0.2s' }}>Fleet</a>
            <Link to="/list-your-car" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)', color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', letterSpacing: '0.1em', textDecoration: 'none', transition: 'color 0.2s' }}>List Your Car</Link>
            <motion.a href="/book" whileHover={{ scale: 1.05, boxShadow: '0 0 20px rgba(255,204,0,0.4)' }} whileTap={{ scale: 0.95 }} onClick={handleBookNowClick} style={{ backgroundColor: 'var(--color-yellow)', color: 'var(--color-black)', border: 'none', padding: 'var(--space-2) var(--space-5)', fontSize: 'var(--font-size-xs)', fontWeight: 700, fontFamily: 'var(--font-sans)', textTransform: 'uppercase', letterSpacing: '0.08em', cursor: 'pointer', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              Book Now
            </motion.a>
          </div>
          {/* Mobile hamburger */}
          <button className="nav-mobile-toggle" onClick={() => setMobileMenuOpen(!mobileMenuOpen)} style={{ display: 'none', background: 'none', border: 'none', cursor: 'pointer', padding: 'var(--space-2)' }}>
            <div style={{ width: 24, height: 2, backgroundColor: 'var(--color-white)', marginBottom: 5, transition: 'all 0.3s', transform: mobileMenuOpen ? 'rotate(45deg) translate(5px, 5px)' : 'none' }} />
            <div style={{ width: 24, height: 2, backgroundColor: 'var(--color-white)', marginBottom: 5, opacity: mobileMenuOpen ? 0 : 1, transition: 'all 0.3s' }} />
            <div style={{ width: 24, height: 2, backgroundColor: 'var(--color-white)', transition: 'all 0.3s', transform: mobileMenuOpen ? 'rotate(-45deg) translate(5px, -5px)' : 'none' }} />
          </button>
        </div>
        {/* Mobile menu */}
        {mobileMenuOpen && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="nav-mobile-menu" style={{ borderTop: '1px solid rgba(255,204,0,0.15)', padding: 'var(--space-4) var(--space-6)', display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)} style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'rgba(255,255,255,0.8)', textTransform: 'uppercase', letterSpacing: '0.1em', textDecoration: 'none', padding: 'var(--space-2) 0' }}>How It Works</a>
            <a href="#fleet" onClick={() => setMobileMenuOpen(false)} style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'rgba(255,255,255,0.8)', textTransform: 'uppercase', letterSpacing: '0.1em', textDecoration: 'none', padding: 'var(--space-2) 0' }}>Fleet</a>
            <Link to="/list-your-car" onClick={() => setMobileMenuOpen(false)} style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'rgba(255,255,255,0.8)', textTransform: 'uppercase', letterSpacing: '0.1em', textDecoration: 'none', padding: 'var(--space-2) 0' }}>List Your Car</Link>
            <motion.a href="/book" whileTap={{ scale: 0.95 }} onClick={(event) => { setMobileMenuOpen(false); handleBookNowClick(event); }} style={{ backgroundColor: 'var(--color-yellow)', color: 'var(--color-black)', border: 'none', padding: 'var(--space-3) var(--space-6)', fontSize: 'var(--font-size-sm)', fontWeight: 700, fontFamily: 'var(--font-sans)', textTransform: 'uppercase', letterSpacing: '0.08em', cursor: 'pointer', textAlign: 'center', textDecoration: 'none' }}>
              Book Now
            </motion.a>
          </motion.div>
        )}
      </motion.nav>

      <Marquee />

      {/* ═══ HERO — STATIC GRAPHIC ═════════════════════ */}
      <header className="landing-hero" style={{
        backgroundColor: 'var(--color-black)',
        color: 'var(--color-white)',
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}>
        {/* One ambient background gradient */}
        <div style={{ position: 'absolute', inset: 0, backgroundImage: 'linear-gradient(rgba(255,204,0,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,204,0,0.03) 1px, transparent 1px)', backgroundSize: '60px 60px', pointerEvents: 'none' }} />

        {/* Center content */}
        <div className="landing-hero-content" style={{ position: 'relative', zIndex: 2, textAlign: 'center', padding: '0 var(--space-6)', maxWidth: 900 }}>
          {/* Logo */}
          <img src="/dons-rental-logo.png" alt="Don's Rental" style={{ maxWidth: 'clamp(280px, 50vw, 480px)', height: 'auto', display: 'block', margin: '0 auto' }} />

          {/* Underline */}
          <div style={{ height: 4, backgroundColor: 'var(--color-yellow)', margin: 'var(--space-6) auto', maxWidth: 200, transformOrigin: 'center' }} />

          <p style={{ fontSize: 'clamp(0.85rem, 1.5vw, 1.1rem)', color: 'rgba(255,255,255,0.8)', marginBottom: 'var(--space-10)', fontFamily: 'var(--font-mono)' }}>
            Online Booking · Pay At Pick-Up · Free Cancellation To 24 Hours · Age 21+
          </p>

          {/* CTA buttons */}
          <div style={{ display: 'flex', gap: 'var(--space-4)', justifyContent: 'center', flexWrap: 'wrap' }}>
            <a href="/book" onClick={handleBookNowClick} style={{ backgroundColor: 'var(--color-yellow)', color: 'var(--color-black)', border: 'none', padding: 'var(--space-5) var(--space-12)', fontSize: 'var(--font-size-lg)', fontWeight: 800, fontFamily: 'var(--font-sans)', textTransform: 'uppercase', letterSpacing: '0.08em', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 'var(--space-3)', textDecoration: 'none' }}>
              <Icons.bolt style={{ width: 20, height: 20 }} /> Book Now
            </a>
            <a href="#how-it-works" style={{ color: 'var(--color-white)', border: '2px solid rgba(255,255,255,0.3)', padding: 'var(--space-5) var(--space-10)', fontSize: 'var(--font-size-lg)', fontWeight: 700, fontFamily: 'var(--font-sans)', textTransform: 'uppercase', letterSpacing: '0.06em', cursor: 'pointer', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)' }}>
              How It Works ↓
            </a>
          </div>
          <div className="hero-booking-search">
            <img src="/vehicle.webp" alt="Suzuki Swift rental car" />
            <div>
              <strong>Suzuki Swift — Bds$120/day</strong>
              <span>Airport pickup · Pay at pick-up · Guest booking</span>
              <form onSubmit={(e) => { e.preventDefault(); void checkHeroAvailability(); }}>
                <label>Pickup date<input type="date" name="pickup" value={heroPickup} onChange={(e) => setHeroPickup(e.target.value)} /></label>
                <label>Return date<input type="date" name="return" value={heroReturn} onChange={(e) => setHeroReturn(e.target.value)} /></label>
                <button type="submit" disabled={availChecking}>{availChecking ? 'Checking…' : 'Check availability'}</button>
              </form>
              {availMessage && <p className="hero-avail-message" role="status">{availMessage}</p>}
              {availResults && (() => {
                const own = availResults.find((r) => r.vehicle.id === 'v1');
                const others = availResults.filter((r) => r.vehicle.id !== 'v1' && r.available === true);
                if (!own || own.available === null) {
                  return (
                    <div className="hero-avail-result" role="status">
                      <strong>Could not check availability just now.</strong>
                      <span>Continue to booking and we will confirm your dates there.</span>
                      <button type="button" onClick={() => bookVehicle('v1')}>Continue to booking</button>
                    </div>
                  );
                }
                if (own?.available) {
                  return (
                    <div className="hero-avail-result hero-avail-yes" role="status">
                      <strong>Good news — the Suzuki Swift is available for those dates.</strong>
                      <button type="button" onClick={() => bookVehicle('v1')}>Book the Swift</button>
                    </div>
                  );
                }
                return (
                  <div className="hero-avail-result hero-avail-no" role="status">
                    <strong>The Suzuki Swift is booked for those dates.</strong>
                    {others.length > 0 ? (
                      <>
                        <span>These cars on the site are available instead:</span>
                        <ul>
                          {others.map(({ vehicle }) => (
                            <li key={vehicle.id}>
                              <span>{vehicle.name} — Bds${vehicle.rate}/day</span>
                              <button type="button" onClick={() => bookVehicle(vehicle.id)}>Book this car</button>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <span>No other cars are available for those dates either — try different dates.</span>
                    )}
                  </div>
                );
              })()}
              {!user && <a href="#signin" onClick={(e) => { e.preventDefault(); setShowProfileModal(true); }}>Optional sign-in to save details</a>}
            </div>
          </div>
        </div>
      </header>

      {/* ═══ STATS ══════════════════════════════════════ */}
      <section className="landing-stats" style={{ backgroundColor: 'var(--color-white)', maxWidth: 'var(--max-width-container)', margin: '0 auto', border: '2px solid var(--color-yellow)', padding: 'var(--space-6)' }}>
        <div className="landing-stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 'var(--space-4)' }}>
          {[
            { icon: Icons.clock, val: 24, pre: '', suf: '/7', label: 'Online' },
            { icon: Icons.globe, val: 100, pre: '', suf: '%', label: 'Digital' },
            { icon: Icons.bolt, val: 120, pre: 'Bds$', suf: '', label: 'Per day' },
            { icon: Icons.car, val: 5, pre: '', suf: '', label: 'Seats' },
          ].map((s) => (
            <div key={s.label} className="landing-stat-item" style={{ padding: 'var(--space-7) var(--space-5)', textAlign: 'center', cursor: 'default' }}>
              <s.icon style={{ width: 22, height: 22, stroke: 'var(--color-yellow)', margin: '0 auto var(--space-3)' }} />
              <div style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 800, color: 'var(--color-yellow)', fontFamily: 'var(--font-mono)' }}>
                <AnimCounter target={s.val} prefix={s.pre} suffix={s.suf} />
              </div>
              <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-dark-gray)', textTransform: 'uppercase', letterSpacing: '0.08em', marginTop: 'var(--space-2)' }}>{s.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* ═══ HOW IT WORKS — Interactive Walkthrough ═════ */}
      <section id="how-it-works" className="landing-section padding-24-6">
        <div className="landing-section-inner">
          <motion.div initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.6 }} style={{ marginBottom: 'var(--space-12)', textAlign: 'center' }}>
            <motion.div initial={{ width: 0 }} whileInView={{ width: 60 }} viewport={{ once: true }} transition={{ duration: 0.6, delay: 0.2 }} style={{ height: 4, backgroundColor: 'var(--color-yellow)', margin: '0 auto var(--space-4)' }} />
            <p style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'var(--color-yellow)', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 'var(--space-3)' }}>How It Works</p>
            <h2 style={{ fontSize: 'clamp(2rem, 4vw, 3rem)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '-0.02em' }}>Booked In Minutes.</h2>
          </motion.div>

          {/* Tabbed walkthrough */}
          <HowItWorksTabs />

          {/* Connecting line */}
          <motion.div initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 0.6, delay: 0.15 }} style={{ height: 3, background: 'var(--color-yellow)', marginTop: 'var(--space-10)', transformOrigin: 'left' }} />
          <motion.p initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ delay: 0.3 }} style={{ textAlign: 'center', marginTop: 'var(--space-6)', fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'var(--color-dark-gray)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>
            → That's it. No phone calls. No waiting.
          </motion.p>
        </div>
      </section>

      {/* ═══ VEHICLES ═══════════════════════════════════ */}
      {vehicles.length > 0 && (
        <section id="fleet" className="landing-section landing-vehicles padding-24-6" style={{ backgroundColor: 'var(--color-black)', color: 'var(--color-white)', position: 'relative', overflow: 'hidden' }}>
          <div style={{ position: 'absolute', inset: 0, backgroundImage: 'linear-gradient(rgba(255,204,0,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,204,0,0.03) 1px, transparent 1px)', backgroundSize: '50px 50px' }} />
          <div style={{ maxWidth: 'var(--max-width-container)', margin: '0 auto', position: 'relative', zIndex: 1 }}>
            <div style={{ marginBottom: 'var(--space-12)' }}>
              <div style={{ width: 60, height: 4, backgroundColor: 'var(--color-yellow)', marginBottom: 'var(--space-4)' }} />
              <p style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'var(--color-yellow)', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 'var(--space-3)' }}>Our Fleet</p>
              <h2 style={{ fontSize: 'clamp(2rem, 4vw, 3rem)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '-0.02em' }}>What You'll Drive</h2>
            </div>
            <div className="landing-vehicle-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 'var(--space-8)' }}>
              {vehicles.map((v) => (
                <div key={v.id} style={{ backgroundColor: 'var(--color-charcoal)', border: '2px solid var(--color-dark-gray)', overflow: 'hidden', position: 'relative' }}>
                  <div className="landing-vehicle-img" style={{ height: 280, background: 'linear-gradient(135deg, var(--color-charcoal), var(--color-black))', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', overflow: 'hidden', borderBottom: '4px solid var(--color-yellow)' }}>
                    <img src={v.imageUrl && !v.imageUrl.endsWith('/vehicle.png') ? v.imageUrl : '/vehicle.webp'} alt={v.name} width={400} height={280} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'drop-shadow(0 10px 20px rgba(0,0,0,0.4))' }} />
                  </div>
                  <div style={{ padding: 'var(--space-6)' }}>
                    <h3 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 700, textTransform: 'uppercase', marginBottom: 'var(--space-3)' }}>{v.name}</h3>
                    <p style={{ fontSize: 'var(--font-size-sm)', color: 'rgba(255,255,255,0.65)', lineHeight: 1.7, marginBottom: 'var(--space-5)' }}>{v.description}</p>
                    {(Array.isArray(v.features) ? v.features : v.features ? [String(v.features)] : []).length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', marginBottom: 'var(--space-5)' }}>
                        {(Array.isArray(v.features) ? v.features : [String(v.features)]).slice(0, 3).map((f) => (
                          <span key={f} style={{ fontFamily: 'var(--font-mono)', fontSize: '10px', color: 'var(--color-yellow)', padding: '2px 8px', border: '1px solid rgba(255,204,0,0.3)' }}>{f}</span>
                        ))}
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--color-dark-gray)', paddingTop: 'var(--space-4)' }}>
                      <div>
                        <span style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 800, color: 'var(--color-yellow)', fontFamily: 'var(--font-mono)' }}>Bds${v.rate}</span>
                        <span style={{ fontSize: 'var(--font-size-sm)', color: 'rgba(255,255,255,0.65)', marginLeft: 'var(--space-2)' }}>/ day</span>
                      </div>
                      <a href="/book" onClick={handleBookNowClick} style={{ backgroundColor: 'var(--color-yellow)', color: 'var(--color-black)', border: 'none', padding: 'var(--space-3) var(--space-6)', fontSize: 'var(--font-size-sm)', fontWeight: 700, fontFamily: 'var(--font-sans)', textTransform: 'uppercase', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>
                        Book Now <Icons.arrowRight style={{ width: 14, height: 14 }} />
                      </a>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ═══ HOW IT'S FAST ═════════════════════════════════ */}
      <section className="landing-section padding-24-6">
        <div className="landing-section-inner">
          <div className="landing-how-fast-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-16)', alignItems: 'center' }}>
          <div className="landing-reveal">
            <div style={{ width: 60, backgroundColor: 'var(--color-yellow)', height: 4, marginBottom: 'var(--space-4)' }} />
            <p style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'var(--color-yellow)', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 'var(--space-3)' }}>Built For Speed</p>
            <h2 style={{ fontSize: 'clamp(1.8rem, 3.5vw, 2.5rem)', fontWeight: 800, textTransform: 'uppercase', marginBottom: 'var(--space-6)', lineHeight: 1.15 }}>
              Snap Your Licence.<br /><span style={{ color: 'var(--color-yellow)' }}>We'll Do The Rest.</span>
            </h2>
            <p style={{ fontSize: 'var(--font-size-lg)', color: 'rgba(255,255,255,0.65)', lineHeight: 1.7, marginBottom: 'var(--space-8)' }}>
              Take a photo of your Barbados driver's licence and we'll handle the details. No typing, no hassle — just snap and go.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              {[
                { icon: Icons.bolt, text: 'Licence details read for checking' },
                { icon: Icons.check, text: 'Auto-filled personal info' },
                { icon: Icons.shield, text: 'Secure photo storage' },
                { icon: Icons.phone, text: 'Works with any device camera' },
              ].map((item) => (
                <div key={item.text} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)', padding: 'var(--space-3) var(--space-4)', borderLeft: '3px solid var(--color-yellow)' }}>
                  <item.icon style={{ width: 20, height: 20, stroke: 'var(--color-yellow)', flexShrink: 0 }} />
                  <span style={{ fontSize: 'var(--font-size-base)', fontWeight: 500, color: 'var(--color-white)' }}>{item.text}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="landing-reveal" style={{ animationDelay: '0.15s' }}>
            <div style={{ backgroundColor: 'var(--color-charcoal)', border: '4px solid var(--color-yellow)', padding: 'var(--space-12)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 380, position: 'relative', overflow: 'hidden' }}>
              <div style={{ position: 'absolute', top: 0, left: 0, width: 30, height: 30, borderTop: '4px solid var(--color-yellow)', borderLeft: '4px solid var(--color-yellow)' }} />
              <div style={{ position: 'absolute', bottom: 0, right: 0, width: 30, height: 30, borderBottom: '4px solid var(--color-yellow)', borderRight: '4px solid var(--color-yellow)' }} />
              {/* Sample Barbados licence (Devon-supplied) inside the
                  upload frame, mirroring the booking flow's upload step. */}
              <div style={{ padding: 'var(--space-8)', border: '3px dashed var(--color-yellow)', borderRadius: 14, textAlign: 'center', width: '100%', maxWidth: 340 }}>
                <img src={`${import.meta.env.BASE_URL}barbados-licence-sample.svg`} alt="Sample Barbados driving licence" width={394} height={507} loading="lazy" style={{ width: 170, height: 'auto', display: 'block', margin: '0 auto var(--space-5)', borderRadius: 10, transform: 'rotate(-2deg)', boxShadow: '0 16px 36px rgba(0,0,0,0.5)' }} />
                <Icons.camera style={{ width: 36, height: 36, stroke: 'var(--color-yellow)', margin: '0 auto var(--space-3)' }} />
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--color-white)', textTransform: 'uppercase' }}>Tap to upload or take photo</div>
                <div style={{ fontSize: 'var(--font-size-sm)', color: 'rgba(255,255,255,0.65)', marginTop: 'var(--space-2)' }}>Your Barbados driver's licence</div>
              </div>
              <div style={{ marginTop: 'var(--space-6)', display: 'flex', gap: 'var(--space-4)' }}>
                {['JPEG', 'PNG', 'HEIC'].map((fmt) => (
                  <span key={fmt} style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)', color: 'rgba(255,255,255,0.75)', padding: '3px 10px', border: '1px solid rgba(255,255,255,0.4)' }}>{fmt}</span>
                ))}
              </div>
            </div>
          </div>
          </div>
        </div>
      </section>

      {/* ═══ TESTIMONIAL ════════════════════════════════ */}
      <section className="landing-section-compact padding-20-6 text-center">
        <div className="landing-reveal">
          <div style={{ display: 'flex', justifyContent: 'center', gap: 4, marginBottom: 'var(--space-6)' }}>
            {[1, 2, 3, 4, 5].map((_s) => (
              <Icons.star key={_s} style={{ width: 24, height: 24, color: 'var(--color-yellow)' }} />
            ))}
          </div>
          <p style={{ fontSize: 'var(--font-size-xl)', fontStyle: 'italic', lineHeight: 1.7, marginBottom: 'var(--space-6)', opacity: 0.9 }}>
            "Booked online, snapped my licence, picked dates, done. No phone calls, no waiting on hold. This is how it should be."
          </p>
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'var(--color-yellow)', textTransform: 'uppercase' }}>— Happy Customer, Barbados</p>
        </div>
      </section>

      {/* ═══ CTA ══════════════════════════════════ */}
      <section className="landing-cta-section padding-24-6 text-center" style={{ backgroundColor: 'var(--color-yellow)', position: 'relative', overflow: 'hidden' }}>
        <div aria-hidden="true" style={{ position: 'absolute', top: -220, right: -220, width: 520, height: 520, border: '4px solid rgba(0,0,0,0.06)', borderRadius: '50%', pointerEvents: 'none' }} />
        <div aria-hidden="true" style={{ position: 'absolute', bottom: -170, left: -170, width: 420, height: 420, border: '3px solid rgba(0,0,0,0.04)', borderRadius: '50%', pointerEvents: 'none' }} />
        <div aria-hidden="true" style={{ position: 'absolute', top: 40, left: 60, opacity: 0.08, pointerEvents: 'none' }}>
          <Icons.bolt style={{ width: 100, height: 100, stroke: 'var(--color-black)', strokeWidth: 1.5 }} />
        </div>
        <div aria-hidden="true" style={{ position: 'absolute', bottom: 40, right: 80, opacity: 0.07, pointerEvents: 'none' }}>
          <Icons.bolt style={{ width: 70, height: 70, stroke: 'var(--color-black)', strokeWidth: 1.5 }} />
        </div>
        <div style={{ maxWidth: 650, margin: '0 auto', position: 'relative', zIndex: 1 }}>
          <div className="landing-reveal" style={{ marginBottom: 'var(--space-4)' }}>
            <Icons.bolt style={{ width: 48, height: 48, stroke: 'var(--color-black)', strokeWidth: 2.5, margin: '0 auto' }} />
          </div>
          <h2 style={{ fontSize: 'clamp(2rem, 5vw, 3.5rem)', fontWeight: 800, textTransform: 'uppercase', color: 'var(--color-black)', marginBottom: 'var(--space-4)', letterSpacing: '-0.02em' }}>
            Ready to Drive?
          </h2>
          <p style={{ fontSize: 'var(--font-size-lg)', color: 'var(--color-charcoal)', marginBottom: 'var(--space-10)', lineHeight: 1.6 }}>
            No phone calls. No waiting. No middlemen.<br />Book your Barbados car rental <strong>online as a guest</strong>.
          </p>
          <a href="/book" onClick={handleBookNowClick} style={{ backgroundColor: 'var(--color-black)', color: 'var(--color-yellow)', border: 'none', padding: 'var(--space-6) var(--space-14)', fontSize: 'var(--font-size-xl)', fontWeight: 800, fontFamily: 'var(--font-sans)', textTransform: 'uppercase', letterSpacing: '0.06em', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 'var(--space-3)', textDecoration: 'none' }}>
            <Icons.bolt style={{ width: 22, height: 22 }} /> Book Now
          </a>
        </div>
      </section>

      {/* ═══ FOOTER ═════════════════════════════════════ */}
      <footer className="landing-footer">
        <div style={{ maxWidth: 'var(--max-width-container)', margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-6)' }}>
          <img src="/dons-rental-logo.png" alt="Don's Rental" aria-hidden="true" style={{ height: 96, width: 'auto' }} />
          <div style={{ display: 'flex', gap: 'var(--space-6)', fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)', color: 'rgba(255,255,255,0.65)' }}>
            <a href="/privacy" style={{ color: 'rgba(255,255,255,0.65)', textDecoration: 'none' }}>Privacy</a>
            <a href="/terms" style={{ color: 'rgba(255,255,255,0.65)', textDecoration: 'none' }}>Terms</a>
            <a href="mailto:bookings@onlineverywhere.com" style={{ color: 'rgba(255,255,255,0.65)', textDecoration: 'none' }}>Contact</a>
          </div>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 'var(--space-6)', width: '100%', textAlign: 'center' }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-xs)', color: 'rgba(255,255,255,0.5)' }}>© {new Date().getFullYear()} Don's Rental. All rights reserved.</div>
          </div>
        </div>
      </footer>

      {/* Profile Creation Modal */}
      <AnimatePresence>
        {showProfileModal && (
          <motion.div
            className="profile-modal-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowProfileModal(false)}
          >
            <motion.div
              className="profile-modal"
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
            >
              <button className="profile-modal-close" onClick={() => setShowProfileModal(false)} aria-label="Close">✕</button>
              <div className="profile-modal-icon">
                <Icons.bolt aria-hidden="true" style={{ width: 32, height: 32, stroke: 'var(--color-yellow)', strokeWidth: 2.5 }} />
              </div>
              <h2 className="profile-modal-title">Optional: save time next booking</h2>
              <p className="profile-modal-subtitle">Sign-in is optional. Guest booking is available now; an account only auto-fills details next time.</p>
              <ul className="profile-modal-benefits">
                <li><Icons.check style={{ width: 16, height: 16, stroke: 'var(--color-yellow)', strokeWidth: 3 }} /> Your details auto-fill next time</li>
                <li><Icons.check style={{ width: 16, height: 16, stroke: 'var(--color-yellow)', strokeWidth: 3 }} /> View all your bookings in one place</li>
                <li><Icons.check style={{ width: 16, height: 16, stroke: 'var(--color-yellow)', strokeWidth: 3 }} /> Licence details saved securely</li>
              </ul>
              <div className="profile-modal-actions">
                <div id="landing-google-signin" style={{ width: '100%' }}></div>
                <button className="profile-modal-skip" onClick={() => { setShowProfileModal(false); onBookNow(); }}>
                  Continue as guest →
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {pastHero && !widgetInView && (
        <div className="home-sticky-bar" role="region" aria-label="Book the Suzuki Swift">
          <div className="lyc-sticky-info">
            <span>Suzuki Swift</span>
            <strong>Bds$120/day · pay at pick-up</strong>
          </div>
          <button type="button" className="lyc-sticky-cta" onClick={() => bookVehicle('v1')}>Check availability</button>
        </div>
      )}
    </div>
  );
}