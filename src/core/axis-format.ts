/**
 * Axis tick generation and label formatting helpers.
 *
 * These keep axis labels readable regardless of the data:
 * - value axes get "nice" ticks (1, 2, 5 x 10^n), integer-only when the chart
 *   shows whole numbers, and labels whose precision follows the tick step
 *   (so a 0..1 axis never renders as "0, 0, 0, 1, 1, 1");
 * - large values are shortened (15M, 60k) instead of printing every digit;
 * - category axes whose values are timestamps get a continuous bucket domain
 *   (empty buckets stay visible), thinned labels on round time boundaries,
 *   and the date only where it changes.
 */

// ---------------------------------------------------------------------------
// Numeric ticks
// ---------------------------------------------------------------------------

/** Pick a 1/2/5 x 10^n step that yields roughly `count` ticks over `span`. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(1, count);
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const err = raw / power;
  const mult = err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1;
  return mult * power;
}

/** Number of decimals needed to show values on a grid of `step`. */
export function decimalsForStep(step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return 0;
  return Math.max(0, Math.min(10, -Math.floor(Math.log10(step) + 1e-9)));
}

/** Shared state between a tick method and the label formatter of one axis. */
export interface TickState {
  step: number;
}

/**
 * Build a G2 `tickMethod` producing nice ticks. With `integerOnly` the step
 * is never below 1, so count axes never show fractional ticks.
 */
export function makeNiceTickMethod(state: TickState, integerOnly: boolean) {
  return (min: number, max: number, count = 5): number[] => {
    let lo = Math.min(min, max);
    let hi = Math.max(min, max);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
    if (lo === hi) {
      hi = lo + (integerOnly ? 1 : Math.abs(lo) || 1);
    }
    let step = niceStep(hi - lo, count);
    if (integerOnly) step = Math.max(1, Math.round(step));
    state.step = step;
    const start = Math.ceil(lo / step - 1e-9) * step;
    const ticks: number[] = [];
    for (let v = start; v <= hi + step * 1e-9 && ticks.length < 1000; v += step) {
      // Round away floating point noise (0.30000000000000004)
      ticks.push(Number(v.toFixed(decimalsForStep(step) + 2)));
    }
    return ticks;
  };
}

const COMPACT_UNITS: Array<[number, string]> = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'k'],
];

/**
 * Format a tick value. Values of 10,000 and above are shortened (15M, 60k);
 * the number of decimals follows the tick step, not the data precision.
 */
export function formatTickNumber(value: number, step: number): string {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  if (abs >= 1e4) {
    for (const [base, suffix] of COMPACT_UNITS) {
      if (abs >= base) {
        const digits = decimalsForStep(step / base);
        return `${trimZeros((value / base).toFixed(digits))}${suffix}`;
      }
    }
  }
  const digits = decimalsForStep(step);
  const s = value.toFixed(digits);
  // Avoid "-0"
  return Number(s) === 0 ? (0).toFixed(digits) : s;
}

function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

// ---------------------------------------------------------------------------
// Category labels
// ---------------------------------------------------------------------------

/**
 * Shorten a label to `maxLength` characters by cutting the middle, so labels
 * that share a long prefix (e.g. MCP tool names) stay distinguishable.
 */
export function middleEllipsis(s: string, maxLength: number): string {
  if (maxLength <= 0 || s.length <= maxLength) return s;
  if (maxLength <= 3) return s.slice(0, maxLength);
  const keep = maxLength - 1; // room for the ellipsis character
  const head = Math.ceil(keep * 0.4);
  const tail = keep - head;
  return `${s.slice(0, head)}…${s.slice(s.length - tail)}`;
}

// ---------------------------------------------------------------------------
// Time buckets on category (band) axes
// ---------------------------------------------------------------------------

const DATETIME_STRING = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/;

/** Convert a datetime-like value to epoch ms, or NaN when it is not one. */
export function toTimestamp(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && DATETIME_STRING.test(value)) {
    const t = Date.parse(value);
    return Number.isNaN(t) ? NaN : t;
  }
  return NaN;
}

/** True when every non-empty value is a Date or an ISO-like datetime string. */
export function isDateTimeLike(values: unknown[]): boolean {
  let seen = 0;
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue;
    if (Number.isNaN(toTimestamp(v))) return false;
    seen++;
  }
  return seen > 0;
}

/** Smallest positive gap between sorted unique timestamps. */
export function inferStep(sorted: number[]): number {
  let step = Infinity;
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i] - sorted[i - 1];
    if (d > 0 && d < step) step = d;
  }
  return Number.isFinite(step) ? step : 0;
}

/**
 * True when every timestamp sits on a grid of `step` starting at the first
 * one. Raw event times with uneven gaps are not on a grid.
 */
export function isOnGrid(sorted: number[], step: number): boolean {
  if (sorted.length < 2) return true;
  if (!(step > 0)) return false;
  const first = sorted[0];
  for (const t of sorted) {
    const k = (t - first) / step;
    if (Math.abs(k - Math.round(k)) > 1e-6) return false;
  }
  return true;
}

