import { useState, useEffect, useRef, useCallback } from 'react';
import { useGSAP } from '@gsap/react';
import { gsap } from 'gsap';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../services/api';
import { formatBarbadosDate, parseISODate } from '../lib/booking';

interface CalendarDay {
  date: Date;
  day: number;
  isCurrentMonth: boolean;
  isPast: boolean;
  isAvailable: boolean;
  isToday: boolean;
}

interface AvailabilityCalendarProps {
  onDateSelect: (date: string) => void;
  onRangeSelect?: (start: string, end: string) => void;
  selectedPickup?: string;
  selectedReturn?: string;
  onClear?: () => void;
  // Issue #58: booked dates are per vehicle. The shared calendar is
  // filtered to the selected vehicle so another car's bookings do
  // not block this one; no customer details are ever shown.
  vehicleId?: string;
  vehicleName?: string;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toDateStr(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function AvailabilityCalendar({
  onDateSelect,
  onRangeSelect,
  selectedPickup,
  selectedReturn,
  onClear,
  vehicleId,
  vehicleName,
}: AvailabilityCalendarProps) {
  const [currentMonth, setCurrentMonth] = useState(() => parseISODate(selectedPickup) || new Date());
  const [bookedDates, setBookedDates] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [slideDirection, setSlideDirection] = useState<'left' | 'right' | null>(null);
  const [rangeStart, setRangeStart] = useState<string | null>(null);
  const [rangeEnd, setRangeEnd] = useState<string | null>(null);
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const gridRef = useRef<HTMLDivElement>(null);
  const monthLabelRef = useRef<HTMLHeadingElement>(null);
  const touchStartX = useRef(0);
  const dragMoved = useRef(false);
  // Range tap state: pointerdown fires before click, so remember whether
  // this tap started a new range (wait for the return tap) or completes a
  // pending one (second tap — same date again means a one-day rental).
  const tapStartedRange = useRef(false);
  const tapCompletesRange = useRef(false);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Fetch availability for current month. Each request is aborted when
  // the month changes and hard-times-out in the API layer, so loading
  // always resolves and a stale month response can never overwrite the
  // month now on screen.
  useEffect(() => {
    const controller = new AbortController();
    const fetchAvailability = async () => {
      setLoading(true);
      setAvailabilityError('');
      try {
        const year = currentMonth.getFullYear();
        const month = currentMonth.getMonth();
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);

        const data = await api.checkAvailabilityBatch(
          toDateStr(firstDay),
          toDateStr(lastDay),
          controller.signal,
          vehicleId,
        );
        if (!controller.signal.aborted) {
          setBookedDates(new Set(data.bookedDates || []));
        }
      } catch {
        if (!controller.signal.aborted) {
          // Calendar still works; say plainly that booked dates may be
          // missing instead of leaving a spinner running.
          setBookedDates(new Set());
          setAvailabilityError('Could not load booked dates — availability will be confirmed when you choose your dates.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    fetchAvailability();
    return () => controller.abort();
  }, [currentMonth, vehicleId]);

  // GSAP month transition
  useGSAP(() => {
    if (!gridRef.current || !slideDirection) return;

    const startX = slideDirection === 'left' ? 30 : -30;
    gsap.fromTo(gridRef.current,
      { opacity: 0, x: startX },
      { opacity: 1, x: 0, duration: 0.3, ease: 'power2.out' }
    );
    if (monthLabelRef.current) {
      gsap.fromTo(monthLabelRef.current,
        { opacity: 0, y: -8 },
        { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out', delay: 0.05 }
      );
    }
  }, { dependencies: [slideDirection, currentMonth] });

  const getDaysInMonth = useCallback((): CalendarDay[] => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startPadding = firstDay.getDay();

    const now = new Date();
    now.setHours(0, 0, 0, 0);

    const days: CalendarDay[] = [];

    // Previous month padding
    const prevMonth = new Date(year, month, 0);
    for (let i = startPadding - 1; i >= 0; i--) {
      const d = new Date(year, month - 1, prevMonth.getDate() - i);
      days.push({
        date: d,
        day: prevMonth.getDate() - i,
        isCurrentMonth: false,
        isPast: d < now,
        isAvailable: false,
        isToday: false,
      });
    }

    // Current month
    for (let d = 1; d <= lastDay.getDate(); d++) {
      const date = new Date(year, month, d);
      const dateStr = toDateStr(date);
      days.push({
        date,
        day: d,
        isCurrentMonth: true,
        isPast: date < now,
        isAvailable: !bookedDates.has(dateStr) && date >= now,
        isToday: date.getTime() === now.getTime(),
      });
    }

    // Next month padding
    const remaining = 42 - days.length;
    for (let d = 1; d <= remaining; d++) {
      const date = new Date(year, month + 1, d);
      days.push({
        date,
        day: d,
        isCurrentMonth: false,
        isPast: false,
        isAvailable: false,
        isToday: false,
      });
    }

    return days;
  }, [currentMonth, bookedDates]);

  const days = getDaysInMonth();
  const monthName = currentMonth.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  const canSelect = (day: CalendarDay) => day.isCurrentMonth && !day.isPast && day.isAvailable;

  const commitRange = (start: string, end: string) => {
    if (!onRangeSelect) {
      onDateSelect(start);
      return;
    }
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    const ordered = s <= e ? [start, end] : [end, start];
    onRangeSelect(ordered[0], ordered[1]);
  };

  const handleDayPointerDown = (day: CalendarDay) => {
    if (!canSelect(day)) return;
    dragMoved.current = false;
    tapStartedRange.current = false;
    tapCompletesRange.current = false;
    if (onRangeSelect && rangeStart && !rangeEnd) {
      // A pickup date is already pending: this tap picks the return date
      // (the same date again = one-day rental). Don't overwrite the start.
      tapCompletesRange.current = true;
      return;
    }
    tapStartedRange.current = Boolean(onRangeSelect);
    setIsDragging(true);
    setRangeStart(toDateStr(day.date));
    setRangeEnd(null);
  };

  const handleDayPointerEnter = (day: CalendarDay) => {
    if (isDragging && rangeStart && canSelect(day)) {
      dragMoved.current = true;
      setRangeEnd(toDateStr(day.date));
    }
    if (!isDragging) {
      setHoverDate(toDateStr(day.date));
    }
  };

  const handlePointerUp = () => {
    if (!isDragging) return;
    setIsDragging(false);
    setHoverDate(null);
    if (rangeStart && rangeEnd && dragMoved.current) {
      // Dragged range — including dragging back onto the start date,
      // which is a one-day rental.
      commitRange(rangeStart, rangeEnd);
      setRangeStart(null);
      setRangeEnd(null);
    } else if (rangeStart && !dragMoved.current && !onRangeSelect) {
      onDateSelect(rangeStart);
    }
    // Plain tap with onRangeSelect: keep rangeStart pending and let the
    // click handler decide (start waiting vs. complete the range).
  };

  const handleClick = (day: CalendarDay) => {
    if (!canSelect(day) || dragMoved.current) return;

    if (onRangeSelect) {
      const dateStr = toDateStr(day.date);
      if (tapCompletesRange.current && rangeStart) {
        // Second tap completes the range; same date again = one day.
        tapCompletesRange.current = false;
        commitRange(rangeStart, dateStr);
        setRangeStart(null);
        setRangeEnd(null);
      } else if (tapStartedRange.current) {
        // First tap only sets the pickup date (done on pointerdown);
        // wait for the return-date tap.
        tapStartedRange.current = false;
      } else if (!rangeStart || rangeEnd) {
        // Keyboard activation (no pointerdown): start a new range.
        setRangeStart(dateStr);
        setRangeEnd(null);
      } else {
        // Keyboard activation completing a pending range.
        commitRange(rangeStart, dateStr);
        setRangeStart(null);
        setRangeEnd(null);
      }
    } else {
      onDateSelect(toDateStr(day.date));
    }
  };

  const clearSelection = () => {
    setRangeStart(null);
    setRangeEnd(null);
    setHoverDate(null);
    onClear?.();
  };

  // Effective range: props (pre-filled) or internal selection
  const effStart = rangeStart || selectedPickup || '';
  const effEnd = rangeStart ? rangeEnd || '' : selectedReturn || '';
  const previewEnd = isDragging ? rangeEnd : hoverDate && effStart && !effEnd ? hoverDate : null;
  const previewEndEff = previewEnd || effEnd;

  const isInRange = (day: CalendarDay): boolean => {
    if (!effStart || !effEnd || !day.isCurrentMonth) return false;
    const d = day.date.getTime();
    const s = new Date(effStart).getTime();
    const e = new Date(effEnd).getTime();
    return d > Math.min(s, e) && d < Math.max(s, e);
  };

  const isPreviewRange = (day: CalendarDay): boolean => {
    if (!effStart || !previewEndEff || !day.isCurrentMonth) return false;
    const d = day.date.getTime();
    const s = new Date(effStart).getTime();
    const e = new Date(previewEndEff).getTime();
    return d > Math.min(s, e) && d < Math.max(s, e);
  };

  const isSelected = (day: CalendarDay): boolean => {
    if (!day.isCurrentMonth) return false;
    const dateStr = toDateStr(day.date);
    return dateStr === effStart || dateStr === effEnd;
  };

  const isPickup = (day: CalendarDay): boolean => {
    if (!day.isCurrentMonth || !effStart) return false;
    return toDateStr(day.date) === effStart;
  };

  const isReturn = (day: CalendarDay): boolean => {
    if (!day.isCurrentMonth || !effEnd) return false;
    return toDateStr(day.date) === effEnd;
  };

  const goToPrevMonth = () => {
    setSlideDirection('right');
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1));
  };

  const goToNextMonth = () => {
    setSlideDirection('left');
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1));
  };

  // Touch handling: swipe for month nav + drag for range selection
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isDragging || !rangeStart) return;
    e.preventDefault();
    const touch = e.touches[0];
    const el = document.elementFromPoint(touch.clientX, touch.clientY);
    if (el) {
      const dayBtn = el.closest('.calendar-day') as HTMLElement | null;
      if (dayBtn && dayBtn.dataset.date) {
        const day = days.find(d => toDateStr(d.date) === dayBtn.dataset.date);
        if (day && canSelect(day)) {
          dragMoved.current = true;
          setRangeEnd(toDateStr(day.date));
        }
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const diff = touchStartX.current - e.changedTouches[0].clientX;
    if (isDragging) {
      handlePointerUp();
    } else if (Math.abs(diff) > 50) {
      if (diff > 0) goToNextMonth();
      else goToPrevMonth();
    }
  };

  const hasSelection = Boolean(effStart || effEnd || rangeStart);

  return (
    <div
      className="calendar"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onPointerUp={handlePointerUp}
      onMouseLeave={() => {
        if (isDragging) handlePointerUp();
        else setHoverDate(null);
      }}
      style={{ userSelect: 'none', touchAction: 'pan-y' }}
    >
      {/* Header with month nav + selection hint */}
      <div className="calendar-header">
        <button className="calendar-nav-btn" onClick={goToPrevMonth} aria-label="Previous month">
          <ChevronLeft size={20} />
        </button>
        <div className="calendar-month-picker">
          <label className="sr-only" htmlFor="calendar-month">Month</label>
          <select id="calendar-month" value={currentMonth.getMonth()} onChange={(e) => setCurrentMonth(new Date(currentMonth.getFullYear(), Number(e.target.value), 1))}>
            {Array.from({ length: 12 }, (_, m) => <option key={m} value={m}>{new Date(2000, m, 1).toLocaleDateString('en-GB', { month: 'long' })}</option>)}
          </select>
          <label className="sr-only" htmlFor="calendar-year">Year</label>
          <select id="calendar-year" value={currentMonth.getFullYear()} onChange={(e) => setCurrentMonth(new Date(Number(e.target.value), currentMonth.getMonth(), 1))}>
            {Array.from({ length: 4 }, (_, i) => new Date().getFullYear() + i).map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <h3 className="calendar-month-label" ref={monthLabelRef}>
          {monthName}
          {effStart && (
            <span className="calendar-selection-hint">
              {effStart && effEnd ? (
                <>Selected: {formatBarbadosDate(effStart)} → {formatBarbadosDate(effEnd)}</>
              ) : (
                <>Pick return date — tap same date for 1 day, or drag</>
              )}
            </span>
          )}
        </h3>
        <button className="calendar-nav-btn" onClick={goToNextMonth} aria-label="Next month">
          <ChevronRight size={20} />
        </button>
      </div>

      {/* Day headers + legend */}
      <div className="calendar-day-headers">
        {DAY_LABELS.map((d) => (
          <div key={d} className="calendar-day-label">{d}</div>
        ))}
      </div>

      {/* Days grid */}
      <div className="calendar-grid" ref={gridRef}>
        {days.map((day, i) => {
          const selected = isSelected(day);
          const inRange = isInRange(day);
          const inPreview = isPreviewRange(day);
          const pickup = isPickup(day);
          const ret = isReturn(day);

          const className = [
            'calendar-day',
            !day.isCurrentMonth && 'other-month',
            day.isPast && 'past',
            day.isToday && 'today',
            day.isAvailable && day.isCurrentMonth && !day.isPast && 'available',
            !day.isAvailable && day.isCurrentMonth && !day.isPast && 'booked',
            selected && 'selected',
            (inRange || inPreview) && 'in-range',
            pickup && 'range-start',
            ret && 'range-end',
          ].filter(Boolean).join(' ');

          return (
            <button
              key={i}
              className={className}
              data-date={toDateStr(day.date)}
              onPointerDown={(e) => {
                e.preventDefault();
                handleDayPointerDown(day);
              }}
              onPointerEnter={() => handleDayPointerEnter(day)}
              onClick={() => handleClick(day)}
              disabled={!canSelect(day)}
              aria-label={`${day.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} — ${!day.isCurrentMonth ? 'Outside this month' : day.isAvailable ? 'Available' : day.isPast ? 'Past' : 'Booked'}`}
              aria-selected={toDateStr(day.date) === selectedPickup || toDateStr(day.date) === selectedReturn}
            >
              <span className="calendar-day-number">{day.day}</span>
            </button>
          );
        })}
      </div>

      {vehicleName && (
        <p className="calendar-vehicle-label">
          Showing booked dates for <strong>{vehicleName}</strong> only.
        </p>
      )}

      {/* Legend + actions */}
      <div className="calendar-legend">
        <span className="calendar-legend-item">
          <span className="calendar-legend-dot available" />
          Available
        </span>
        <span className="calendar-legend-item">
          <span className="calendar-legend-dot booked" />
          Booked
        </span>
        {hasSelection && (
          <span className="calendar-legend-item">
            <span className="calendar-legend-dot selected" />
            Selected
          </span>
        )}
        {onRangeSelect && !hasSelection && (
          <span className="calendar-legend-item calendar-legend-hint">Tap pickup + return dates (same date = 1 day), or drag</span>
        )}
        {hasSelection && (
          <button className="calendar-clear-btn" onClick={clearSelection}>
            Clear
          </button>
        )}
      </div>

      {loading ? (
        <div className="calendar-loading" role="status" aria-live="polite">Checking availability...</div>
      ) : availabilityError ? (
        <div className="calendar-loading" role="status" aria-live="polite">{availabilityError}</div>
      ) : null}
    </div>
  );
}
