'use strict';
/**
 * Date & time computations used for response/resolution tracking.
 * All functions are pure (no I/O) so they are easy to unit-test.
 *
 * Timestamps are stored as ISO-8601 UTC strings. Business-hour maths works in
 * the office's local time using a fixed UTC offset (Asia/Manila = +480 minutes,
 * no daylight saving).
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Accept Date | ISO string | epoch ms and return a valid Date (throws otherwise). */
function toDate(value) {
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(d.getTime())) throw new TypeError(`Invalid date: ${value}`);
  return d;
}

function toISO(value) {
  return toDate(value).toISOString();
}

function nowISO() {
  return new Date().toISOString();
}

function addMinutes(value, minutes) {
  return new Date(toDate(value).getTime() + minutes * MINUTE);
}

function addHours(value, hours) {
  return addMinutes(value, hours * 60);
}

/** Whole minutes from `start` to `end` (negative if end is before start). */
function diffMinutes(start, end) {
  return Math.round((toDate(end).getTime() - toDate(start).getTime()) / MINUTE);
}

/**
 * Human-friendly duration: 0 → "0m", 75 → "1h 15m", 1500 → "1d 1h".
 * Shows at most two units so tables stay compact.
 */
function formatDuration(minutes) {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '—';
  const sign = minutes < 0 ? '-' : '';
  let m = Math.abs(Math.round(minutes));
  if (m === 0) return '0m';
  const d = Math.floor(m / 1440);
  m -= d * 1440;
  const h = Math.floor(m / 60);
  m -= h * 60;
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  return sign + parts.slice(0, 2).join(' ');
}

/** "YYYY-MM-DD" of the given instant in the office time zone. */
function localDateKey(value, tzOffsetMinutes = 0) {
  const shifted = new Date(toDate(value).getTime() + tzOffsetMinutes * MINUTE);
  return shifted.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD HH:mm" wall-clock time in the office time zone. */
function formatLocal(value, tzOffsetMinutes = 0) {
  const shifted = new Date(toDate(value).getTime() + tzOffsetMinutes * MINUTE);
  return shifted.toISOString().slice(0, 16).replace('T', ' ');
}

/** List of the last `n` local date keys ending today, oldest first. */
function lastNDays(n, now = new Date(), tzOffsetMinutes = 0) {
  const keys = [];
  const base = toDate(now).getTime();
  for (let i = n - 1; i >= 0; i -= 1) {
    keys.push(localDateKey(base - i * DAY, tzOffsetMinutes));
  }
  return keys;
}

/* ------------------------------------------------------------------ */
/* Business-hours maths                                                */
/* ------------------------------------------------------------------ */

// `holidays` is a Set (or array) of office-local "YYYY-MM-DD" dates that do not count.
const DEFAULT_BUSINESS = {
  startHour: 8,
  endHour: 17,
  workdays: [1, 2, 3, 4, 5],
  tzOffsetMinutes: 0,
  holidays: [],
};

function normaliseBusiness(cfg = {}) {
  const b = { ...DEFAULT_BUSINESS, ...cfg };
  if (!(b.endHour > b.startHour)) throw new RangeError('endHour must be after startHour');
  if (!b.workdays.length) throw new RangeError('At least one workday is required');
  if (!(b.holidays instanceof Set)) b.holidays = new Set(b.holidays);
  return b;
}

// "Local" Dates below are UTC Dates shifted by the office offset, so the
// getUTC*/setUTC* methods read and write office wall-clock time.
function startOfLocalDay(local) {
  const d = new Date(local.getTime());
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/** Is this local day a workday that is not a public holiday? */
function isWorkingDay(local, b) {
  return b.workdays.includes(local.getUTCDay()) && !b.holidays.has(local.toISOString().slice(0, 10));
}

/** Move a local time forward to the next moment that is inside business hours. */
function nextWorkingMoment(local, b) {
  let cur = new Date(local.getTime());
  for (let guard = 0; guard < 31; guard += 1) {
    const hour = cur.getUTCHours() + cur.getUTCMinutes() / 60 + cur.getUTCSeconds() / 3600;
    if (!isWorkingDay(cur, b) || hour >= b.endHour) {
      cur = new Date(startOfLocalDay(cur).getTime() + DAY);
      continue;
    }
    if (hour < b.startHour) {
      cur = startOfLocalDay(cur);
      cur.setUTCHours(b.startHour, 0, 0, 0);
    }
    return cur;
  }
  throw new RangeError('Could not find a working moment within a month');
}

/**
 * Add `minutes` of business time to `start`.
 * Example (Mon–Fri 08:00–17:00): Friday 16:00 + 120 min → Monday 09:00.
 */
function addBusinessMinutes(start, minutes, cfg) {
  const b = normaliseBusiness(cfg);
  const shift = b.tzOffsetMinutes * MINUTE;
  let cur = new Date(toDate(start).getTime() + shift);
  let remaining = Math.max(0, minutes);

  for (;;) {
    cur = nextWorkingMoment(cur, b);
    const endOfDay = startOfLocalDay(cur);
    endOfDay.setUTCHours(b.endHour, 0, 0, 0);
    const available = (endOfDay.getTime() - cur.getTime()) / MINUTE;
    if (remaining <= available) {
      return new Date(cur.getTime() + remaining * MINUTE - shift);
    }
    remaining -= available;
    cur = new Date(startOfLocalDay(cur).getTime() + DAY);
  }
}

/** Business minutes elapsed between two instants (0 if end <= start). */
function businessMinutesBetween(start, end, cfg) {
  const b = normaliseBusiness(cfg);
  const shift = b.tzOffsetMinutes * MINUTE;
  const a = toDate(start).getTime() + shift;
  const z = toDate(end).getTime() + shift;
  if (z <= a) return 0;

  let total = 0;
  let day = startOfLocalDay(new Date(a));
  while (day.getTime() < z) {
    if (isWorkingDay(day, b)) {
      const open = day.getTime() + b.startHour * HOUR;
      const close = day.getTime() + b.endHour * HOUR;
      const from = Math.max(open, a);
      const to = Math.min(close, z);
      if (to > from) total += (to - from) / MINUTE;
    }
    day = new Date(day.getTime() + DAY);
  }
  return Math.round(total);
}

module.exports = {
  MINUTE,
  HOUR,
  DAY,
  toDate,
  toISO,
  nowISO,
  addMinutes,
  addHours,
  diffMinutes,
  formatDuration,
  localDateKey,
  formatLocal,
  lastNDays,
  addBusinessMinutes,
  businessMinutesBetween,
};
