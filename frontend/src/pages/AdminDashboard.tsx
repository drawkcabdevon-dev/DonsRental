import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Button, Alert, Spinner } from '../components/index';
import { Car, DollarSign, Calendar, Search, ArrowUpDown, Trash2, ChevronUp, ChevronDown, LogOut, X, User, Mail, Phone, MapPin, CreditCard, FileText } from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_BASE || '/api';
const GOOGLE_CLIENT_ID = '450188951493-kb2oaaugj0esli53sa5hroag335ahkt6.apps.googleusercontent.com';

interface Booking {
  bookingId: string;
  vehicleId: string;
  vehicleName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  licenseNumber: string;
  licenseExpiry: string;
  licenseIssuer: string;
  licenseClass: string;
  licensePhotoUrl?: string;
  paymentMethod: string;
  totalDays: number;
  totalCost: number;
  created: string;
  status: string;
}

interface OwnerInquiry { inquiryId:string; status:string; createdAt:string; ownerName:string; phone:string; email:string; make:string; model:string; year:string; registration:string; location:string; dailyRate:string; notes:string; vehicleRules?:string; photos:string[]; verified?:boolean; showOnSite?:boolean; onSite?:boolean; blockedReasons?:string[]; }
type SortKey = 'bookingId' | 'customerName' | 'vehicleId' | 'pickupDate' | 'returnDate' | 'totalDays' | 'totalCost';

