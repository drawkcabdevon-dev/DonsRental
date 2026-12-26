import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { Alert, Button, Card, Spinner } from '../components/index';
import { Car, DollarSign, Calendar, Wallet, User, Mail, Phone, MapPin, CreditCard, FileText } from 'lucide-react';

interface OwnerCar { inquiryId: string; vehicleId: string; name: string; registration: string; dailyRate: string; verified: boolean; showOnSite: boolean; available: boolean; onSite: boolean; photos: string[] }
interface OwnerBooking {
  bookingId: string; vehicleId?: string; vehicleName?: string; customerName: string;
  customerEmail?: string; customerPhone?: string; customerAddress?: string;
  pickupDate: string; pickupTime?: string; returnDate: string; returnTime?: string;
  pickupLocation?: string; dropoffLocation?: string;
  licenseNumber?: string; licenseExpiry?: string; licenseIssuer?: string; licenseClass?: string;
  licensePhotoUrl?: string; ageAtPickup?: number | null;
  paymentMethod?: string; totalCost: string; totalDays?: string; status: string;
  created?: string; commission?: number; ownerPayout?: number; statusLabel?: string;
}
interface OwnerLead extends OwnerBooking { leadId: string; expiresAt: string; urgent: boolean }
interface OwnerTotals { bookingCount: number; totalRevenue: number; totalCommission: number; totalPayout: number; upcoming: number; past: number; pendingLeads: number }
interface OwnerMe { email: string; cars: OwnerCar[]; leads: OwnerLead[]; bookings: OwnerBooking[]; totals?: OwnerTotals }

export function leadStatusLabel(status: string): string {
  // Final accepted state reads CONFIRMED everywhere owners track leads.
  if (status === 'Accepted' || status === 'Confirmed') return 'CONFIRMED';
  return status.toUpperCase();
}

function BrandHeader({ title }: { title: string }) {
  return (
    <div className="brand-header">
      <a href="/" aria-label="Don's Rental — home" style={{ display: 'inline-flex', alignItems: 'center' }}>
        <svg viewBox="0 0 24 24" width="36" height="36" fill="var(--color-yellow)" stroke="var(--color-yellow)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></svg>
      </a>
      <h1>{title}</h1>
    </div>
  );
}

function RequestLink() {
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <h2>Owner sign in</h2>
      <p>Enter the email you listed your car with. We will email you a one-time sign-in link — no password. If the link expires or you lose it, request a new one here.</p>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 8, fontWeight: 700, textTransform: 'uppercase', fontSize: 13, letterSpacing: '0.05em', margin: '16px 0' }}>Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com"
          style={{ width: '100%', boxSizing: 'border-box', minHeight: 52, padding: '14px 16px', border: '2px solid #1c1c1c', fontSize: 16, fontFamily: 'inherit', background: '#fff', color: '#1c1c1c' }} />
      </label>
      <Button variant="primary" isLoading={busy} onClick={async () => {
        setBusy(true);
        try { const r = await api.requestOwnerMagicLink(email.trim()); setMsg(r.message); }
        catch { setMsg('Could not send the link. Please try again.'); }
        finally { setBusy(false); }
      }}>Email me a sign-in link</Button>
      {msg && <Alert type="info" title="Check your email"><span>{msg}</span></Alert>}
    </Card>
  );
}

export function OwnerAuth() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const token = params.get('token') || '';
    if (!token) { setError('This sign-in link is missing its token. Request a new one.'); return; }
    api.exchangeOwnerMagicLink(token)
      .then(() => navigate('/owner', { replace: true }))
      .catch((e) => setError(e instanceof Error ? e.message : 'Sign-in failed. Request a new link.'));
  }, [params, navigate]);
  return <div className="step-container step-container-narrow">
    <BrandHeader title="Owner dashboard" />
    {error ? <><Alert type="error" title="Sign-in link problem"><span>{error}</span></Alert><RequestLink /></> : <Spinner />}
  </div>;
}

