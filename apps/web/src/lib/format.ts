const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' });
const nf = new Intl.NumberFormat();
const compactNf = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const dtf = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dtfNoYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'long' });

export function relTime(ts?: string | null, now = Date.now()): string {
  if (!ts) return '—';
  const diff = (new Date(ts).getTime() - now) / 1000;
  const abs = Math.abs(diff);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1],
  ];
  for (const [u, s] of units) {
    if (abs < s && u !== 'second') continue;
    const n = Math.round(diff / s);
    // Intl's short English style says "15 hr. ago"; prefer "15 hrs ago" / "1 hr ago".
    return rtf.format(n, u).replace(/\bhr\./, Math.abs(n) === 1 ? 'hr' : 'hrs');
  }
  return '—';
}

export const dateTime = (ts?: string | null) => (ts ? dtf.format(new Date(ts)) : '—');
/** "Dec 8, 4:29 PM" — year omitted when it is the current year. */
export function shortDateTime(ts?: string | Date | null): string {
  if (!ts) return '—';
  const d = typeof ts === 'string' ? new Date(ts) : ts;
  return d.getFullYear() === new Date().getFullYear() ? dtfNoYear.format(d) : dtf.format(d);
}
/** "Dec 8" — for compact axes. */
export const dayLabel = (ts?: string | null) => (ts ? dayFmt.format(new Date(ts)) : '');
/** Full, unambiguous timestamp for tooltips/titles. */
export const fullDateTime = (ts?: string | Date | null) => (ts ? fullFmt.format(typeof ts === 'string' ? new Date(ts) : ts) : '');
export const shortSha = (sha?: string | null) => (sha ? sha.slice(0, 7) : '—');
export const num = (n?: number | null) => (n === undefined || n === null ? '—' : nf.format(n));
export const compact = (n: number) => (Math.abs(n) >= 10_000 ? compactNf.format(n) : nf.format(n));
export const pct = (n?: number | null, digits = 0) => (n === undefined || n === null ? '—' : `${n.toFixed(digits)}%`);

export function duration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/** Render a fact leaf/value compactly for display. */
export function formatValue(v: unknown): string {
  if (v === undefined) return '';
  if (v === null) return 'null';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v) && v.length === 0) return '[]';
  if (typeof v === 'object' && Object.keys(v as object).length === 0) return '{}';
  return JSON.stringify(v);
}

/**
 * Run ids are `<UTC collection timestamp>-job<AAP job id>`, e.g. `20261208T222909Z-job19378`.
 * Never show them raw: split into a job number and a real date.
 */
export interface ParsedRun {
  jobId: string | null;
  collectedAt: Date | null;
  raw: string | null;
}

const RUN_ID = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-job(\w+))?$/;

export function parseRunId(runId?: string | null): ParsedRun {
  if (!runId) return { jobId: null, collectedAt: null, raw: null };
  const m = RUN_ID.exec(runId);
  if (!m) return { jobId: /-job(\w+)$/.exec(runId)?.[1] ?? null, collectedAt: null, raw: runId };
  const [, y, mo, d, h, mi, s, job] = m;
  return { jobId: job ?? null, collectedAt: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), raw: runId };
}

/** "Job #19378" (or a readable fallback for non-job commits). */
export function runLabel(runId?: string | null): string {
  if (!runId) return 'Manual commit';
  const { jobId, collectedAt } = parseRunId(runId);
  if (jobId) return `Job #${jobId}`;
  return collectedAt ? `Run ${shortDateTime(collectedAt)}` : runId;
}

/** "Job #19378 · Dec 8, 4:29 PM", using the run's collection time (or a fallback timestamp). */
export function runSummary(runId?: string | null, fallbackTs?: string | null): string {
  const when = parseRunId(runId).collectedAt ?? (fallbackTs ? new Date(fallbackTs) : null);
  return when ? `${runLabel(runId)} · ${shortDateTime(when)}` : runLabel(runId);
}

/**
 * Commit messages from the collector look like
 * `factotum run 20261208T222909Z-job19378: 7/7 collected, 0 failed, 1 drifted`.
 * Rewrite to `Job #19378 — 7/7 collected, 0 failed, 1 drifted`; leave other messages alone.
 */
export function formatCommitMessage(message?: string | null): string {
  if (!message) return '';
  const m = /^factot\w*\s+run\s+(\S+?):\s*(.*)$/i.exec(message.trim());
  return m ? `${runLabel(m[1])} — ${m[2]}` : message;
}