// Stable colour per vehicle so the shared calendar/bookings read
// per-vehicle at a glance (issue #58). Colour is a label aid only;
// the vehicle name is always shown as text too.
function vehicleColour(vehicleId: string): string {
  const palette = ['#ffc61a', '#2e9e6b', '#3a86ff', '#ff7b54', '#9b5de5', '#00b4d8'];
  let hash = 0;
  for (const ch of vehicleId || '') hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

export function AdminDashboard() {
  const [adminEmail, setAdminEmail] = useState('');
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [search, setSearch] = useState('');
  const [vehicleFilter, setVehicleFilter] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('pickupDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [inquiries, setInquiries] = useState<OwnerInquiry[]>([]);
  const [toggling, setToggling] = useState<string|null>(null);
  const [rateDrafts, setRateDrafts] = useState<Record<string,string>>({});
  const [savingRate, setSavingRate] = useState<string|null>(null);
  const [deletingInquiry, setDeletingInquiry] = useState<string|null>(null);
  const [confirmDeleteInquiry, setConfirmDeleteInquiry] = useState<string|null>(null);
  const [adminTab, setAdminTab] = useState<'bookings'|'inquiries'>('bookings');
  const googleBtnRef = useRef<HTMLDivElement>(null);
  const googleInitRef = useRef(false);
  const [gisError, setGisError] = useState('');
  const [gisRetry, setGisRetry] = useState(0);

  const handleGoogleCredential = useCallback(async (response: { credential?: string }) => {
    if (!response.credential) {
      setError('Google sign-in failed — no credential received');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/admin/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ credential: response.credential }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || 'Not authorized — admin access denied');
        setAuthenticated(false);
        return;
      }
      setAdminEmail(data.email);
      setAuthenticated(true);
    } catch {
      setError('Failed to verify credentials with server');
    } finally {
      setLoading(false);
    }
  }, []);

  // Initialize Google Sign-In only once the login screen (and its button
  // container) is actually rendered. Previously this ran during the session
  // check, when googleBtnRef was still null; GIS loaded, the interval
  // cleared, and no button ever rendered (blank login, refresh roulette).
  useEffect(() => {
    if (authenticated || checkingSession || loading) return;
    let cancelled = false;
    let attempts = 0;
    const render = () => {
      if (cancelled || !googleBtnRef.current || typeof window.google === 'undefined') return false;
      try {
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: handleGoogleCredential,
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        googleBtnRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(googleBtnRef.current, {
          theme: 'outline', size: 'large', text: 'signin_with',
          shape: 'rectangular', width: 300,
        });
        googleInitRef.current = true;
        // GIS renders an iframe; if the origin is not authorized for this
        // client ID it stays blank, so verify something actually appeared.
        setTimeout(() => {
          if (!cancelled && googleBtnRef.current && googleBtnRef.current.childElementCount === 0) {
            setGisError(`Google sign-in did not load on ${window.location.origin}. This origin may not be authorized for the Google client, or the script was blocked. Try the live admin at rentals.onlineverywhere.com/admin, or tap retry.`);
          }
        }, 4000);
        return true;
      } catch {
        if (!cancelled) setGisError('Google sign-in failed to initialize. Tap retry, or use rentals.onlineverywhere.com/admin.');
        return true;
      }
    };
    if (render()) return;
    // Script tag is in index.html (async/defer); load it ourselves if absent/blocked.
    if (!document.querySelector('script[src="https://accounts.google.com/gsi/client"]')) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onerror = () => { if (!cancelled) setGisError('Could not load Google sign-in script. Check connection/ad-blocker, then tap retry.'); };
      document.head.appendChild(script);
    }
    const interval = setInterval(() => {
      attempts++;
      if (render() || attempts >= 75) {
        clearInterval(interval);
        if (attempts >= 75 && !googleInitRef.current && !cancelled) {
          setGisError('Google sign-in script did not load in time. Tap retry, or use rentals.onlineverywhere.com/admin.');
        }
      }
    }, 200);
    return () => { cancelled = true; clearInterval(interval); };
  }, [handleGoogleCredential, authenticated, checkingSession, loading, gisRetry]);

  const fetchBookings = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE}/bookings`, {
        credentials: 'include',
      });
      if (response.status === 401 || response.status === 403) {
        setError('Session expired — please sign in again');
        setAuthenticated(false);
        return;
      }
      if (!response.ok) throw new Error('Failed to fetch bookings');
      const data = await response.json();
      setBookings(data.bookings || []);
    } catch {
      setError('Failed to connect to backend');
    } finally {
      setLoading(false);
    }
  };

  const fetchInquiries = async () => { try { const r=await fetch(`${API_BASE}/admin/owner-inquiries`,{credentials:'include'}); if(r.ok){ const d=await r.json(); setInquiries(d.inquiries||[]); } } catch {} };
  useEffect(()=>{ if(authenticated) fetchInquiries(); },[authenticated]);
  const setInquiryToggles = async (id:string, patch:{verified?:boolean; showOnSite?:boolean}) => { setToggling(id); try { const r=await fetch(`${API_BASE}/admin/owner-inquiries/${id}/toggles`,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify(patch)}); if(!r.ok) throw new Error(); const d=await r.json(); setInquiries(prev=>prev.map(x=>x.inquiryId===id?{...x,status:d.status,verified:d.verified,showOnSite:d.showOnSite,onSite:d.onSite,blockedReasons:d.blockedReasons}:x)); } catch { setError('Failed to update inquiry toggles'); } finally { setToggling(null); } };
  const saveInquiryRate = async (id:string) => { const rate=Number(rateDrafts[id]); if(!Number.isFinite(rate)||rate<=0){ setError('Daily rate must be more than Bds$0'); return; } setSavingRate(id); setError(''); try { const r=await fetch(`${API_BASE}/admin/owner-inquiries/${id}/rate`,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({dailyRate:rate})}); const d=await r.json().catch(()=>({})); if(!r.ok) throw new Error(d.detail||'Failed to save rate'); setInquiries(prev=>prev.map(x=>x.inquiryId===id?{...x,dailyRate:String(d.dailyRate)}:x)); setRateDrafts(prev=>{const n={...prev}; delete n[id]; return n;}); } catch(e) { setError(e instanceof Error?e.message:'Failed to save rate'); } finally { setSavingRate(null); } };
  const deleteInquiry = async (id:string) => { setDeletingInquiry(id); setError(''); try { const r=await fetch(`${API_BASE}/admin/owner-inquiries/${id}`,{method:'DELETE',credentials:'include'}); const d=await r.json().catch(()=>({})); if(!r.ok) throw new Error(d.detail||'Failed to delete owner inquiry'); setInquiries(prev=>prev.filter(x=>x.inquiryId!==id)); setConfirmDeleteInquiry(null); } catch(e) { setError(e instanceof Error?e.message:'Failed to delete owner inquiry'); } finally { setDeletingInquiry(null); } };
  // Check for existing session on mount, then load bookings if valid
  useEffect(() => {
    const checkSession = async () => {
      try {
        const response = await fetch(`${API_BASE}/bookings`, { credentials: 'include' });
        if (response.ok) {
          const data = await response.json();
          setBookings(data.bookings || []);
          setAuthenticated(true);
        }
        // 401/403 = no valid session — silently show login screen
      } catch {
        // Network error — show login screen
      } finally {
        setCheckingSession(false);
      }
    };
    checkSession();
  }, []);

  const handleCancel = async (bookingId: string) => {
    setCancelling(bookingId);
    setConfirmCancel(null);
    try {
      const response = await fetch(`${API_BASE}/bookings/${bookingId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!response.ok) throw new Error('Failed to cancel booking');
      setBookings((prev) => prev.filter((b) => b.bookingId !== bookingId));
      setSelectedBooking(null);
    } catch {
      setError('Failed to cancel booking');
    } finally {
      setCancelling(null);
    }
  };

  const handleLogout = async () => {
    await fetch(`${API_BASE}/auth/logout`, { method: 'POST', credentials: 'include' });
    setAuthenticated(false);
    setBookings([]);
    setAdminEmail(''); googleInitRef.current=false;
    if (typeof window.google !== 'undefined') {
      window.google.accounts.id.disableAutoSelect();
    }
  };

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    const result = bookings.filter((b) =>
      (!vehicleFilter || b.vehicleId === vehicleFilter) &&
      (!q ||
      b.bookingId?.toLowerCase().includes(q) ||
      b.customerName?.toLowerCase().includes(q) ||
      b.customerEmail?.toLowerCase().includes(q) ||
      b.vehicleId?.toLowerCase().includes(q))
    );
    result.sort((a, b) => {
      const aVal = a[sortKey] ?? '';
      const bVal = b[sortKey] ?? '';
      const cmp = typeof aVal === 'number' && typeof bVal === 'number'
        ? aVal - bVal
        : String(aVal).localeCompare(String(bVal));
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return result;
  }, [bookings, search, vehicleFilter, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return <ArrowUpDown size={14} style={{ opacity: 0.3 }} />;
    return sortDir === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} />;
  };

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const totalRevenue = bookings.reduce((sum, b) => sum + (Number(b.totalCost) || 0), 0);
  const upcoming = bookings.filter((b) => {
    const rd = b.returnDate ? new Date(b.returnDate) : null;
    return rd && rd >= today;
  }).length;
  const past = bookings.length - upcoming;

  // Session check in progress
  if (checkingSession) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--color-background)' }}>
        <div style={{ textAlign: 'center' }}>
          <Spinner message="Checking session..." />
        </div>
      </div>
    );
  }

  // Login screen
  if (!authenticated) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--color-background)' }}>
        <div style={{ maxWidth: '420px', width: '100%', padding: 'var(--space-8)', backgroundColor: 'var(--color-surface)', border: '4px solid var(--color-charcoal)', borderRadius: 'var(--radius-3)' }}>
          <div style={{ textAlign: 'center', marginBottom: 'var(--space-6)' }}>
            <img src={`${import.meta.env.BASE_URL}dons-rental-logo-black.svg`} alt="Don's Rental" style={{ height: 72, width: 'auto', margin: '0 auto var(--space-3)', display: 'block' }} />
            <p style={{ color: 'var(--color-dark-gray)', marginTop: 'var(--space-2)', fontSize: 'var(--font-size-sm)' }}>
              Sign in with your Google account to manage bookings.
            </p>
          </div>
          {error && (
            <div style={{ marginBottom: 'var(--space-4)' }}>
              <Alert type="error">{error}</Alert>
            </div>
          )}
          {loading ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-6)' }}>
              <Spinner message="Verifying credentials..." />
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-3)' }}>
              <div ref={googleBtnRef} style={{ minHeight: 44 }} />
              {gisError && (
                <>
                  <Alert type="error">{gisError}</Alert>
                  <Button variant="outline" onClick={() => { setGisError(''); googleInitRef.current = false; setGisRetry((n) => n + 1); }}>Retry Google sign-in</Button>
                </>
              )}
            </div>
          )}
          <p style={{ textAlign: 'center', marginTop: 'var(--space-6)', fontSize: 'var(--font-size-xs)', color: 'var(--color-medium-gray)' }}>
            Only authorized admin accounts can access this dashboard.
          </p>
        </div>
      </div>
    );
  }

  // Dashboard
  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--color-background)' }}>
      {/* Header */}
      <header style={{ backgroundColor: 'var(--color-black)', color: 'var(--color-white)', padding: 'var(--space-6) 0', borderBottom: '4px solid var(--color-yellow)' }}>
        <div style={{ maxWidth: 'var(--max-width-container)', margin: '0 auto', padding: '0 var(--space-6)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-4)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
            <a href="/" aria-label="Don's Rental — home" style={{ display: 'inline-flex', alignItems: 'center' }}>
              <svg viewBox="0 0 24 24" width="36" height="36" fill="var(--color-yellow)" stroke="var(--color-yellow)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></svg>
            </a>
            <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-medium-gray)', marginLeft: 'var(--space-2)' }}>{adminEmail}</span>
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
            <Button variant="outline" onClick={() => { fetchBookings(); fetchInquiries(); }} isLoading={loading} style={{ borderColor: 'var(--color-yellow)', color: 'var(--color-yellow)' }}>
              Refresh
            </Button>
            <Button variant="outline" onClick={handleLogout} style={{ borderColor: 'rgba(255,255,255,0.3)', color: 'white' }}>
              <LogOut size={14} style={{ marginRight: 6 }} /> Logout
            </Button>
          </div>
        </div>
      </header>

      {/* Content */}
      <main style={{ maxWidth: 'var(--max-width-container)', margin: '0 auto', padding: 'var(--space-8) var(--space-6)' }}>
        {error && (
          <div style={{ marginBottom: 'var(--space-6)' }}>
            <Alert type="error">{error}</Alert>
          </div>
        )}

        {/* Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 'var(--space-4)', marginBottom: 'var(--space-8)' }}>
          {[
            { icon: Car, label: 'Total Bookings', value: bookings.length, color: 'var(--color-charcoal)' },
            { icon: DollarSign, label: 'Total Revenue', value: `Bds$${totalRevenue.toFixed(2)}`, color: 'var(--color-yellow)' },
            { icon: Calendar, label: 'Upcoming', value: upcoming, color: 'var(--color-success)' },
            { icon: Calendar, label: 'Past', value: past, color: 'var(--color-medium-gray)' },
          ].map((stat) => (
            <div key={stat.label} style={{ backgroundColor: 'var(--color-surface)', padding: 'var(--space-5)', border: '3px solid var(--color-charcoal)', position: 'relative', overflow: 'hidden' }}>
              <div style={{ position: 'absolute', top: 0, left: 0, width: 4, height: '100%', backgroundColor: stat.color }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
                <stat.icon size={16} style={{ color: stat.color }} />
                <span style={{ fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-semibold)', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-dark-gray)' }}>{stat.label}</span>
              </div>
              <p style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 'var(--font-weight-extrabold)', margin: 0, fontFamily: stat.label === 'Total Revenue' ? 'var(--font-mono)' : undefined }}>{stat.value}</p>
            </div>
          ))}
        </div>


        {/* Sub-tabs: Bookings / Owner Inquiries */}
        <div role="tablist" aria-label="Admin sections" style={{display:'flex',gap:0,marginBottom:'var(--space-6)',border:'3px solid var(--color-charcoal)',width:'fit-content',maxWidth:'100%',flexWrap:'wrap'}}>
          {([['bookings',`Bookings (${bookings.length})`],['inquiries',`Owner Inquiries (${inquiries.length})`]] as const).map(([key,label])=>(
            <button key={key} role="tab" aria-selected={adminTab===key} onClick={()=>setAdminTab(key)}
              style={{padding:'var(--space-3) var(--space-6)',border:'none',cursor:'pointer',fontFamily:'inherit',fontSize:'var(--font-size-sm)',fontWeight:'var(--font-weight-extrabold)',textTransform:'uppercase',letterSpacing:'0.04em',backgroundColor:adminTab===key?'var(--color-black)':'var(--color-surface)',color:adminTab===key?'var(--color-yellow)':'var(--color-charcoal)'}}>
              {label}
            </button>
          ))}
        </div>

        {adminTab === 'inquiries' && (
        <div style={{ backgroundColor:'var(--color-surface)', border:'3px solid var(--color-charcoal)', overflow:'hidden' }}>
          <div style={{ padding:'var(--space-4) var(--space-6)', borderBottom:'3px solid var(--color-charcoal)' }}>
            <h2 style={{fontSize:'var(--font-size-lg)',fontWeight:'var(--font-weight-bold)',textTransform:'uppercase',margin:0}}>Owner Inquiries ({inquiries.length})</h2>
          </div>
          {inquiries.length===0 ? <p style={{color:'var(--color-dark-gray)',padding:'var(--space-6)'}}>No owner inquiries yet.</p> : inquiries.map((q,i)=>{
            const verified=q.verified ?? ['Accepted','Listed'].includes(q.status);
            const shown=verified && (q.showOnSite ?? ['Accepted','Listed'].includes(q.status));
            const listed=q.onSite ?? (verified && shown);
            const blocked=(q.blockedReasons||[]).filter(r=>r!=='not verified' && r!=='Show on site is off');
            const busy=toggling===q.inquiryId;
            return (
            <div key={q.inquiryId} style={{borderTop:i?'2px solid var(--color-charcoal)':'none',padding:'var(--space-4) var(--space-6)',display:'flex',gap:'var(--space-4)',flexWrap:'wrap',justifyContent:'space-between',alignItems:'flex-start',backgroundColor:i%2?'var(--color-background)':'var(--color-surface)'}}>
              <div style={{display:'flex',gap:'var(--space-4)',flexWrap:'wrap',minWidth:0}}>
                {(q.photos||[]).slice(0,4).map((src,pi)=><a key={pi} href={src} target="_blank" rel="noreferrer"><img src={src} alt="Vehicle" style={{width:112,height:84,objectFit:'cover',border:'2px solid var(--color-charcoal)',display:'block'}} /></a>)}
                <div>
                  <div style={{fontWeight:'var(--font-weight-extrabold)'}}>{q.year} {q.make} {q.model}{q.registration ? ` — ${q.registration}` : ''}</div>
                  <div style={{fontSize:'var(--font-size-sm)',color:'var(--color-dark-gray)'}}>{q.inquiryId} · {q.ownerName} · {q.phone} {q.email}</div>
                  <div style={{fontSize:'var(--font-size-sm)'}}>{q.location ? `${q.location} · ` : ''}{q.dailyRate?`Bds$${q.dailyRate}/day`:'Rate not stated'}</div>
                  <div style={{display:'flex',alignItems:'center',gap:8,marginTop:8,flexWrap:'wrap'}}>
                    <label htmlFor={`rate-${q.inquiryId}`} style={{fontSize:'var(--font-size-xs)',fontWeight:'var(--font-weight-bold)',textTransform:'uppercase'}}>Daily rate Bds$</label>
                    <input id={`rate-${q.inquiryId}`} type="number" inputMode="decimal" min={1} step="1" placeholder="120"
                      value={rateDrafts[q.inquiryId] ?? q.dailyRate ?? ''}
                      onChange={e=>setRateDrafts(prev=>({...prev,[q.inquiryId]:e.target.value}))}
                      onKeyDown={e=>{if(e.key==='Enter') saveInquiryRate(q.inquiryId);}}
                      style={{width:100,padding:'6px 8px',fontFamily:'inherit',fontSize:'var(--font-size-sm)',border:'2px solid var(--color-charcoal)',backgroundColor:'var(--color-background)'}} />
                    <button type="button" disabled={savingRate===q.inquiryId || (rateDrafts[q.inquiryId] ?? q.dailyRate ?? '')===String(q.dailyRate??'')}
                      onClick={()=>saveInquiryRate(q.inquiryId)}
                      style={{padding:'6px 14px',fontFamily:'inherit',fontSize:'var(--font-size-xs)',fontWeight:'var(--font-weight-extrabold)',textTransform:'uppercase',border:'2px solid var(--color-charcoal)',backgroundColor:'var(--color-yellow)',cursor:'pointer',opacity:savingRate===q.inquiryId?0.5:1}}>
                      {savingRate===q.inquiryId?'Saving…':'Save rate'}
                    </button>
                    {listed && <span style={{fontSize:'var(--font-size-xs)',color:'var(--color-dark-gray)'}}>Updates site listing</span>}
                  </div>
                  {q.vehicleRules && <div style={{fontSize:'var(--font-size-sm)',maxWidth:520}}><strong>Vehicle rules:</strong> {q.vehicleRules}</div>}
                  {q.notes && <div style={{fontSize:'var(--font-size-sm)',color:'var(--color-dark-gray)',maxWidth:520}}>{q.notes}</div>}
                </div>
              </div>
              <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:'var(--space-3)'}}>
                <span style={{padding:'2px 10px',fontSize:'var(--font-size-xs)',fontWeight:'var(--font-weight-bold)',textTransform:'uppercase',border:'2px solid',borderColor:listed?'var(--color-success)':'var(--color-medium-gray)',color:listed?'var(--color-success)':'var(--color-dark-gray)'}}>{listed?'On site':blocked.length?`Not on site — ${blocked.join('; ')}`:verified?'Verified · hidden':(q.status||'New')}</span>
                {([['Verified',verified,false,()=>setInquiryToggles(q.inquiryId,{verified:!verified})],['Show on site',shown,!verified,()=>setInquiryToggles(q.inquiryId,{showOnSite:!shown})]] as const).map(([label,on,blocked,act])=>(
                <button key={label} type="button" role="switch" aria-checked={on} aria-label={`${label}: ${q.year} ${q.make} ${q.model}`} disabled={busy||blocked}
                  onClick={act} title={blocked?'Verify first':undefined}
                  style={{display:'inline-flex',alignItems:'center',gap:10,background:'none',border:'none',cursor:busy||blocked?'not-allowed':'pointer',padding:0,opacity:busy||blocked?0.45:1,fontFamily:'inherit'}}>
                  <span style={{fontSize:'var(--font-size-xs)',fontWeight:'var(--font-weight-bold)',textTransform:'uppercase'}}>{label}</span>
                  <span style={{width:52,height:28,borderRadius:999,border:'2px solid var(--color-charcoal)',backgroundColor:on?'var(--color-success)':'var(--color-background)',position:'relative',flexShrink:0,transition:'background-color .15s'}}>
                    <span style={{position:'absolute',top:2,left:on?26:2,width:20,height:20,borderRadius:'50%',backgroundColor:'var(--color-surface)',border:'2px solid var(--color-charcoal)',transition:'left .15s'}} />
                  </span>
                </button>))}
                {confirmDeleteInquiry===q.inquiryId ? (
                  <div style={{display:'flex',gap:8,flexWrap:'wrap',justifyContent:'flex-end'}}>
                    <button type="button" disabled={deletingInquiry===q.inquiryId} onClick={()=>deleteInquiry(q.inquiryId)}
                      style={{padding:'6px 14px',fontFamily:'inherit',fontSize:'var(--font-size-xs)',fontWeight:'var(--font-weight-extrabold)',textTransform:'uppercase',border:'2px solid var(--color-charcoal)',backgroundColor:'#c0392b',color:'#fff',cursor:'pointer',opacity:deletingInquiry===q.inquiryId?0.5:1}}>
                      {deletingInquiry===q.inquiryId?'Deleting…':'Confirm delete'}
                    </button>
                    <button type="button" disabled={deletingInquiry===q.inquiryId} onClick={()=>setConfirmDeleteInquiry(null)}
                      style={{padding:'6px 14px',fontFamily:'inherit',fontSize:'var(--font-size-xs)',fontWeight:'var(--font-weight-extrabold)',textTransform:'uppercase',border:'2px solid var(--color-charcoal)',backgroundColor:'var(--color-surface)',cursor:'pointer'}}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={()=>setConfirmDeleteInquiry(q.inquiryId)} aria-label={`Delete owner inquiry ${q.inquiryId}`}
                    style={{display:'inline-flex',alignItems:'center',gap:6,padding:'6px 14px',fontFamily:'inherit',fontSize:'var(--font-size-xs)',fontWeight:'var(--font-weight-extrabold)',textTransform:'uppercase',border:'2px solid #c0392b',backgroundColor:'var(--color-surface)',color:'#c0392b',cursor:'pointer'}}>
                    <Trash2 size={14} /> Delete
                  </button>
                )}
              </div>
            </div>);})}
        </div>
        )}
        {/* Bookings Table */}
        {adminTab === 'bookings' && (
        <div style={{ backgroundColor: 'var(--color-surface)', border: '3px solid var(--color-charcoal)', overflow: 'hidden' }}>
          <div style={{ padding: 'var(--space-4) var(--space-6)', borderBottom: '3px solid var(--color-charcoal)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-4)' }}>
            <h2 style={{ fontSize: 'var(--font-size-lg)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', margin: 0 }}>
              All Bookings ({filtered.length})
            </h2>
            <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', fontSize: 'var(--font-size-xs)' }}>
              Vehicle
              <select
                value={vehicleFilter}
                onChange={(e) => setVehicleFilter(e.target.value)}
                aria-label="Filter bookings by vehicle"
                style={{ padding: 'var(--space-2) var(--space-3)', fontFamily: 'var(--font-sans)', fontSize: 'var(--font-size-sm)', border: '2px solid var(--color-charcoal)', borderRadius: 'var(--radius-2)', backgroundColor: 'var(--color-background)' }}
              >
                <option value="">All vehicles</option>
                {Array.from(new Map(bookings.map((b) => [b.vehicleId, b.vehicleName || b.vehicleId])).entries()).map(([id, name]) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            </label>
            <div style={{ position: 'relative', width: '280px', maxWidth: '100%' }}>
              <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-medium-gray)' }} />
              <input
                type="text"
                placeholder="Search by name, email, ref..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ width: '100%', padding: 'var(--space-2) var(--space-3) var(--space-2) 36px', fontFamily: 'var(--font-sans)', fontSize: 'var(--font-size-sm)', border: '2px solid var(--color-charcoal)', borderRadius: 'var(--radius-2)', backgroundColor: 'var(--color-background)', outline: 'none' }}
              />
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 'var(--space-12)', textAlign: 'center' }}>
              <Spinner message="Loading bookings..." />
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 'var(--space-12)', textAlign: 'center', color: 'var(--color-dark-gray)' }}>
              {bookings.length === 0 ? 'No bookings found.' : 'No bookings match your search.'}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-sm)' }}>
                <thead>
                  <tr style={{ backgroundColor: 'var(--color-black)', color: 'var(--color-white)' }}>
                    {([
                      ['bookingId', 'Ref'],
                      ['customerName', 'Customer'],
                      ['vehicleId', 'Vehicle'],
                      ['pickupDate', 'Pickup'],
                      ['returnDate', 'Return'],
                      ['totalDays', 'Days'],
                      ['totalCost', 'Cost'],
                    ] as [SortKey, string][]).map(([key, label]) => (
                      <th
                        key={key}
                        onClick={() => toggleSort(key)}
                        style={{ padding: 'var(--space-3) var(--space-4)', textAlign: key === 'totalCost' || key === 'totalDays' ? 'right' : 'left', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', fontSize: 'var(--font-size-xs)', letterSpacing: '0.05em', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{label} <SortIcon col={key} /></span>
                      </th>
                    ))}
                    <th style={{ padding: 'var(--space-3) var(--space-4)', width: 48 }} />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((booking, i) => (
                    <tr
                      key={booking.bookingId || i}
                      style={{ borderTop: '2px solid var(--color-charcoal)', backgroundColor: i % 2 === 0 ? 'var(--color-surface)' : 'var(--color-background)', cursor: 'pointer' }}
                      onClick={() => setSelectedBooking(booking)}
                    >
                      <td style={{ padding: 'var(--space-3) var(--space-4)', fontFamily: 'var(--font-mono)', fontWeight: 'var(--font-weight-bold)', fontSize: 'var(--font-size-xs)', color: 'var(--color-yellow)' }}>
                        {booking.bookingId}
                      </td>
                      <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                        <div style={{ display:'flex', alignItems:'center', gap:'var(--space-3)' }}>
                          {booking.licensePhotoUrl && <img src={booking.licensePhotoUrl} alt="Licence" style={{width:44,height:32,objectFit:'cover',border:'2px solid var(--color-charcoal)',flexShrink:0}} />}
                          <div style={{ fontWeight: 'var(--font-weight-semibold)' }}>{booking.customerName}</div>
                        </div>
                        <div style={{ color: 'var(--color-dark-gray)', fontSize: 'var(--font-size-xs)' }}>{booking.customerEmail}</div>
                      </td>
                      <td style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 'var(--font-weight-semibold)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: '50%', flexShrink: 0, border: '2px solid var(--color-charcoal)', backgroundColor: vehicleColour(booking.vehicleId) }} />
                          {booking.vehicleName || booking.vehicleId}
                        </span>
                      </td>
                      <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                        <div>{booking.pickupDate}</div>
                        <div style={{ color: 'var(--color-dark-gray)', fontSize: 'var(--font-size-xs)' }}>{booking.pickupTime}</div>
                      </td>
                      <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                        <div>{booking.returnDate}</div>
                        <div style={{ color: 'var(--color-dark-gray)', fontSize: 'var(--font-size-xs)' }}>{booking.returnTime}</div>
                      </td>
                      <td style={{ padding: 'var(--space-3) var(--space-4)', textAlign: 'right', fontWeight: 'var(--font-weight-bold)' }}>{booking.totalDays}</td>
                      <td style={{ padding: 'var(--space-3) var(--space-4)', textAlign: 'right', fontWeight: 'var(--font-weight-bold)', fontFamily: 'var(--font-mono)', color: 'var(--color-yellow)' }}>
                        Bds${Number(booking.totalCost).toFixed(2)}
                      </td>
                      <td style={{ padding: 'var(--space-3) var(--space-4)', textAlign: 'center' }}>
                        {confirmCancel === booking.bookingId ? (
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }} onClick={(e) => e.stopPropagation()}>
                            <button
                              onClick={() => handleCancel(booking.bookingId)}
                              disabled={cancelling === booking.bookingId}
                              style={{ background: 'var(--color-error)', color: 'white', border: 'none', padding: '4px 8px', fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', cursor: 'pointer', textTransform: 'uppercase' }}
                            >
                              {cancelling === booking.bookingId ? '...' : 'Yes'}
                            </button>
                            <button
                              onClick={() => setConfirmCancel(null)}
                              style={{ background: 'var(--color-charcoal)', color: 'white', border: 'none', padding: '4px 8px', fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', cursor: 'pointer', textTransform: 'uppercase' }}
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={(e) => { e.stopPropagation(); setConfirmCancel(booking.bookingId); }}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: 'var(--color-dark-gray)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            title="Cancel booking"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        )}
      </main>

      {/* Detail Modal */}
      {selectedBooking && (
        <div
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 'var(--space-4)' }}
          onClick={() => setSelectedBooking(null)}
        >
          <div
            style={{ backgroundColor: 'var(--color-surface)', border: '4px solid var(--color-charcoal)', maxWidth: '560px', width: '100%', maxHeight: '90vh', overflow: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div style={{ padding: 'var(--space-5) var(--space-6)', borderBottom: '3px solid var(--color-charcoal)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 style={{ fontSize: 'var(--font-size-lg)', fontWeight: 'var(--font-weight-extrabold)', textTransform: 'uppercase', margin: 0 }}>
                  {selectedBooking.customerName}
                </h3>
                <p style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--font-size-sm)', color: 'var(--color-yellow)', fontWeight: 'var(--font-weight-bold)', margin: 'var(--space-1) 0 0' }}>
                  {selectedBooking.bookingId}
                </p>
              </div>
              <button
                onClick={() => setSelectedBooking(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: 'var(--color-dark-gray)' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: 'var(--space-6)' }}>
              {/* Status Badge */}
              <div style={{ marginBottom: 'var(--space-5)' }}>
                <span style={{
                  display: 'inline-block',
                  padding: 'var(--space-1) var(--space-3)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 'var(--font-weight-bold)',
                  textTransform: 'uppercase',
                  border: '2px solid',
                  borderColor: 'var(--color-success)',
                  color: 'var(--color-success)',
                }}>
                  {selectedBooking.status || 'Confirmed'}
                </span>
              </div>

              {/* Customer Info */}
              <div style={{ marginBottom: 'var(--space-5)' }}>
                <h4 style={{ fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-dark-gray)', marginBottom: 'var(--space-3)' }}>Customer</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <User size={14} style={{ color: 'var(--color-medium-gray)' }} />
                    <span style={{ fontWeight: 'var(--font-weight-semibold)' }}>{selectedBooking.customerName}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <Mail size={14} style={{ color: 'var(--color-medium-gray)' }} />
                    <span>{selectedBooking.customerEmail}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <Phone size={14} style={{ color: 'var(--color-medium-gray)' }} />
                    <span>{selectedBooking.customerPhone || '—'}</span>
                  </div>
                  {selectedBooking.customerAddress && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <MapPin size={14} style={{ color: 'var(--color-medium-gray)' }} />
                      <span>{selectedBooking.customerAddress}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Rental Details */}
              <div style={{ marginBottom: 'var(--space-5)' }}>
                <h4 style={{ fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-dark-gray)', marginBottom: 'var(--space-3)' }}>Rental</h4>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
                  <div>
                    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-dark-gray)', marginBottom: 2 }}>Pickup</div>
                    <div style={{ fontWeight: 'var(--font-weight-bold)' }}>{selectedBooking.pickupDate}</div>
                    <div style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-dark-gray)' }}>{selectedBooking.pickupTime}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-dark-gray)', marginBottom: 2 }}>Return</div>
                    <div style={{ fontWeight: 'var(--font-weight-bold)' }}>{selectedBooking.returnDate}</div>
                    <div style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-dark-gray)' }}>{selectedBooking.returnTime}</div>
                  </div>
                </div>
              </div>

              {/* Vehicle & Cost */}
              <div style={{ marginBottom: 'var(--space-5)' }}>
                <h4 style={{ fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-dark-gray)', marginBottom: 'var(--space-3)' }}>Vehicle & Cost</h4>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
                  <div>
                    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-dark-gray)', marginBottom: 2 }}>Vehicle</div>
                    <div style={{ fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase' }}>{selectedBooking.vehicleName || selectedBooking.vehicleId}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-dark-gray)', marginBottom: 2 }}>Duration</div>
                    <div style={{ fontWeight: 'var(--font-weight-bold)' }}>{selectedBooking.totalDays} day{selectedBooking.totalDays !== 1 ? 's' : ''}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-dark-gray)', marginBottom: 2 }}>Total Cost</div>
                    <div style={{ fontWeight: 'var(--font-weight-extrabold)', fontFamily: 'var(--font-mono)', color: 'var(--color-yellow)', fontSize: 'var(--font-size-lg)' }}>Bds${Number(selectedBooking.totalCost).toFixed(2)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-dark-gray)', marginBottom: 2 }}>Payment</div>
                    <div style={{ fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase' }}>{selectedBooking.paymentMethod || 'Pay on Pickup'}</div>
                  </div>
                </div>
              </div>

              {/* License */}
              <div style={{ marginBottom: 'var(--space-5)' }}>
                <h4 style={{ fontSize: 'var(--font-size-xs)', fontWeight: 'var(--font-weight-bold)', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-dark-gray)', marginBottom: 'var(--space-3)' }}>License</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <CreditCard size={14} style={{ color: 'var(--color-medium-gray)' }} />
                    <span>{selectedBooking.licenseNumber || '—'}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <FileText size={14} style={{ color: 'var(--color-medium-gray)' }} />
                    <span>Expires: {selectedBooking.licenseExpiry || '—'}</span>
                  </div>
                  {selectedBooking.licenseIssuer && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <FileText size={14} style={{ color: 'var(--color-medium-gray)' }} />
                      <span>{selectedBooking.licenseIssuer}</span>
                    </div>
                  )}
                  {selectedBooking.licenseClass && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <FileText size={14} style={{ color: 'var(--color-medium-gray)' }} />
                      <span>Class: {selectedBooking.licenseClass}</span>
                    </div>
                  )}
                </div>
                {selectedBooking.licensePhotoUrl ? (
                  <a href={selectedBooking.licensePhotoUrl} target="_blank" rel="noreferrer" style={{display:'block',marginTop:'var(--space-3)'}}>
                    <img src={selectedBooking.licensePhotoUrl} alt={`Licence photo for ${selectedBooking.customerName}`} style={{width:'100%',maxHeight:320,objectFit:'contain',border:'2px solid var(--color-charcoal)',backgroundColor:'var(--color-background)'}} />
                  </a>
                ) : (
                  <p style={{fontSize:'var(--font-size-sm)',color:'var(--color-dark-gray)',marginTop:'var(--space-3)'}}>No licence photo on file for this booking.</p>
                )}
              </div>

              {/* Booked */}
              {selectedBooking.created && (
                <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-medium-gray)', borderTop: '2px solid var(--color-charcoal)', paddingTop: 'var(--space-3)' }}>
                  Booked: {new Date(selectedBooking.created).toLocaleString()}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div style={{ padding: 'var(--space-4) var(--space-6)', borderTop: '3px solid var(--color-charcoal)', display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-3)' }}>
              <Button variant="outline" onClick={() => setSelectedBooking(null)} style={{ borderColor: 'var(--color-charcoal)' }}>
                Close
              </Button>
              {confirmCancel === selectedBooking.bookingId ? (
                <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                  <Button
                    variant="danger"
                    onClick={() => handleCancel(selectedBooking.bookingId)}
                    isLoading={cancelling === selectedBooking.bookingId}
                  >
                    Confirm Cancel
                  </Button>
                  <Button variant="outline" onClick={() => setConfirmCancel(null)} style={{ borderColor: 'var(--color-charcoal)' }}>
                    Nevermind
                  </Button>
                </div>
              ) : (
                <Button variant="danger" onClick={() => setConfirmCancel(selectedBooking.bookingId)}>
                  Cancel Booking
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