export function OwnerLeadAction() {
  const { leadId = '' } = useParams();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [lead, setLead] = useState<OwnerLead | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  useEffect(() => {
    api.getOwnerLead(leadId, token).then(setLead).catch((e) => setError(e instanceof Error ? e.message : 'Could not load this request.'));
  }, [leadId, token]);
  const respond = async (action: 'accept' | 'decline') => {
    setBusy(true);
    try {
      const r = await api.respondOwnerLead(leadId, action, token);
      setResult(r.status === 'Accepted' || r.status === 'Confirmed' ? 'CONFIRMED — booking confirmed, customer notified.' : `Done — status: ${leadStatusLabel(r.status)}. Customer notified.`);
      setLead((l) => l ? { ...l, status: r.status } : l);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save your response.'); }
    finally { setBusy(false); }
  };
  return <div className="step-container step-container-narrow">
    <BrandHeader title={`Rental request ${leadId}`} />
    {error && <Alert type="error" title="Problem"><span>{error}</span></Alert>}
    {!lead && !error && <Spinner />}
    {lead && <Card>
      <p><b>{lead.vehicleName || lead.vehicleId}</b></p>
      <p><b>{lead.totalDays} day(s)</b> — from <b>{lead.pickupDate} at {lead.pickupTime}</b> to <b>{lead.returnDate} at {lead.returnTime}</b></p>
      <p>Renter: <b>{lead.customerName}</b>{lead.ageAtPickup ? ` · ${lead.ageAtPickup} years old at pickup` : ' · age not provided'}</p>
      <p>Licence expiry: {lead.licenseExpiry || '—'}{lead.licenseClass ? ` · Class ${lead.licenseClass}` : ''}{lead.licenseIssuer ? ` · ${lead.licenseIssuer}` : ''}</p>
      {lead.dropoffLocation && <p>Drop-off location: {lead.dropoffLocation}</p>}
      <p>Total Bds${lead.totalCost}{lead.ownerPayout ? ` · You receive Bds$${lead.ownerPayout} (85%)` : ''} · Status: {leadStatusLabel(lead.status)}{lead.status === 'Pending' ? ` · respond by ${new Date(lead.expiresAt + 'Z').toLocaleString()}` : ''}</p>
      {lead.licensePhotoUrl
        ? <p><img src={lead.licensePhotoUrl} alt="Renter licence" style={{ maxWidth: '100%', border: '2px solid #1c1c1c' }} /></p>
        : <p>Licence image not available.</p>}
      {result && <Alert type="success" title="Saved"><span>{result}</span></Alert>}
      {lead.status === 'Pending' && !result && <div>
        <Button variant="primary" isLoading={busy} onClick={() => respond('accept')}>Confirm accept</Button>{' '}
        <Button variant="outline" isLoading={busy} onClick={() => respond('decline')}>Confirm decline</Button>
      </div>}
      <p style={{ marginTop: 16 }}><a href="/owner" className="btn btn-primary">Open owner dashboard</a></p><p>Sign in there with a magic email link to track leads, bookings and earnings.</p>
    </Card>}
  </div>;
}

// --- Admin-style booking cards (Devon: owners see bookings like admin) ---

const money = (n: number) => `Bds$${(Number(n) || 0).toFixed(2)}`;

function SectionTitle({ children }: { children: string }) {
  return <h4 style={{ fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-dark-gray)', margin: '0 0 var(--space-3)' }}>{children}</h4>;
}

function Field({ label, value, mono }: { label: string; value?: string; mono?: boolean }) {
  return <div style={{ minWidth: 0 }}>
    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-dark-gray)', marginBottom: 2 }}>{label}</div>
    <div style={{ fontWeight: 'var(--font-weight-bold)', overflowWrap: 'anywhere', fontFamily: mono ? 'var(--font-mono)' : undefined }}>{value || '—'}</div>
  </div>;
}

function IconRow({ icon: Icon, children }: { icon: typeof User; children: ReactNode }) {
  return <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }}>
    <Icon size={14} style={{ color: 'var(--color-medium-gray)', flexShrink: 0 }} />
    <span style={{ overflowWrap: 'anywhere' }}>{children}</span>
  </div>;
}

