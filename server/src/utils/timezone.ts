import { Request } from 'express';

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function isValidIanaTimezone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimezone(reqOrTz?: Request | string | null): string {
  let candidate: string | undefined;
  if (typeof reqOrTz === 'string') {
    candidate = reqOrTz;
  } else if (reqOrTz && typeof reqOrTz === 'object' && 'headers' in reqOrTz) {
    const header = reqOrTz.headers['x-timezone'];
    candidate = Array.isArray(header) ? header[0] : header;
  }

  const trimmed = candidate?.trim();
  if (trimmed && isValidIanaTimezone(trimmed)) {
    return trimmed;
  }
  return 'UTC';
}

export function formatDateKeyInTz(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getDayOfWeekInTz(date: Date, timeZone: string): number {
  const short = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  }).format(date);
  return WEEKDAY_MAP[short] ?? date.getUTCDay();
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getDateKeyMetadata(dateKey: string): {
  dayName: string;
  monthName: string;
  label: string;
  dayOfWeek: number;
} {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dayOfWeek = utcMidday.getUTCDay();
  const monthName = MONTH_NAMES[m - 1] ?? 'Jan';
  return {
    dayName: WEEKDAY_NAMES[dayOfWeek],
    monthName,
    label: `${monthName} ${String(d).padStart(2, '0')}`,
    dayOfWeek,
  };
}

export function getWeekStartDateKey(todayKey: string, weekStartsOn = 1): string {
  const { dayOfWeek } = getDateKeyMetadata(todayKey);
  const diff = (dayOfWeek - weekStartsOn + 7) % 7;
  return shiftDateKey(todayKey, -diff);
}

export function getMonthStartDateKey(todayKey: string): string {
  return `${todayKey.slice(0, 7)}-01`;
}
