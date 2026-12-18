import type { ReactNode } from 'react';
import { useState, useEffect, useRef } from 'react';
import { api } from '../services/api';
import { Check } from 'lucide-react';

// Button Component
interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
  isLoading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  className = '',
  disabled,
  children,
  ...props
}: ButtonProps) {
  const baseClass = 'btn';
  const variantClass = `btn-${variant}`;
  const sizeClass = size !== 'md' ? `btn-${size}` : '';
  
  return (
    <button
      className={`${baseClass} ${variantClass} ${sizeClass} ${className}`}
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      {...props}
    >
      {isLoading ? (
        <>
          <div className="spinner-sm" style={{ display: 'inline-block' }} aria-hidden="true">
            <div className="spinner-circle" style={{ width: '16px', height: '16px' }} />
          </div>
          Loading...
        </>
      ) : (
        children
      )}
    </button>
  );
}

// Text Input Component
interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  variant?: 'text' | 'number' | 'email' | 'tel' | 'date' | 'time';
}

export function Input({
  label,
  hint,
  error,
  variant = 'text',
  className = '',
  id,
  ...props
}: InputProps) {
  const inputId = id || `input-${Math.random().toString(36).slice(2)}`;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const isRequired = label?.includes('*');
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className="form-group">
      {label && (
        <label htmlFor={inputId} className="form-label">
          {label}
        </label>
      )}
      <input
        id={inputId}
        type={variant}
        className={`form-input ${error ? 'border-error' : ''} ${className}`}
        style={error ? { borderColor: 'var(--color-error)' } : {}}
        aria-required={isRequired || undefined}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        {...props}
      />
      {error && <div id={errorId} className="form-error" role="alert">{error}</div>}
      {hint && !error && <div id={hintId} className="form-hint">{hint}</div>}
    </div>
  );
}

// Textarea Component
interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export function Textarea({
  label,
  hint,
  error,
  className = '',
  id,
  ...props
}: TextareaProps) {
  const textareaId = id || `textarea-${Math.random().toString(36).slice(2)}`;
  const errorId = `${textareaId}-error`;
  const hintId = `${textareaId}-hint`;
  const isRequired = label?.includes('*');
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className="form-group">
      {label && (
        <label htmlFor={textareaId} className="form-label">
          {label}
        </label>
      )}
      <textarea
        id={textareaId}
        className={`form-textarea ${error ? 'border-error' : ''} ${className}`}
        style={error ? { borderColor: 'var(--color-error)' } : {}}
        aria-required={isRequired || undefined}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        {...props}
      />
      {error && <div id={errorId} className="form-error" role="alert">{error}</div>}
      {hint && !error && <div id={hintId} className="form-hint">{hint}</div>}
    </div>
  );
}

// Card Component
interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  className?: string;
  elevated?: boolean;
  dense?: boolean;
}

export function Card({ children, className = '', elevated = false, dense = false, ...props }: CardProps) {
  const cardClass = `card ${elevated ? 'card-elevated' : ''} ${dense ? 'card-dense' : ''} ${className}`;
  return <div className={cardClass} {...props}>{children}</div>;
}

// Badge Component
interface BadgeProps {
  children: ReactNode;
  variant?: 'default' | 'secondary' | 'success' | 'error';
  className?: string;
}

export function Badge({ children, variant = 'default', className = '' }: BadgeProps) {
  const badgeClass = `badge ${variant !== 'default' ? `badge-${variant}` : ''} ${className}`;
  return <span className={badgeClass}>{children}</span>;
}

// Divider Component
interface DividerProps {
  dashed?: boolean;
  className?: string;
}

export function Divider({ dashed = false, className = '' }: DividerProps) {
  return <hr className={`${dashed ? 'divider-dashed' : 'divider'} ${className}`} />;
}

// Alert Component
interface AlertProps {
  children: ReactNode;
  type?: 'info' | 'success' | 'error' | 'warning';
  title?: string;
  className?: string;
}

export function Alert({ children, type = 'info', title, className = '' }: AlertProps) {
  const alertClass = `alert alert-${type} ${className}`;
  return (
    <div className={alertClass} role="alert">
      {title && <h4 className="alert-title">{title}</h4>}
      {children}
    </div>
  );
}

// Progress Stepper Component
interface ProgressStepperProps {
  steps: string[];
  currentStep: number;
  className?: string;
}

