import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { Alert, Button, Card, Spinner } from '../components/index';

interface OwnerCar { inquiryId: string; vehicleId: string; name: string; registration: string; dailyRate: string; verified: boolean; showOnSite: boolean; available: boolean; onSite: boolean; photos: string[] }
interface OwnerLead { leadId: string; vehicleId: string; status: string; expiresAt: string; urgent: boolean; customerName: string; pickupDate: string; pickupTime: string; returnDate: string; returnTime: string; totalCost: string; totalDays: string; vehicleName?: string; ageAtPickup?: number | null; licenseExpiry?: string; licenseClass?: string; licenseIssuer?: string; licensePhotoUrl?: string; dropoffLocation?: string; ownerPayout?: number; commission?: number }
interface OwnerBooking { bookingId: string; vehicleId?: string; vehicleName: string; customerName: string; pickupDate: string; pickupTime?: string; returnDate: string; returnTime?: string; totalCost: string; totalDays?: string; status: string; commission?: number; ownerPayout?: number }
interface OwnerMe { email: string; cars: OwnerCar[]; leads: OwnerLead[]; bookings: OwnerBooking[] }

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
      <label>Email <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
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

export function OwnerDashboard() {
  const location = useLocation();
  const [me, setMe] = useState<OwnerMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'cars' | 'leads' | 'bookings'>('cars');
  const [rates, setRates] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const load = async () => {
    try { setMe(await api.getOwnerMe()); } catch { setMe(null); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [location.pathname]);
  if (loading) return <div className="step-container"><Spinner /></div>;
  if (!me) return <div className="step-container step-container-narrow"><BrandHeader title="Owner dashboard" /><RequestLink /></div>;
  const pending = me.leads.filter((l) => l.status === 'Pending');
  return <div className="step-container">
    <BrandHeader title="Owner dashboard" />
    <p>{me.email} <Button variant="outline" onClick={async () => { await api.ownerLogout(); setMe(null); }}>Sign out</Button></p>
    {msg && <Alert type="info" title="Update"><span>{msg}</span></Alert>}
    <div>
      <Button variant={tab === 'cars' ? 'primary' : 'outline'} onClick={() => setTab('cars')}>My cars ({me.cars.length})</Button>{' '}
      <Button variant={tab === 'leads' ? 'primary' : 'outline'} onClick={() => setTab('leads')}>Leads ({pending.length} pending)</Button>{' '}
      <Button variant={tab === 'bookings' ? 'primary' : 'outline'} onClick={() => setTab('bookings')}>Bookings ({me.bookings.length})</Button>
    </div>
    {tab === 'cars' && me.cars.map((car) => <Card key={car.inquiryId}>
      {car.photos[0] && <img src={car.photos[0]} alt="" style={{ maxWidth: 220, borderRadius: 8 }} />}
      <h3>{car.name} {car.registration}</h3>
      <p>{car.onSite ? 'On site' : car.verified ? 'Verified · not shown' : 'Awaiting verification'}</p>
      <label>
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
    </Card>)}
    {tab === 'leads' && (me.leads.length ? me.leads.map((lead) => <Card key={lead.leadId}>
      <h3>{lead.leadId} — {leadStatusLabel(lead.status)}{lead.urgent ? ' · urgent' : ''}</h3>
      <p>{lead.customerName} · {lead.pickupDate} {lead.pickupTime} to {lead.returnDate} {lead.returnTime} · Bds${lead.totalCost}</p>
      {lead.status === 'Pending' && <>
        <p>Respond by {new Date(lead.expiresAt + 'Z').toLocaleString()}</p>
        <Button variant="primary" onClick={async () => { await api.respondOwnerLead(lead.leadId, 'accept'); setMsg('Accepted — booking confirmed.'); load(); }}>Accept</Button>{' '}
        <Button variant="outline" onClick={async () => { await api.respondOwnerLead(lead.leadId, 'decline'); setMsg('Declined — hold released.'); load(); }}>Decline</Button>
      </>}
    </Card>) : <p>No leads yet.</p>)}
    {tab === 'bookings' && (() => {
      const rows = me.bookings.map((b) => {
        const total = Number(b.totalCost) || 0;
        const payout = b.ownerPayout ?? Math.round(total * 0.85 * 100) / 100;
        const commission = b.commission ?? Math.round((total - payout) * 100) / 100;
        return { ...b, total, payout, commission, month: (b.pickupDate || '').slice(0, 7) };
      });
      const monthly = rows.reduce<Record<string, { total: number; commission: number; payout: number; count: number }>>((acc, r) => {
        const m = acc[r.month] || { total: 0, commission: 0, payout: 0, count: 0 };
        m.total += r.total; m.commission += r.commission; m.payout += r.payout; m.count += 1;
        acc[r.month] = m; return acc;
      }, {});
      const exportCsv = () => {
        const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [['Booking', 'Vehicle', 'Renter', 'Pick-up', 'Return', 'Days', 'Rental total Bds$', 'Don\'s commission 15% Bds$', 'You receive 85% Bds$', 'Status'].join(',')];
        rows.forEach((r) => lines.push([r.bookingId, r.vehicleName, r.customerName, `${r.pickupDate} ${r.pickupTime || ''}`.trim(), `${r.returnDate} ${r.returnTime || ''}`.trim(), r.totalDays || '', r.total.toFixed(2), r.commission.toFixed(2), r.payout.toFixed(2), leadStatusLabel(r.status)].map(esc).join(',')));
        const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
        const a = document.createElement('a'); a.href = url; a.download = 'my-bookings.csv'; a.click(); URL.revokeObjectURL(url);
      };
      if (!rows.length) return <p>No confirmed bookings yet.</p>;
      return <>
        <Card><h3>Earnings by month</h3>
          {Object.entries(monthly).sort().reverse().map(([month, m]) => (
            <p key={month}><b>{month}</b> · {m.count} booking(s) · Rental Bds${m.total.toFixed(2)} · Commission (15%) −Bds${m.commission.toFixed(2)} · <b>You receive Bds${m.payout.toFixed(2)}</b></p>
          ))}
          <Button variant="outline" onClick={exportCsv}>Export my bookings (CSV)</Button>
        </Card>
        {rows.map((b) => <Card key={b.bookingId}>
          <h3>{b.bookingId} — {b.vehicleName} · {leadStatusLabel(b.status)}</h3>
          <p>{b.customerName} · {b.pickupDate} to {b.returnDate}</p>
          <p>Rental Bds${b.total.toFixed(2)} · Don's commission (15%) −Bds${b.commission.toFixed(2)} · <b>You receive (85%) Bds${b.payout.toFixed(2)}</b></p>
        </Card>)}
      </>;
    })()}
  </div>;
}