export function BookingCard({ b, refLabel, actions }: { b: OwnerBooking; refLabel?: string; actions?: ReactNode }) {
  const total = Number(b.totalCost) || 0;
  const payout = b.ownerPayout ?? Math.round(total * 0.85 * 100) / 100;
  const commission = b.commission ?? Math.round((total - payout) * 100) / 100;
  const days = Number(b.totalDays) || 0;
  return <article style={{ backgroundColor: 'var(--color-surface)', border: '3px solid var(--color-charcoal)', marginBottom: 'var(--space-5)', minWidth: 0, overflow: 'hidden' }}>
    <div style={{ padding: 'var(--space-4) var(--space-5)', borderBottom: '3px solid var(--color-charcoal)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
      <div style={{ minWidth: 0 }}>
        <h3 style={{ fontSize: 'var(--font-size-lg)', fontWeight: 'var(--font-weight-extrabold)', textTransform: 'uppercase', margin: 0, overflowWrap: 'anywhere' }}>{b.customerName || 'Renter'}</h3>
        <p style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'var(--color-yellow)', fontWeight: 'var(--font-weight-bold)', margin: 'var(--space-1) 0 0' }}>{refLabel || b.bookingId}</p>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
        <span style={{ display: 'inline-block', padding: 'var(--space-1) var(--space-3)', fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', border: '2px solid var(--color-success)', color: 'var(--color-success)' }}>
          {b.statusLabel || leadStatusLabel(b.status || 'Confirmed')}
        </span>
        {b.licensePhotoUrl && <img src={b.licensePhotoUrl} alt="Licence" style={{ width: 56, height: 40, objectFit: 'cover', border: '2px solid var(--color-charcoal)' }} />}
      </div>
    </div>
    <div style={{ padding: 'var(--space-5)', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 'var(--space-5)' }}>
      <section style={{ minWidth: 0 }}>
        <SectionTitle>Customer</SectionTitle>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
          <IconRow icon={User}><b>{b.customerName || '—'}</b>{b.ageAtPickup ? ` · ${b.ageAtPickup} years old at pickup` : ''}</IconRow>
          {b.customerEmail && <IconRow icon={Mail}>{b.customerEmail}</IconRow>}
          {b.customerPhone && <IconRow icon={Phone}>{b.customerPhone}</IconRow>}
          {b.customerAddress && <IconRow icon={MapPin}>{b.customerAddress}</IconRow>}
        </div>
      </section>
      <section style={{ minWidth: 0 }}>
        <SectionTitle>Rental</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(110px, 100%), 1fr))', gap: 'var(--space-3)' }}>
          <Field label="Pick-up" value={`${b.pickupDate || '—'}${b.pickupTime ? ` · ${b.pickupTime}` : ''}`} />
          <Field label="Return" value={`${b.returnDate || '—'}${b.returnTime ? ` · ${b.returnTime}` : ''}`} />
          <Field label="Duration" value={days ? `${days} day${days !== 1 ? 's' : ''}` : undefined} />
          <Field label="Pick-up location" value={b.pickupLocation} />
          <Field label="Drop-off location" value={b.dropoffLocation || b.pickupLocation} />
        </div>
      </section>
      <section style={{ minWidth: 0 }}>
        <SectionTitle>Vehicle &amp; cost</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(110px, 100%), 1fr))', gap: 'var(--space-3)' }}>
          <Field label="Vehicle" value={b.vehicleName || b.vehicleId} />
          <Field label="Payment" value={b.paymentMethod || 'Pay on Pickup'} />
          <Field label="Rental total" value={money(total)} mono />
          <Field label="Don's commission (15%)" value={`−${money(commission)}`} mono />
          <Field label="You receive (85%)" value={money(payout)} mono />
        </div>
      </section>
      <section style={{ minWidth: 0 }}>
        <SectionTitle>Licence</SectionTitle>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
          <IconRow icon={CreditCard}>{b.licenseNumber || '—'}</IconRow>
          <IconRow icon={FileText}>Expires: {b.licenseExpiry || '—'}</IconRow>
          {b.licenseIssuer && <IconRow icon={FileText}>{b.licenseIssuer}</IconRow>}
          {b.licenseClass && <IconRow icon={FileText}>Class: {b.licenseClass}</IconRow>}
        </div>
        {b.licensePhotoUrl
          ? <a href={b.licensePhotoUrl} target="_blank" rel="noreferrer" style={{ display: 'block', marginTop: 'var(--space-3)' }}>
              <img src={b.licensePhotoUrl} alt={`Licence photo for ${b.customerName || 'renter'}`} style={{ width: '100%', maxHeight: 320, objectFit: 'contain', border: '2px solid var(--color-charcoal)', backgroundColor: 'var(--color-background)' }} />
            </a>
          : <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-dark-gray)', marginTop: 'var(--space-3)' }}>No licence photo on file for this booking.</p>}
      </section>
    </div>
    {(b.created || actions) && <div style={{ padding: 'var(--space-3) var(--space-5)', borderTop: '2px solid var(--color-charcoal)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
      <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-medium-gray)' }}>{b.created ? `Booked: ${new Date(b.created).toLocaleString()}` : ''}</span>
      {actions}
    </div>}
  </article>;
}