/**
 * Fill the gaps between `sorted` timestamps with buckets of `step`, so empty
 * periods take up space on the axis. Falls back to the input when the series
 * is irregular or the result would be too large.
 */
export function fillBuckets(sorted: number[], step: number, maxBuckets = 1000): number[] {
  if (sorted.length < 2 || !(step > 0)) return sorted;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const n = Math.round((last - first) / step) + 1;
  if (n > maxBuckets) return sorted;
  if (!isOnGrid(sorted, step)) return sorted;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(first + i * step);
  return out;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LABEL_INTERVALS = [
  1000, 5000, 15000, 30000,
  MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE,
  HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR,
  DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY,
];

/**
 * Choose the label interval: a round duration that gives at most `maxLabels`
 * labels over the domain.
 *
 * An interval that lines up with the bucket step is preferred (30-minute
 * labels for 6-minute buckets), as long as it fits inside the span. Steps
 * such as 7 minutes only line up with multi-day intervals, so for those the
 * interval is chosen from the span alone.
 */
export function pickLabelInterval(buckets: number[], step: number, maxLabels = 8): number {
  if (buckets.length === 0) return step || MINUTE;
  const span = buckets[buckets.length - 1] - buckets[0] + (step || 0);
  for (const iv of LABEL_INTERVALS) {
    if (step > 0 && iv < step) continue;
    if (step > 0 && iv % step !== 0 && step % iv !== 0) continue;
    if (iv > span) break;
    if (span / iv <= maxLabels) return iv;
  }
  for (const iv of LABEL_INTERVALS) {
    if (step > 0 && iv < step) continue;
    if (span / iv <= maxLabels) return iv;
  }
  return Math.max(step, LABEL_INTERVALS[LABEL_INTERVALS.length - 1]);
}

/**
 * Which buckets get a label: those on a round boundary of `interval`. When
 * the grid rarely or never meets those boundaries, an evenly spaced subset is
 * labelled instead.
 */
export function labelledBuckets(buckets: number[], interval: number): Set<number> {
  const out = new Set<number>();
  const tzOffset = (t: number) => new Date(t).getTimezoneOffset() * MINUTE;
  for (const t of buckets) {
    const local = t - tzOffset(t);
    if (local % interval === 0) out.add(t);
  }
  const expected = buckets.length > 0 ? (buckets[buckets.length - 1] - buckets[0]) / interval : 0;
  if (out.size < Math.max(2, expected / 2) && buckets.length > 0) {
    out.clear();
    const every = Math.max(1, Math.ceil(buckets.length / 8));
    buckets.forEach((t, i) => {
      if (i % every === 0) out.add(t);
    });
  }
  return out;
}

/**
 * The interval to format labels with, given the buckets that are labelled.
 * `formatTimeTick` drops the time of day for intervals of a day or more and
 * the seconds for intervals of a minute or more, which is only right when the
 * labelled buckets sit on those boundaries.
 */
export function labelFormatInterval(labelled: number[], interval: number): number {
  let wholeMinutes = true;
  let midnights = true;
  for (const t of labelled) {
    const d = new Date(t);
    if (d.getSeconds() !== 0 || d.getMilliseconds() !== 0) wholeMinutes = false;
    if (d.getHours() !== 0 || d.getMinutes() !== 0) midnights = false;
  }
  if (!wholeMinutes) return Math.min(interval, 1000);
  if (!midnights) return Math.min(interval, HOUR);
  return interval;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

function dayLabel(d: Date): string {
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/**
 * Format a time tick. The date is shown on the first label and wherever the
 * day changes; other labels show only the time of day. Seconds appear only
 * when the label interval is below a minute.
 */
export function formatTimeTick(t: number, prev: number | undefined, interval: number): string {
  const d = new Date(t);
  if (interval >= DAY) {
    return dayLabel(d);
  }
  const time = interval < MINUTE
    ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const p = prev === undefined ? undefined : new Date(prev);
  const newDay = !p || p.toDateString() !== d.toDateString();
  return newDay ? `${dayLabel(d)} ${time}` : time;
}

/** Full timestamp for tooltips: "Dec 1, 16:42". */
export function formatTimeFull(t: number, step: number): string {
  const d = new Date(t);
  const base = `${dayLabel(d)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return step > 0 && step < MINUTE ? `${base}:${pad(d.getSeconds())}` : base;
}

/**
 * Pick a time mask for a continuous time axis from the visible span.
 * Seconds only for spans under 10 minutes; dates once the span passes a day.
 */
export function timeMaskForSpan(minTs: number, maxTs: number): string {
  const span = Math.abs(maxTs - minTs);
  const a = new Date(minTs);
  const b = new Date(maxTs);
  if (a.getFullYear() !== b.getFullYear() && span > 30 * DAY) return 'YYYY-MM-DD';
  if (span > 7 * DAY) return 'MM-DD';
  if (a.toDateString() !== b.toDateString() && span > DAY) return 'MM-DD HH:mm';
  if (span < 10 * MINUTE) return 'HH:mm:ss';
  return 'HH:mm';
}