export function ProgressStepper({ steps, currentStep, className = '' }: ProgressStepperProps) {
  return (
    <nav aria-label="Booking progress" className={`progress-stepper ${className}`} role="navigation">
      {steps.map((step, index) => {
        const isCurrent = index + 1 === currentStep;
        const isCompleted = index < currentStep - 1;
        return (
          <div
            key={index}
            className={`progress-step ${isCurrent ? 'active' : ''} ${isCompleted ? 'completed' : ''}`}
          >
            <div
              className="progress-circle"
              aria-current={isCurrent ? 'step' : undefined}
            >
              {isCompleted ? <Check size={14} /> : index + 1}
            </div>
            <p className="progress-label">{step}</p>
          </div>
        );
      })}
    </nav>
  );
}

// Loading Spinner Component
interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  message?: string;
  className?: string;
}

export function Spinner({ size = 'md', message, className = '' }: SpinnerProps) {
  return (
    <div className={`spinner spinner-${size} ${className}`} role="status" aria-live="polite">
      <div className="spinner-circle" aria-hidden="true" />
      {message && <p className="spinner-message">{message}</p>}
    </div>
  );
}

// Chat Widget Component
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  suggestions?: string[];
  availableDates?: AvailableDateSlot[];
}

interface AvailableDateSlot {
  pickup: string;
  return: string;
  total_days: number;
  label: string;
}

function generateSessionId(): string {
  return 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

function getStoredSession(): { sessionId: string; messages: ChatMessage[] } | null {
  try {
    const raw = localStorage.getItem('donrental_chat_session');
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data.sessionId && data.messages?.length) {
      return {
        sessionId: data.sessionId,
        messages: data.messages.map((m: Record<string, unknown>) => ({
          ...m,
          timestamp: new Date(m.timestamp as string),
        })),
      };
    }
  } catch { /* ignore */ }
  return null;
}

function storeSession(sessionId: string, messages: ChatMessage[]) {
  try {
    localStorage.setItem('donrental_chat_session', JSON.stringify({ sessionId, messages }));
  } catch { /* ignore */ }
}

function parseAvailableDates(text: string): { clean: string; dates: AvailableDateSlot[] } {
  const match = text.match(/\[AVAILABLE_DATES\]\s*([\s\S]*?)\s*\[\/AVAILABLE_DATES\]/);
  if (match) {
    const raw = match[1].trim();
    const dates: AvailableDateSlot[] = raw.split('|').map(s => s.trim()).filter(Boolean).map(label => {
      return { pickup: label, return: label, total_days: 0, label };
    });
    const clean = text.replace(/\[AVAILABLE_DATES\]\s*[\s\S]*?\s*\[\/AVAILABLE_DATES\]/, '').trim();
    return { clean, dates };
  }
  return { clean: text, dates: [] };
}

function parseSuggestions(text: string): { clean: string; suggestions: string[] } {
  const match = text.match(/\[SUGGESTIONS\]\s*(.+?)$/m);
  if (match) {
    const suggestions = match[1].split('|').map(s => s.trim()).filter(Boolean);
    const clean = text.replace(/\[SUGGESTIONS\]\s*.+?$/m, '').trim();
    return { clean, suggestions };
  }
  return { clean: text, suggestions: [] };
}

function parseAgentResponse(text: string) {
  const { clean: afterDates, dates } = parseAvailableDates(text);
  const { clean, suggestions } = parseSuggestions(afterDates);
  return { clean, suggestions, availableDates: dates };
}

const INITIAL_GREETING = "Hi! I'm Don's Rental booking assistant. Our Suzuki Swift is Bds$120/day — we recommend a 2-day minimum, but 1-day bookings are welcome too. What pick-up and return dates and times do you need? (e.g. Dec 20 at 9am to Dec 22 at 9am)";
const INITIAL_SUGGESTIONS = [
  "Book the Suzuki Swift",
  "What's the daily rate?",
  "Tell me about the car",
];