export function OwnerDashboard() {
  const location = useLocation();
  const [me, setMe] = useState<OwnerMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'bookings' | 'leads' | 'cars'>('bookings');
  const [rates, setRates] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const load = async () => {
    try { setMe(await api.getOwnerMe()); } catch { setMe(null); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [location.pathname]);
  if (loading) return <div className="step-container"><Spinner /></div>;
  if (!me) return <div className="step-container step-container-narrow"><BrandHeader title="Owner dashboard" /><RequestLink /></div>;

  const cars = Array.isArray(me.cars) ? me.cars : [];
  const leads = Array.isArray(me.leads) ? me.leads : [];
  const bookings = Array.isArray(me.bookings) ? me.bookings : [];
  const pending = leads.filter((l) => l.status === 'Pending');
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const totals: OwnerTotals = me.totals ?? {
    bookingCount: bookings.length,
    totalRevenue: bookings.reduce((s, b) => s + (Number(b.totalCost) || 0), 0),
    totalCommission: bookings.reduce((s, b) => s + (b.commission ?? (Number(b.totalCost) || 0) * 0.15), 0),
    totalPayout: bookings.reduce((s, b) => s + (b.ownerPayout ?? (Number(b.totalCost) || 0) * 0.85), 0),
    upcoming: bookings.filter((b) => b.returnDate && new Date(b.returnDate) >= today).length,
    past: 0, pendingLeads: pending.length,
  };
  if (!me.totals) totals.past = totals.bookingCount - totals.upcoming;

  const monthly = bookings.reduce<Record<string, { total: number; commission: number; payout: number; count: number }>>((acc, b) => {
    const month = (b.pickupDate || '').slice(0, 7) || 'Unknown';
    const total = Number(b.totalCost) || 0;
    const payout = b.ownerPayout ?? Math.round(total * 0.85 * 100) / 100;
    const m = acc[month] || { total: 0, commission: 0, payout: 0, count: 0 };
    m.total += total; m.payout += payout; m.commission += b.commission ?? (total - payout); m.count += 1;
    acc[month] = m; return acc;
  }, {});

  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Booking', 'Vehicle', 'Renter', 'Pick-up', 'Return', 'Days', 'Rental total Bds$', "Don's commission 15% Bds$", 'You receive 85% Bds$', 'Status'].join(',')];
    bookings.forEach((b) => {
      const total = Number(b.totalCost) || 0;
      const payout = b.ownerPayout ?? Math.round(total * 0.85 * 100) / 100;
      lines.push([b.bookingId, b.vehicleName || b.vehicleId || '', b.customerName, `${b.pickupDate} ${b.pickupTime || ''}`.trim(), `${b.returnDate} ${b.returnTime || ''}`.trim(), b.totalDays || '', total.toFixed(2), (b.commission ?? total - payout).toFixed(2), payout.toFixed(2), leadStatusLabel(b.status)].map(esc).join(','));
    });
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = 'my-bookings.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const carCard = (car: OwnerCar) => {
    const photos = Array.isArray(car.photos) ? car.photos : [];
    return <article key={car.inquiryId} style={{ backgroundColor: 'var(--color-surface)', border: '3px solid var(--color-charcoal)', padding: 'var(--space-5)', marginBottom: 'var(--space-5)', display: 'flex', gap: 'var(--space-5)', flexWrap: 'wrap', minWidth: 0 }}>
      {photos[0] && <img src={photos[0]} alt={car.name} style={{ width: 220, maxWidth: '100%', height: 150, objectFit: 'cover', border: '2px solid var(--color-charcoal)' }} />}
      <div style={{ flex: '1 1 240px', minWidth: 0 }}>
        <h3 style={{ margin: '0 0 var(--space-2)', textTransform: 'uppercase', fontWeight: 'var(--font-weight-extrabold)', overflowWrap: 'anywhere' }}>{car.name}{car.registration ? ` · ${car.registration}` : ''}</h3>
        <p style={{ margin: '0 0 var(--space-3)' }}>
          <span style={{ display: 'inline-block', padding: 'var(--space-1) var(--space-3)', fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', border: '2px solid var(--color-success)', color: 'var(--color-success)' }}>
            {car.onSite ? 'On site' : car.verified ? 'Verified · not shown' : 'Awaiting verification'}
          </span>{' '}
          <b>{money(Number(car.dailyRate) || 0)}/day</b> · you receive {money((Number(car.dailyRate) || 0) * 0.85)}/day
        </p>
        <label style={{ display: 'block', marginBottom: 'var(--space-3)' }}>
          <input type="checkbox" checked={car.available} onChange={async (e) => {
            await api.setOwnerCarAvailability(car.inquiryId, e.target.checked);
            setMsg(e.target.checked ? 'Car available.' : 'Car marked unavailable — removed from the site.');
            load();
          }} /> Available for rental
        </label>
        <div>
          <label>Daily rate Bds$ <input type="number" min="1" value={rates[car.inquiryId] ?? car.dailyRate}
            onChange={(e) => setRates({ ...rates, [car.inquiryId]: e.target.value })} /></label>{' '}
          <Button variant="primary" onClick={async () => {
            await api.setOwnerCarRate(car.inquiryId, Number(rates[car.inquiryId] ?? car.dailyRate));
            setMsg('Rate saved.'); load();
          }}>Save rate</Button>
        </div>
      </div>
    </article>;
  };

  return <div className="step-container" style={{ minWidth: 0 }}>
    <BrandHeader title="Owner dashboard" />
    <p>{me.email} <Button variant="outline" onClick={async () => { await api.ownerLogout(); setMe(null); }}>Sign out</Button></p>
    {msg && <Alert type="info" title="Update"><span>{msg}</span></Alert>}

    {/* Totals — same stat cards as admin, plus owner payout */}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: 'var(--space-4)', marginBottom: 'var(--space-6)' }}>
      {[
        { icon: Car, label: 'Total Bookings', value: String(totals.bookingCount), color: 'var(--color-charcoal)' },
        { icon: DollarSign, label: 'Total Revenue', value: money(totals.totalRevenue), color: 'var(--color-yellow)' },
        { icon: Wallet, label: 'You Receive (85%)', value: money(totals.totalPayout), color: 'var(--color-success)' },
        { icon: Calendar, label: 'Upcoming', value: String(totals.upcoming), color: 'var(--color-success)' },
        { icon: Calendar, label: 'Past', value: String(totals.past), color: 'var(--color-medium-gray)' },
      ].map((stat) => (
        <div key={stat.label} style={{ backgroundColor: 'var(--color-surface)', padding: 'var(--space-5)', border: '3px solid var(--color-charcoal)', position: 'relative', overflow: 'hidden', minWidth: 0 }}>
          <div style={{ position: 'absolute', top: 0, left: 0, width: 4, height: '100%', backgroundColor: stat.color }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
            <stat.icon size={16} style={{ color: stat.color }} />
            <span style={{ fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-semibold)', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-dark-gray)' }}>{stat.label}</span>
          </div>
          <p style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 'var(--font-weight-extrabold)', margin: 0, fontFamily: stat.label.includes('Revenue') || stat.label.includes('Receive') ? 'var(--font-mono)' : undefined, overflowWrap: 'anywhere' }}>{stat.value}</p>
        </div>
      ))}
    </div>

    {/* Listed car(s) always shown */}
    <h2 style={{ textTransform: 'uppercase', fontWeight: 'var(--font-weight-extrabold)' }}>Your listed car{cars.length !== 1 ? 's' : ''}</h2>
    {cars.length ? cars.map(carCard) : <p>No car listed yet.</p>}

    <div role="tablist" aria-label="Owner sections" style={{ display: 'flex', gap: 0, marginBottom: 'var(--space-6)', border: '3px solid var(--color-charcoal)', width: 'fit-content', maxWidth: '100%', flexWrap: 'wrap' }}>
      {([['bookings', `Bookings (${bookings.length})`], ['leads', `Leads (${pending.length} pending)`], ['cars', `My cars (${cars.length})`]] as const).map(([key, label]) => (
        <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
          style={{ padding: 'var(--space-3) var(--space-5)', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 'var(--font-size-sm)', fontWeight: 'var(--font-weight-extrabold)', textTransform: 'uppercase', letterSpacing: '0.04em', backgroundColor: tab === key ? 'var(--color-black)' : 'var(--color-surface)', color: tab === key ? 'var(--color-yellow)' : 'var(--color-charcoal)' }}>
          {label}
        </button>
      ))}
    </div>

    {tab === 'cars' && (cars.length ? cars.map(carCard) : <p>No car listed yet.</p>)}

    {tab === 'leads' && (leads.length ? leads.map((lead) => (
      <BookingCard key={lead.leadId} b={lead} refLabel={`${lead.leadId}${lead.urgent ? ' · urgent' : ''}`}
        actions={lead.status === 'Pending' ? <span>
          <span style={{ marginRight: 'var(--space-3)', fontSize: 'var(--font-size-sm)' }}>Respond by {new Date(lead.expiresAt + 'Z').toLocaleString()}</span>
          <Button variant="primary" onClick={async () => { await api.respondOwnerLead(lead.leadId, 'accept'); setMsg('Accepted — booking confirmed.'); load(); }}>Accept</Button>{' '}
          <Button variant="outline" onClick={async () => { await api.respondOwnerLead(lead.leadId, 'decline'); setMsg('Declined — hold released.'); load(); }}>Decline</Button>
        </span> : undefined} />
    )) : <p>No leads yet.</p>)}

    {pending.length > 0 && tab !== 'leads' && (
      <div className="home-sticky-bar" role="region" aria-label="Pending rental requests">
        <div className="lyc-sticky-info">
          <span>Rental requests</span>
          <strong>{pending.length} request{pending.length === 1 ? '' : 's'} waiting</strong>
        </div>
        <button type="button" className="lyc-sticky-cta" onClick={() => setTab('leads')}>Review</button>
      </div>
    )}
    {tab === 'bookings' && <>
      <Card><h3>Earnings by month</h3>
        {Object.keys(monthly).length ? Object.entries(monthly).sort().reverse().map(([month, m]) => (
          <p key={month}><b>{month}</b> · {m.count} booking(s) · Rental {money(m.total)} · Commission (15%) −{money(m.commission)} · <b>You receive {money(m.payout)}</b></p>
        )) : <p>No confirmed bookings yet.</p>}
        <p><b>All time:</b> {totals.bookingCount} booking(s) · Rental {money(totals.totalRevenue)} · Commission (15%) −{money(totals.totalCommission)} · <b>You receive {money(totals.totalPayout)}</b></p>
        {bookings.length > 0 && <Button variant="outline" onClick={exportCsv}>Export my bookings (CSV)</Button>}
      </Card>
      {bookings.length ? bookings.map((b) => <BookingCard key={b.bookingId} b={b} />) : <p>No confirmed bookings yet.</p>}
    </>}
  </div>;
}
