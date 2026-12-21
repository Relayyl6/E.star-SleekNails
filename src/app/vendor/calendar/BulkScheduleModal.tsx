'use client';

import { useState, useMemo } from 'react';
import { toast } from 'sonner';
import {
  FiCalendar,
  FiChevronLeft,
  FiChevronRight,
  FiClock,
  FiLock,
  FiUnlock,
  FiX,
  FiPlus,
  FiCheck,
  FiShield,
  FiTrash2,
} from 'react-icons/fi';
import { BUFFER_6PM_SLOT, STANDARD_SLOTS, normalizeTimeSlot } from '@/lib/timeSlots';

const ALL_PRESET_SLOTS = [...STANDARD_SLOTS, BUFFER_6PM_SLOT] as const;

interface BulkScheduleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  todayStr: string;
  initialMonth?: Date;
  initialAction?: 'lock' | 'unlock';
  bookingsByDate: Record<string, any[]>;
}

function pad2(n: number) {
  return n.toString().padStart(2, '0');
}

function toDateStr(year: number, monthIndex: number, day: number) {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

function formatShortDate(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function shortSlotLabel(slot: string) {
  const match = slot.match(/^0?(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return slot;
  const [, h, m, ampm] = match;
  return m === '00' ? `${h}${ampm.toLowerCase()[0]}` : `${h}:${m}${ampm.toLowerCase()[0]}`;
}

function expandDateRange(startStr: string, endStr: string, minDateStr: string): string[] {
  const [a, b] = startStr <= endStr ? [startStr, endStr] : [endStr, startStr];
  const [sy, sm, sd] = a.split('-').map(Number);
  const [ey, em, ed] = b.split('-').map(Number);
  const cur = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  const out: string[] = [];

  // Safety cap at 180 days per range drag
  let guard = 0;
  while (cur <= end && guard < 180) {
    const str = toDateStr(cur.getFullYear(), cur.getMonth(), cur.getDate());
    if (str >= minDateStr) out.push(str);
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return out;
}

export default function BulkScheduleModal({
  isOpen,
  onClose,
  onSuccess,
  todayStr,
  initialMonth,
  initialAction = 'lock',
  bookingsByDate,
}: BulkScheduleModalProps) {
  const [actionMode, setActionMode] = useState<'lock' | 'unlock'>(initialAction);
  const [selectionMode, setSelectionMode] = useState<'multi' | 'range'>('range');
  const [miniMonth, setMiniMonth] = useState<Date>(() => {
    const base = initialMonth || new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });

  // Selected dates stored as a sorted array of YYYY-MM-DD strings
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null);

  // Time selection
  const [allDaySlots, setAllDaySlots] = useState<boolean>(true);
  const [defaultTimes, setDefaultTimes] = useState<string[]>([...STANDARD_SLOTS]);
  const [customTimeInput, setCustomTimeInput] = useState<string>('');
  const [customSlotsPool, setCustomSlotsPool] = useState<string[]>([]);

  // Per-date overrides (when user wants different times on different selected dates)
  const [customizePerDate, setCustomizePerDate] = useState<boolean>(false);
  const [perDateTimes, setPerDateTimes] = useState<Record<string, string[]>>({});

  // Optional note when locking
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const availableSlotOptions = useMemo(() => {
    const set = new Set<string>([...ALL_PRESET_SLOTS, ...customSlotsPool]);
    return Array.from(set);
  }, [customSlotsPool]);

  const effectiveDefaultTimes = useMemo(() => {
    if (allDaySlots) {
      return actionMode === 'unlock'
        ? [...ALL_PRESET_SLOTS, ...customSlotsPool]
        : [...STANDARD_SLOTS, ...customSlotsPool];
    }
    return defaultTimes;
  }, [allDaySlots, actionMode, defaultTimes, customSlotsPool]);

  const selectedDateSet = useMemo(() => new Set(selectedDates), [selectedDates]);

  const year = miniMonth.getFullYear();
  const month = miniMonth.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayIndex = new Date(year, month, 1).getDay();

  const updateSelectedDates = (updater: (prev: string[]) => string[]) => {
    setSelectedDates(prev => {
      const next = Array.from(new Set(updater(prev))).sort();
      return next;
    });
  };

  const handleDayClick = (dateStr: string) => {
    if (actionMode === 'lock' && dateStr < todayStr) return;

    if (selectionMode === 'multi') {
      setRangeAnchor(null);
      updateSelectedDates(prev =>
        prev.includes(dateStr) ? prev.filter(d => d !== dateStr) : [...prev, dateStr]
      );
      return;
    }

    // Range mode
    if (!rangeAnchor) {
      setRangeAnchor(dateStr);
      updateSelectedDates(prev => (prev.includes(dateStr) ? prev : [...prev, dateStr]));
    } else {
      const minDate = actionMode === 'lock' ? todayStr : '0000-01-01';
      const rangeDates = expandDateRange(rangeAnchor, dateStr, minDate);
      updateSelectedDates(prev => [...prev, ...rangeDates]);
      setRangeAnchor(null);
    }
  };

  const handleQuickSelectMonth = (filter: 'all' | 'weekdays' | 'weekends') => {
    setRangeAnchor(null);
    const minDate = actionMode === 'lock' ? todayStr : '0000-01-01';
    const picked: string[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const str = toDateStr(year, month, d);
      if (str < minDate) continue;
      const dow = new Date(year, month, d).getDay(); // 0=Sun, 6=Sat
      if (filter === 'weekdays' && (dow === 0 || dow === 6)) continue;
      if (filter === 'weekends' && dow !== 0 && dow !== 6) continue;
      picked.push(str);
    }
    updateSelectedDates(prev => [...prev, ...picked]);
  };

  const handleClearDates = () => {
    setSelectedDates([]);
    setRangeAnchor(null);
    setPerDateTimes({});
  };

  const toggleDefaultTime = (slot: string) => {
    setAllDaySlots(false);
    setDefaultTimes(prev =>
      prev.includes(slot) ? prev.filter(t => t !== slot) : [...prev, slot]
    );
  };

  const handleAddCustomTime = () => {
    const normalized = normalizeTimeSlot(customTimeInput);
    if (!normalized) {
      toast.error('Enter a valid time like 10:30 AM or 04:00 PM');
      return;
    }
    if (!customSlotsPool.includes(normalized) && !(ALL_PRESET_SLOTS as readonly string[]).includes(normalized)) {
      setCustomSlotsPool(prev => [...prev, normalized]);
    }
    if (!defaultTimes.includes(normalized)) {
      setDefaultTimes(prev => [...prev, normalized]);
    }
    setAllDaySlots(false);
    setCustomTimeInput('');
  };

  const getTimesForDate = (dateStr: string): string[] => {
    if (customizePerDate && perDateTimes[dateStr]) {
      return perDateTimes[dateStr];
    }
    return effectiveDefaultTimes;
  };

  const togglePerDateTime = (dateStr: string, slot: string) => {
    setPerDateTimes(prev => {
      const current = prev[dateStr] ?? [...effectiveDefaultTimes];
      const next = current.includes(slot)
        ? current.filter(t => t !== slot)
        : [...current, slot];
      return { ...prev, [dateStr]: next };
    });
  };

  const setPerDateAll = (dateStr: string) => {
    setPerDateTimes(prev => ({
      ...prev,
      [dateStr]: actionMode === 'unlock'
        ? [...ALL_PRESET_SLOTS, ...customSlotsPool]
        : [...STANDARD_SLOTS, ...customSlotsPool],
    }));
  };

  const removeSelectedDate = (dateStr: string) => {
    setSelectedDates(prev => prev.filter(d => d !== dateStr));
    setPerDateTimes(prev => {
      const copy = { ...prev };
      delete copy[dateStr];
      return copy;
    });
  };

  const computedEntries = useMemo(() => {
    return selectedDates
      .map(date => ({
        date,
        times: Array.from(new Set(getTimesForDate(date))),
      }))
      .filter(e => e.times.length > 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDates, customizePerDate, perDateTimes, effectiveDefaultTimes]);

  const totalSlotCount = useMemo(
    () => computedEntries.reduce((sum, e) => sum + e.times.length, 0),
    [computedEntries]
  );

  const handleSubmit = async () => {
    if (computedEntries.length === 0 || totalSlotCount === 0) {
      toast.error('Select at least one date and one time slot.');
      return;
    }

    setIsSubmitting(true);
    const toastId = toast.loading(
      actionMode === 'lock'
        ? `Locking ${totalSlotCount} slot(s) across ${computedEntries.length} date(s)...`
        : `Unlocking slots across ${computedEntries.length} date(s)...`
    );

    try {
      const res = await fetch('/api/vendor/calendar', {
        method: actionMode === 'lock' ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          actionMode === 'lock'
            ? { entries: computedEntries, notes: notes.trim() || 'Blocked by studio' }
            : { entries: computedEntries, onlyBlocked: true }
        ),
      });

      const data = await res.json();
      if (res.ok) {
        toast.success(data.message || 'Calendar updated!', { id: toastId, duration: 6000 });
        onSuccess();
        onClose();
      } else {
        toast.error(data.error || 'Operation failed', { id: toastId });
      }
    } catch (err) {
      console.error(err);
      toast.error('Network error updating schedule', { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const isLock = actionMode === 'lock';

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Top Header */}
        <div className="p-5 sm:p-6 border-b border-gray-100 flex items-start justify-between gap-4 bg-white shrink-0">
          <div>
            <h3 className="font-serif text-xl sm:text-2xl font-bold text-[#1A1414] flex items-center gap-2">
              <FiCalendar className="text-gray-500" size={20} />
              Bulk Lock & Unlock Schedule
            </h3>
            <p className="text-xs text-gray-500 mt-1">
              Select date ranges (e.g. Jan 3–31) or pick individual days across weeks, and choose which times to lock or unlock.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-black hover:bg-gray-100 rounded-full transition-colors shrink-0"
          >
            <FiX size={20} />
          </button>
        </div>

        {/* Action Mode Switcher (Lock vs Unlock) */}
        <div className="px-5 sm:px-6 pt-4 shrink-0">
          <div className="grid grid-cols-2 gap-2 p-1 bg-gray-100 rounded-2xl">
            <button
              type="button"
              onClick={() => {
                setActionMode('lock');
                setRangeAnchor(null);
              }}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                isLock
                  ? 'bg-[#1A1414] text-white shadow-sm'
                  : 'text-gray-600 hover:text-black'
              }`}
            >
              <FiLock size={13} />
              Lock Dates & Times
            </button>
            <button
              type="button"
              onClick={() => {
                setActionMode('unlock');
                setRangeAnchor(null);
              }}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                !isLock
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-gray-600 hover:text-black'
              }`}
            >
              <FiUnlock size={13} />
              Unlock Dates & Times
            </button>
          </div>
        </div>

        {/* Scrollable 2-Column Body */}
        <div className="p-5 sm:p-6 overflow-y-auto flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: Aesthetic Mini Calendar (7 cols) */}
          <div className="lg:col-span-7 bg-gray-50/70 border border-gray-200/80 rounded-2xl p-4 sm:p-5">
            {/* Selection Mode + Month Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMiniMonth(new Date(year, month - 1, 1))}
                  className="w-8 h-8 rounded-full bg-white border border-gray-200 flex items-center justify-center hover:bg-gray-100 text-[#1A1414] transition-colors"
                  title="Previous Month"
                >
                  <FiChevronLeft size={16} />
                </button>
                <span className="font-serif text-base sm:text-lg font-bold text-[#1A1414] min-w-[135px] text-center">
                  {miniMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                </span>
                <button
                  type="button"
                  onClick={() => setMiniMonth(new Date(year, month + 1, 1))}
                  className="w-8 h-8 rounded-full bg-white border border-gray-200 flex items-center justify-center hover:bg-gray-100 text-[#1A1414] transition-colors"
                  title="Next Month"
                >
                  <FiChevronRight size={16} />
                </button>
              </div>

              {/* Pick Days vs Date Range Switcher */}
              <div className="flex items-center p-0.5 bg-white border border-gray-200 rounded-xl text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode('range');
                    setRangeAnchor(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg transition-colors ${
                    selectionMode === 'range'
                      ? 'bg-[#1A1414] text-white'
                      : 'text-gray-500 hover:text-black'
                  }`}
                >
                  Date Range
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode('multi');
                    setRangeAnchor(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg transition-colors ${
                    selectionMode === 'multi'
                      ? 'bg-[#1A1414] text-white'
                      : 'text-gray-500 hover:text-black'
                  }`}
                >
                  Pick Days
                </button>
              </div>
            </div>

            {/* Range helper prompt */}
            <div className="mb-3 px-3 py-2 rounded-xl bg-white border border-gray-200/80 text-[11px] text-gray-600 flex items-center justify-between gap-2">
              {selectionMode === 'range' ? (
                rangeAnchor ? (
                  <span className="font-semibold text-amber-700">
                    Start: <strong>{formatShortDate(rangeAnchor)}</strong> — now click an end date to select the range.
                  </span>
                ) : (
                  <span>
                    Click a <strong>start date</strong>, then an <strong>end date</strong>. Switch to <em>Pick Days</em> anytime to toggle individual dates.
                  </span>
                )
              ) : (
                <span>
                  Tap any days across any weeks or months to select/deselect them individually.
                </span>
              )}
            </div>

            {/* Weekday Header */}
            <div className="grid grid-cols-7 gap-1.5 mb-1.5">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
                <div
                  key={d}
                  className="text-center text-[10px] font-bold text-gray-400 uppercase tracking-wider py-1"
                >
                  {d}
                </div>
              ))}
            </div>

            {/* Mini Calendar Grid */}
            <div className="grid grid-cols-7 gap-1.5">
              {Array.from({ length: firstDayIndex }).map((_, idx) => (
                <div key={`empty-${idx}`} className="h-10 rounded-xl" />
              ))}

              {Array.from({ length: daysInMonth }).map((_, idx) => {
                const dayNum = idx + 1;
                const dateStr = toDateStr(year, month, dayNum);
                const isPast = dateStr < todayStr;
                const isDisabled = isLock && isPast;
                const isSelected = selectedDateSet.has(dateStr);
                const isAnchor = rangeAnchor === dateStr;
                const dayBookings = bookingsByDate[dateStr] || [];
                const hasBlocked = dayBookings.some(b => b.isBlocked);
                const hasClientBooking = dayBookings.some(b => !b.isBlocked);

                return (
                  <button
                    key={dateStr}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => handleDayClick(dateStr)}
                    className={`relative h-10 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center border ${
                      isDisabled
                        ? 'opacity-30 cursor-not-allowed bg-transparent border-transparent text-gray-400'
                        : isAnchor
                        ? 'bg-amber-500 text-white border-amber-600 ring-2 ring-amber-300 shadow-sm'
                        : isSelected
                        ? isLock
                          ? 'bg-[#1A1414] text-white border-[#1A1414] shadow-sm'
                          : 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-white text-[#1A1414] border-gray-200/90 hover:border-gray-400 cursor-pointer'
                    }`}
                  >
                    <span>{dayNum}</span>
                    {(hasBlocked || hasClientBooking) && !isDisabled && (
                      <span className="flex items-center gap-0.5 absolute bottom-1">
                        {hasBlocked && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isSelected ? 'bg-amber-300' : 'bg-amber-500'
                            }`}
                          />
                        )}
                        {hasClientBooking && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isSelected ? 'bg-blue-200' : 'bg-blue-500'
                            }`}
                          />
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Quick Select Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pt-3 border-t border-gray-200/80">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => handleQuickSelectMonth('all')}
                  className="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-gray-100 border border-gray-200 text-gray-700 rounded-lg transition-colors"
                >
                  + Whole Month
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickSelectMonth('weekdays')}
                  className="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-gray-100 border border-gray-200 text-gray-700 rounded-lg transition-colors"
                >
                  + Weekdays
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickSelectMonth('weekends')}
                  className="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-gray-100 border border-gray-200 text-gray-700 rounded-lg transition-colors"
                >
                  + Weekends
                </button>
              </div>
              {selectedDates.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearDates}
                  className="px-2.5 py-1 text-[11px] font-bold text-red-600 hover:bg-red-50 rounded-lg transition-colors flex items-center gap-1"
                >
                  <FiTrash2 size={11} /> Clear ({selectedDates.length})
                </button>
              )}
            </div>
          </div>

          {/* RIGHT: Time Slots & Per-Date Overrides (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            {/* Time Selection Box */}
            <div className="bg-white border border-gray-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
                  <FiClock size={13} />
                  Times to {isLock ? 'Lock' : 'Unlock'}
                </h4>
                <span className="text-[11px] font-semibold text-gray-400">
                  {selectedDates.length} day(s)
                </span>
              </div>

              {/* Full Day vs Specific Times */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setAllDaySlots(true)}
                  className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                    allDaySlots ? 'bg-white text-[#1A1414] shadow-sm' : 'text-gray-500 hover:text-black'
                  }`}
                >
                  Full Day (All Slots)
                </button>
                <button
                  type="button"
                  onClick={() => setAllDaySlots(false)}
                  className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                    !allDaySlots ? 'bg-white text-[#1A1414] shadow-sm' : 'text-gray-500 hover:text-black'
                  }`}
                >
                  Specific Times
                </button>
              </div>

              {/* Slot Pills */}
              <div className="flex flex-wrap gap-2 pt-1">
                {availableSlotOptions.map(slot => {
                  const active = allDaySlots
                    ? effectiveDefaultTimes.includes(slot)
                    : defaultTimes.includes(slot);
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => toggleDefaultTime(slot)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                        active
                          ? isLock
                            ? 'bg-[#1A1414] text-white border-[#1A1414]'
                            : 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-gray-50 text-gray-600 border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      {active && <FiCheck size={11} />}
                      {slot}
                    </button>
                  );
                })}
              </div>

              {/* Add Custom Time */}
              <div className="flex gap-1.5 pt-1">
                <input
                  type="text"
                  value={customTimeInput}
                  onChange={e => setCustomTimeInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomTime();
                    }
                  }}
                  placeholder="Add custom time (e.g. 10:30 AM)"
                  className="flex-1 px-3 py-1.5 rounded-xl border border-gray-200 text-xs focus:outline-none focus:border-black"
                />
                <button
                  type="button"
                  onClick={handleAddCustomTime}
                  className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors"
                >
                  <FiPlus size={12} /> Add
                </button>
              </div>
            </div>

            {/* Per-Date Separate Times Toggle */}
            {selectedDates.length > 0 && (
              <div className="bg-white border border-gray-200 rounded-2xl p-4 space-y-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-[#1A1414]">
                      Separate times per date
                    </p>
                    <p className="text-[11px] text-gray-500">
                      Override which slots apply to individual selected days
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={customizePerDate}
                    onChange={e => setCustomizePerDate(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="relative w-10 h-5 bg-gray-300 rounded-full shrink-0 peer peer-checked:bg-[#1A1414] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5" />
                </label>

                {customizePerDate && (
                  <div className="max-h-48 overflow-y-auto space-y-2 pt-2 border-t border-gray-100 pr-1">
                    {selectedDates.map(dateStr => {
                      const times = getTimesForDate(dateStr);
                      return (
                        <div
                          key={dateStr}
                          className="p-2.5 rounded-xl bg-gray-50 border border-gray-200/70 space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-[#1A1414]">
                              {formatShortDate(dateStr)}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setPerDateAll(dateStr)}
                                className="text-[10px] font-bold text-gray-500 hover:text-black underline"
                              >
                                All
                              </button>
                              <button
                                type="button"
                                onClick={() => removeSelectedDate(dateStr)}
                                className="text-gray-400 hover:text-red-600"
                                title="Remove date"
                              >
                                <FiX size={13} />
                              </button>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {availableSlotOptions.map(slot => {
                              const on = times.includes(slot);
                              return (
                                <button
                                  key={slot}
                                  type="button"
                                  onClick={() => togglePerDateTime(dateStr, slot)}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${
                                    on
                                      ? isLock
                                        ? 'bg-[#1A1414] text-white border-[#1A1414]'
                                        : 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300'
                                  }`}
                                >
                                  {shortSlotLabel(slot)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Notes (Lock Mode) OR Protection Info (Unlock Mode) */}
            {isLock ? (
              <div className="bg-white border border-gray-200 rounded-2xl p-4">
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 mb-1.5">
                  Lock Reason / Note <span className="normal-case font-normal text-gray-400">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="e.g. January Break, Studio Maintenance, Personal Days"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs focus:outline-none focus:border-black"
                />
                <p className="text-[11px] text-gray-400 mt-1.5">
                  Existing client bookings on selected days are automatically preserved and skipped.
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5">
                <FiShield className="text-emerald-600 shrink-0 mt-0.5" size={16} />
                <div>
                  <p className="font-bold">Client Bookings Protected</p>
                  <p className="text-[11px] text-emerald-800 mt-0.5 leading-relaxed">
                    Bulk unlock only removes <strong>locked/blocked slots</strong> and immediately re-opens them on the public site. Real website and offline client appointments are never deleted.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer CTA */}
        <div className="p-4 sm:p-5 border-t border-gray-100 bg-gray-50/80 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-gray-600 text-center sm:text-left">
            {computedEntries.length > 0 ? (
              <span>
                Ready to <strong>{isLock ? 'lock' : 'unlock'}</strong>{' '}
                <strong className="text-[#1A1414]">{totalSlotCount} slot(s)</strong> across{' '}
                <strong className="text-[#1A1414]">{computedEntries.length} date(s)</strong>
              </span>
            ) : (
              <span className="text-gray-400">Select dates on the mini calendar to begin.</span>
            )}
          </div>

          <div className="flex gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="flex-1 sm:flex-none px-5 py-2.5 text-xs font-bold text-gray-600 bg-white border border-gray-200 hover:bg-gray-100 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isSubmitting || computedEntries.length === 0 || totalSlotCount === 0}
              className={`flex-1 sm:flex-none px-6 py-2.5 text-xs font-bold text-white rounded-xl transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-40 ${
                isLock
                  ? 'bg-[#1A1414] hover:bg-black'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {isSubmitting ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : isLock ? (
                <>
                  <FiLock size={13} />
                  Lock {computedEntries.length > 0 ? `${totalSlotCount} Slot(s)` : 'Selected'}
                </>
              ) : (
                <>
                  <FiUnlock size={13} />
                  Unlock {computedEntries.length > 0 ? `${computedEntries.length} Day(s)` : 'Selected'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
