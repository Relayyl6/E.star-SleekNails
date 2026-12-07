export const STANDARD_SLOTS = ['09:00 AM', '12:00 PM', '03:00 PM', '05:00 PM'] as const;
export const BUFFER_6PM_SLOT = '06:00 PM';

/**
 * Normalizes any time string (e.g., "5pm", "5:00 pm", "17:00", "05:00 PM")
 * into canonical "HH:MM AM/PM" format.
 */
export function normalizeTimeSlot(input: string): string {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';

  const match = trimmed.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return trimmed.toUpperCase();

  let h = parseInt(match[1], 10);
  const m = match[2] ? parseInt(match[2], 10) : 0;
  let ampm = match[3] ? match[3].toUpperCase() : null;

  if (!ampm) {
    if (h >= 1 && h <= 8) ampm = 'PM';
    else if (h >= 9 && h <= 11) ampm = 'AM';
    else if (h === 12) ampm = 'PM';
    else if (h > 12 && h < 24) {
      h -= 12;
      ampm = 'PM';
    } else {
      if (h === 0) h = 12;
      ampm = 'AM';
    }
  } else {
    if (ampm === 'PM' && h > 12 && h < 24) {
      h -= 12;
    } else if (ampm === 'AM' && h === 0) {
      h = 12;
    }
  }

  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')} ${ampm}`;
}

export function isFivePmSlot(time: string): boolean {
  return normalizeTimeSlot(time) === '05:00 PM';
}

export function isSixPmSlot(time: string): boolean {
  return normalizeTimeSlot(time) === '06:00 PM';
}

export interface Buffer6PmConfig {
  bufferSlot6PmGlobal?: boolean;
  bufferSlot6PmDates?: Record<string, boolean>;
}

/**
 * Determines whether the 5:00 PM -> 6:00 PM swap is active for a given YYYY-MM-DD date.
 * Explicit per-date overrides take precedence over the global setting.
 */
export function isBuffer6PmActive(dateStr: string, config?: Buffer6PmConfig | null): boolean {
  if (!config) return false;
  const dateOverride = dateStr ? config.bufferSlot6PmDates?.[dateStr] : undefined;
  if (typeof dateOverride === 'boolean') return dateOverride;
  return !!config.bufferSlot6PmGlobal;
}

/**
 * Builds a pre-filled WhatsApp click-to-chat URL for an optional notification follow-up.
 */
export function buildWhatsAppUrl(phone: string | undefined | null, message: string): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0') && digits.length === 11) {
    digits = '234' + digits.slice(1);
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