// Waymaker pattern: guided stages with a draft, validation, summary and
// confirm — the chat collects, the service (booking API/sheet/calendar)
// records. Freeform agent chat alone hallucinated fleet/availability.
type ChatStage = 'idle' | 'dates' | 'times' | 'location' | 'name' | 'email' | 'phone' | 'confirm' | 'done';
interface ChatDraft { pickupDate: string; returnDate: string; pickupTime: string; returnTime: string; pickupLocation: string; name: string; email: string; phone: string; }
const EMPTY_DRAFT: ChatDraft = { pickupDate: '', returnDate: '', pickupTime: '09:00', returnTime: '17:00', pickupLocation: '', name: '', email: '', phone: '' };
const STAGE_LABELS: Record<ChatStage, string> = { idle: 'Ask or book', dates: 'Your dates', times: 'Pick-up & return', location: 'Pick-up location', name: 'Your details', email: 'Your details', phone: 'Your details', confirm: 'Confirm booking', done: 'Continue to licence' };

function parseChatDates(text: string): string[] {
  const iso = [...text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)].map(m => m[0]);
  if (iso.length >= 2) return iso.slice(0, 2);
  const months: Record<string, number> = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };
  const out: string[] = [];
  for (const m of text.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/gi)) {
    const now = new Date();
    let year = m[3] ? Number(m[3]) : now.getFullYear();
    let d = new Date(year, months[m[1].toLowerCase().slice(0,3)], Number(m[2]));
    // Roll to next year only when the date is well past (>30 days): a range
    // starting a few days ago (e.g. Dec 15-17 asked on Dec 17) must stay in
    // this year so the availability check hits the real booked window.
    if (!m[3] && d.getTime() < new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - 30 * 86400000) { year += 1; d = new Date(year, d.getMonth(), d.getDate()); }
    out.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`);
  }
  return out.slice(0, 2);
}
function parseChatTimes(text: string): string[] {
  return [...text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/gi)]
    .map(m => { let h = Number(m[1]); if (m[3].toLowerCase() === 'pm' && h < 12) h += 12; if (m[3].toLowerCase() === 'am' && h === 12) h = 0; return `${String(h).padStart(2,'0')}:${m[2] || '00'}`; })
    .filter(t => Number(t.slice(0,2)) < 24).slice(0, 2);
}
function rentalDays(pickup: string, ret: string, pickupTime: string, returnTime: string): number {
  const ms = new Date(`${ret}T${returnTime}`).getTime() - new Date(`${pickup}T${pickupTime}`).getTime();
  return Math.max(1, Math.ceil(ms / 86400000));
}

export function ChatWidget() {
  const stored = getStoredSession();
  const [isOpen, setIsOpen] = useState(false);
  const [sessionId, setSessionId] = useState(() => stored?.sessionId || generateSessionId());
  const [messages, setMessages] = useState<ChatMessage[]>(
    stored?.messages?.length
      ? stored.messages
      : [{ role: 'assistant', content: INITIAL_GREETING, timestamp: new Date(), suggestions: INITIAL_SUGGESTIONS }]
  );
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [stage, setStage] = useState<ChatStage>('idle');
  const [draft, setDraft] = useState<ChatDraft>(EMPTY_DRAFT);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Persist session on every message change
  useEffect(() => {
    storeSession(sessionId, messages);
  }, [sessionId, messages]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  // Listen for external open-chat events (from the booking page banner)
  useEffect(() => {
    const handleOpen = () => setIsOpen(true);
    window.addEventListener('donrental-open-chat', handleOpen);
    return () => window.removeEventListener('donrental-open-chat', handleOpen);
  }, []);

  const handleDates = async (dates: string[], reply: (c: string, s?: string[]) => void, times: string[] = []) => {
    if (dates.length < 1) { setStage('dates'); reply('What are your pick-up and return dates and times? We recommend a 2-day minimum, but 1-day bookings are welcome (e.g. Dec 20 at 9am to Dec 22 at 9am)', ['Start over']); return; }
    const [pickupDate, returnDate = pickupDate] = dates;
    if (returnDate < pickupDate) { reply('Your return date is before pick-up — could you check those dates?'); return; }
    const { available } = await api.checkAvailability(pickupDate, returnDate, 'v1');
    if (!available) {
      setStage('dates');
      let others = '';
      try {
        const fleet = await api.getVehicles();
        const checks = await Promise.all(fleet.filter(v => v.id !== 'v1').map(async v => ({ v, ok: (await api.checkAvailability(pickupDate, returnDate, v.id)).available })));
        const free = checks.filter(c => c.ok).map(c => `${c.v.name} at Bds$${c.v.rate}/day`);
        if (free.length) others = ` Other listed vehicles free for those dates: ${free.join(', ')} — see the Fleet section on our homepage to book one.`;
      } catch { /* lead-gen suggestion is best-effort */ }
      reply(`Sorry — the Suzuki Swift is already booked for part of ${pickupDate} to ${returnDate}.${others || ' No other listed vehicle is free for those dates either — try other dates, or see the Fleet section for every listed car.'} What other dates work for the Swift?`, ['See other vehicles', 'Start over']);
      return;
    }
    if (pickupDate < new Date().toISOString().slice(0, 10)) { setStage('dates'); reply(`Those dates have already passed — what upcoming dates work for the Suzuki Swift? We recommend a 2-day minimum, but 1-day bookings are welcome (e.g. Dec 20 at 9am to Dec 22 at 9am)`, ['See other vehicles', 'Start over']); return; }
    if (times.length >= 2) {
      const next = { ...draft, pickupDate, returnDate, pickupTime: times[0], returnTime: times[1] };
      setDraft(next); setStage('location');
      const qDays = rentalDays(pickupDate, returnDate, next.pickupTime, next.returnTime);
      const qHours = (new Date(`${returnDate}T${next.returnTime}`).getTime() - new Date(`${pickupDate}T${next.pickupTime}`).getTime()) / 3600000;
      reply(`Good news — the Suzuki Swift is available. Pick-up ${pickupDate} ${next.pickupTime}, return ${returnDate} ${next.returnTime}. That's ${qHours} hours ÷ 24 = ${qDays} day(s) × Bds$120 = Bds$${qDays * 120} total. Where should we meet you for pick-up?`, ['Airport', 'Bridgetown', 'Start over']);
      return;
    }
    setDraft({ ...draft, pickupDate, returnDate }); setStage('times');
    reply(`Good news — the Suzuki Swift is available ${pickupDate} to ${returnDate} at Bds$120/day. What pick-up and return times? (e.g. 9am and 5pm, or "same" for those)`, ['9am and 5pm', 'Start over']);
  };

  const sendMessage = async (text?: string) => {
    const msg = text || input.trim();
    if (!msg || isLoading) return;
    setInput('');
    setMessages(prev => [...prev, { role: 'user', content: msg, timestamp: new Date() }]);
    setIsLoading(true);
    const staged = stage !== 'idle' || parseChatDates(msg).length >= 1 || /see other vehicles|insurance|weekend|weekly|special|package|discount|tell me about the car|about the car|what car|which car|daily rate|what.*rate/i.test(msg) || /^(start over|restart)$/i.test(msg) || (/book|need a car|rent/i.test(msg) && !/rate|price|tell me/i.test(msg));
    const reply = (content: string, suggestions: string[] = []) =>
      setMessages(prev => [...prev, { role: 'assistant', content, timestamp: new Date(), suggestions }]);
    try {
      if (/^(start over|restart)$/i.test(msg)) {
        setDraft(EMPTY_DRAFT); setStage('idle');
        reply(INITIAL_GREETING, INITIAL_SUGGESTIONS); return;
      }
      if (/see other vehicles/i.test(msg)) {
        reply('Every listed car is in the Fleet section on our homepage — pick one there to book it, or tell me other dates for the Suzuki Swift (e.g. Dec 20 at 9am to Dec 22 at 9am).', ['Start over']);
        document.getElementById('fleet')?.scrollIntoView({ behavior: 'smooth' });
        return;
      }
      if (stage === 'idle' && /insurance/i.test(msg)) {
        reply('Yes — basic insurance is included in the Bds$120/day rate for our Suzuki Swift. An excess may apply if there is damage or theft.', INITIAL_SUGGESTIONS); return;
      }
      if (stage === 'idle' && /weekend|weekly|special|package|discount/i.test(msg)) {
        reply('We quote our Suzuki Swift at the standard Bds$120/day, counted in 24-hour periods from your exact pick-up time to your exact return time. Tell me those dates and times and I\'ll show the calculation.', INITIAL_SUGGESTIONS); return;
      }
      if (stage === 'idle' && /tell me about the car|about the car|what car|which car|daily rate|what.*rate/i.test(msg)) {
        reply('Our car is a Suzuki Swift — automatic, air-conditioned, seats five — at Bds$120/day. We recommend a 2-day minimum, but 1-day bookings are welcome. What pick-up and return dates and times do you need? (e.g. Dec 20 at 9am to Dec 22 at 9am)', ['Book the Suzuki Swift', 'Start over']); return;
      }
      if (stage === 'idle' && parseChatDates(msg).length >= 1) { await handleDates(parseChatDates(msg), reply, parseChatTimes(msg)); return; }
      if (stage === 'idle' && /book|need a car|rent/i.test(msg) && !/rate|price|tell me/i.test(msg)) {
        const dates = parseChatDates(msg);
        if (dates.length >= 1) { await handleDates(dates, reply, parseChatTimes(msg)); return; }
        setStage('dates');
        reply('Our Suzuki Swift is Bds$120/day — we recommend a 2-day minimum, but 1-day bookings are welcome. What are your pick-up and return dates and times? (e.g. Dec 20 at 9am to Dec 22 at 9am)', ['Start over']);
        return;
      }
      if (stage === 'dates') { await handleDates(parseChatDates(msg), reply, parseChatTimes(msg)); return; }
      if (stage === 'times') {
        const times = [...msg.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/gi)]
          .map(m => { let h = Number(m[1]); if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12; if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0; return `${String(h).padStart(2,'0')}:${m[2] || '00'}`; })
          .filter(t => Number(t.slice(0,2)) < 24);
        const next = { ...draft, pickupTime: times[0] || draft.pickupTime, returnTime: times[1] || draft.returnTime };
        setDraft(next); setStage('location');
        const qDays = rentalDays(draft.pickupDate, draft.returnDate, next.pickupTime, next.returnTime);
        const qHours = (new Date(`${draft.returnDate}T${next.returnTime}`).getTime() - new Date(`${draft.pickupDate}T${next.pickupTime}`).getTime()) / 3600000;
        reply(`Pick-up ${draft.pickupDate} ${next.pickupTime}, return ${draft.returnDate} ${next.returnTime}. That's ${qHours} hours ÷ 24 = ${qDays} day(s) × Bds$120 = Bds$${qDays * 120} total. Where should we meet you for pick-up?`, ['Airport', 'Bridgetown', 'Start over']);
        return;
      }
      if (stage === 'location') {
        if (msg.length < 3) { reply('Where should we meet you for pick-up?'); return; }
        setDraft({ ...draft, pickupLocation: msg }); setStage('name');
        reply('What name is the booking under?'); return;
      }
      if (stage === 'name') {
        if (msg.length < 2) { reply('What name is the booking under?'); return; }
        setDraft({ ...draft, name: msg }); setStage('email');
        reply('And your email for the confirmation?'); return;
      }
      if (stage === 'email') {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(msg)) { reply("That email doesn't look right — what email should we use?"); return; }
        setDraft({ ...draft, email: msg }); setStage('phone');
        reply('And a phone / WhatsApp number we can reach you on?'); return;
      }
      if (stage === 'phone') {
        if (msg.replace(/\D/g, '').length < 7) { reply('What phone number can we reach you on?'); return; }
        const next = { ...draft, phone: msg }; setDraft(next); setStage('confirm');
        const days = rentalDays(next.pickupDate, next.returnDate, next.pickupTime, next.returnTime);
        const hours = (new Date(`${next.returnDate}T${next.returnTime}`).getTime() - new Date(`${next.pickupDate}T${next.pickupTime}`).getTime()) / 3600000;
        reply(`Here's your booking: Suzuki Swift, ${next.pickupDate} ${next.pickupTime} to ${next.returnDate} ${next.returnTime}, pick-up ${next.pickupLocation}. That's ${hours} hours, counted in 24-hour periods = ${days} day(s) × Bds$120 = Bds$${days * 120} total. Name ${next.name}, ${next.email}, ${next.phone}. Reply "confirm" to continue to the licence step — nothing is booked until that is done.`, ['Confirm', 'Start over']);
        return;
      }
      if (stage === 'confirm') {
        if (/^(yes|confirm|book it|ok|okay|sure)/i.test(msg)) {
          setStage('done');
          try { localStorage.setItem('donrental_chat_draft', JSON.stringify(draft)); } catch { /* ignore */ }
          reply('Taking you to the booking form with your dates filled in — snap your licence there to finish. Your booking is only confirmed once that step is submitted.', ['Start over']);
          window.setTimeout(() => { window.location.href = `/book?pickup=${draft.pickupDate}&return=${draft.returnDate}&vehicle=v1`; }, 1200);
        } else reply('No problem — type "start over" to change anything, or "confirm" to continue.', ['Confirm', 'Start over']);
        return;
      }
      if (stage === 'done') { reply('That booking is with the form now. Type "start over" for a new one.', ['Start over']); return; }
    } catch {
      reply('Sorry, I could not check that just now. Please try again.', ['Start over']);
      return;
    } finally {
      if (staged) setIsLoading(false);
    }

    try {
      const { response, bookingRef, sessionId: verifiedSessionId } = await api.chat(msg, sessionId);
      if (verifiedSessionId && verifiedSessionId !== sessionId) {
        setSessionId(verifiedSessionId);
      }
      const { clean, suggestions, availableDates } = parseAgentResponse(response);
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: clean.replace(/Standard Rental Car/gi, 'Suzuki Swift'),
        timestamp: new Date(),
        suggestions,
        availableDates: availableDates.length ? availableDates : undefined,
      }]);
      if (bookingRef) {
        console.log('Booking created:', bookingRef);
      }
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', content: 'Sorry, something went wrong. Please try again.', timestamp: new Date(), suggestions: INITIAL_SUGGESTIONS }]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  // Get suggestions from the last assistant message
  const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant');
  const activeSuggestions = lastAssistant?.suggestions || [];
  const activeDates = lastAssistant?.availableDates || [];

  return (
    <div className={`chat-widget ${isOpen ? 'open' : ''}`}>
      <button
        className="chat-toggle"
        onClick={() => setIsOpen(!isOpen)}
        aria-label={isOpen ? 'Close chat' : 'Open chat'}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          {isOpen ? (
            <path d="M18 6L6 18M6 6l12 12" />
          ) : (
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          )}
        </svg>
        {!isOpen && <span>Chat</span>}
              </button>

      <div className="chat-window">
        <div className="chat-header">
          <h3>Chat with Don's Rental</h3><span style={{ fontSize: '0.75rem', opacity: 0.85 }}>{STAGE_LABELS[stage]}</span>
          <button className="chat-close" onClick={() => setIsOpen(false)} aria-label="Close chat">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="chat-messages">
          {messages.map((msg, i) => (
            <div key={i} className={`chat-message ${msg.role}`}>
              <div className="message-bubble">
                {msg.content && <p>{msg.content}</p>}
                {msg.availableDates && msg.availableDates.length > 0 && (
                  <div className="chat-date-slots">
                    <p className="date-slots-label">Available dates:</p>
                    {msg.availableDates.map((slot, j) => (
                      <button
                        key={j}
                        className="date-slot-chip"
                        onClick={() => sendMessage(`I'll take ${slot.label}`)}
                      >
                        <span className="date-slot-icon">📅</span>
                        <span className="date-slot-text">{slot.label}</span>
                      </button>
                    ))}
                  </div>
                )}
                <span className="message-time">{msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
            </div>
          ))}
          {isLoading && (
            <div className="chat-message assistant">
              <div className="message-bubble">
                <div className="typing-indicator" role="status" aria-live="polite" aria-label="Assistant is typing">
                  <span aria-hidden="true"></span><span aria-hidden="true"></span><span aria-hidden="true"></span>
                </div>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
        {activeDates.length > 0 && !isLoading && (
          <div className="chat-date-slots-inline">
            {activeDates.map((slot, i) => (
              <button
                key={i}
                className="date-slot-chip"
                onClick={() => sendMessage(`I'll take ${slot.label}`)}
              >
                <span className="date-slot-icon">📅</span>
                <span className="date-slot-text">{slot.label}</span>
              </button>
            ))}
          </div>
        )}
        {activeSuggestions.length > 0 && !isLoading && (
          <div className="chat-suggestions">
            {activeSuggestions.map((s, i) => (
              <button key={i} className="suggestion-chip" onClick={() => sendMessage(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        <div className="chat-input-area">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type your message..."
            rows={1}
            disabled={isLoading}
            className="chat-input"
          />
          <button
            className="chat-send"
            onClick={() => sendMessage()}
            disabled={!input.trim() || isLoading}
            aria-label="Send message"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
