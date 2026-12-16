import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { Alert, Button, Card, Spinner } from '../components/index';

interface OwnerCar { inquiryId: string; vehicleId: string; name: string; registration: string; dailyRate: string; verified: boolean; showOnSite: boolean; available: boolean; onSite: boolean; photos: string[] }
interface OwnerLead { leadId: string; vehicleId: string; status: string; expiresAt: string; urgent: boolean; customerName: string; pickupDate: string; pickupTime: string; returnDate: string; returnTime: string; totalCost: string; totalDays: string; vehicleName?: string; ageAtPickup?: number | null; licenseExpiry?: string; licenseClass?: string; licenseIssuer?: string; licensePhotoUrl?: string; dropoffLocation?: string; ownerPayout?: number; commission?: number }
interface OwnerBooking { bookingId: string; vehicleName: string; customerName: string; pickupDate: string; returnDate: string; totalCost: string; status: string }
interface OwnerMe { email: string; cars: OwnerCar[]; leads: OwnerLead[]; bookings: OwnerBooking[] }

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
    <h1>Owner dashboard</h1>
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
      setResult(r.status === 'Accepted' ? 'Accepted — booking confirmed, customer notified.' : `Done — status: ${r.status}. Customer notified.`);
      setLead((l) => l ? { ...l, status: r.status } : l);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save your response.'); }
    finally { setBusy(false); }
  };
  return <div className="step-container step-container-narrow">
    <h1>Rental request {leadId}</h1>
    {error && <Alert type="error" title="Problem"><span>{error}</span></Alert>}
    {!lead && !error && <Spinner />}
    {lead && <Card>
      <p><b>{lead.vehicleName || lead.vehicleId}</b></p>
      <p><b>{lead.totalDays} day(s)</b> — from <b>{lead.pickupDate} at {lead.pickupTime}</b> to <b>{lead.returnDate} at {lead.returnTime}</b></p>
      <p>Renter: <b>{lead.customerName}</b>{lead.ageAtPickup ? ` · ${lead.ageAtPickup} years old at pickup` : ' · age not provided'}</p>
      <p>Licence expiry: {lead.licenseExpiry || '—'}{lead.licenseClass ? ` · Class ${lead.licenseClass}` : ''}{lead.licenseIssuer ? ` · ${lead.licenseIssuer}` : ''}</p>
      {lead.dropoffLocation && <p>Drop-off location: {lead.dropoffLocation}</p>}
      <p>Total Bds${lead.totalCost}{lead.ownerPayout ? ` · You receive Bds$${lead.ownerPayout} (85%)` : ''} · Status: {lead.status}{lead.status === 'Pending' ? ` · respond by ${new Date(lead.expiresAt + 'Z').toLocaleString()}` : ''}</p>
      {lead.licensePhotoUrl
        ? <p><img src={lead.licensePhotoUrl} alt="Renter licence" style={{ maxWidth: '100%', border: '2px solid #1c1c1c' }} /></p>
        : <p>Licence image not available.</p>}
      {result && <Alert type="success" title="Saved"><span>{result}</span></Alert>}
      {lead.status === 'Pending' && !result && <div>
        <Button variant="primary" isLoading={busy} onClick={() => respond('accept')}>Confirm accept</Button>{' '}
        <Button variant="outline" isLoading={busy} onClick={() => respond('decline')}>Confirm decline</Button>
      </div>}
      <p><a href="/owner">Go to owner dashboard</a></p>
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
  if (!me) return <div className="step-container step-container-narrow"><h1>Owner dashboard</h1><RequestLink /></div>;
  const pending = me.leads.filter((l) => l.status === 'Pending');
  return <div className="step-container">
    <h1>Owner dashboard</h1>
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
      <h3>{lead.leadId} — {lead.status}{lead.urgent ? ' · urgent' : ''}</h3>
      <p>{lead.customerName} · {lead.pickupDate} {lead.pickupTime} to {lead.returnDate} {lead.returnTime} · Bds${lead.totalCost}</p>
      {lead.status === 'Pending' && <>
        <p>Respond by {new Date(lead.expiresAt + 'Z').toLocaleString()}</p>
        <Button variant="primary" onClick={async () => { await api.respondOwnerLead(lead.leadId, 'accept'); setMsg('Accepted — booking confirmed.'); load(); }}>Accept</Button>{' '}
        <Button variant="outline" onClick={async () => { await api.respondOwnerLead(lead.leadId, 'decline'); setMsg('Declined — hold released.'); load(); }}>Decline</Button>
      </>}
    </Card>) : <p>No leads yet.</p>)}
    {tab === 'bookings' && (me.bookings.length ? me.bookings.map((b) => <Card key={b.bookingId}>
      <h3>{b.bookingId} — {b.vehicleName}</h3>
      <p>{b.customerName} · {b.pickupDate} to {b.returnDate} · Bds${b.totalCost} · {b.status}</p>
    </Card>) : <p>No confirmed bookings yet.</p>)}
  </div>;
}
