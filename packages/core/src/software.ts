/**
 * Package and service tables for a host: the `packages` / `services` maps of a static
 * document at one revision, side by side with another revision. Pure; shared by server and web.
 */

export type SoftwareType = 'packages' | 'services';
export type RowStatus = 'added' | 'removed' | 'changed' | 'unchanged';

export interface PackageVersion {
  /** `[epoch:]version[-release]`. */
  version: string;
  arch?: string;
}

export interface PackageRow {
  name: string;
  status: RowStatus;
  current: PackageVersion[];
  previous: PackageVersion[];
  source?: string;
}

export interface ServiceState {
  state?: string;
  status?: string;
}

export interface ServiceRow {
  name: string;
  status: RowStatus;
  current?: ServiceState;
  previous?: ServiceState;
  source?: string;
}

export type StatusCounts = Record<RowStatus, number>;

const str = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v));
const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

function pkgVersions(entry: unknown): PackageVersion[] {
  const items = Array.isArray(entry) ? entry : entry ? [entry] : [];
  return items
    .map((i) => {
      const r = asRecord(i);
      const epoch = str(r.epoch);
      const release = str(r.release);
      const version = `${epoch && epoch !== '0' ? `${epoch}:` : ''}${str(r.version) ?? '?'}${release ? `-${release}` : ''}`;
      return { version, arch: str(r.arch) };
    })
    .sort((a, b) => (a.version + (a.arch ?? '')).localeCompare(b.version + (b.arch ?? '')));
}

const pkgKey = (vs: PackageVersion[]) => vs.map((v) => `${v.version}@${v.arch ?? ''}`).join('|');

function status<T>(cur: T | undefined, prev: T | undefined, same: (a: T, b: T) => boolean, comparing: boolean): RowStatus {
  if (!comparing) return 'unchanged';
  if (cur === undefined) return 'removed';
  if (prev === undefined) return 'added';
  return same(cur, prev) ? 'unchanged' : 'changed';
}

/**
 * `before` is the comparison document's map, or `null` when not comparing
 * (then every row is `unchanged` and `previous` stays empty).
 */
export function packageRows(after: unknown, before: unknown | null): PackageRow[] {
  const a = asRecord(after);
  const b = before === null ? {} : asRecord(before);
  const comparing = before !== null;
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names]
    .sort((x, y) => x.localeCompare(y))
    .map((name) => {
      const cur = name in a ? pkgVersions(a[name]) : undefined;
      const prev = name in b ? pkgVersions(b[name]) : undefined;
      const raw = a[name] ?? b[name];
      const first = asRecord(Array.isArray(raw) ? raw[0] : raw);
      return {
        name,
        status: status(cur, prev, (x, y) => pkgKey(x) === pkgKey(y), comparing),
        current: cur ?? [],
        previous: prev ?? [],
        source: str(first.source),
      };
    });
}

export function serviceRows(after: unknown, before: unknown | null): ServiceRow[] {
  const a = asRecord(after);
  const b = before === null ? {} : asRecord(before);
  const comparing = before !== null;
  const pick = (v: unknown): ServiceState => {
    const r = asRecord(v);
    return { state: str(r.state), status: str(r.status) };
  };
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names]
    .sort((x, y) => x.localeCompare(y))
    .map((name) => {
      const cur = name in a ? pick(a[name]) : undefined;
      const prev = name in b ? pick(b[name]) : undefined;
      return {
        name,
        status: status(cur, prev, (x, y) => x.state === y.state && x.status === y.status, comparing),
        current: cur,
        previous: comparing ? prev : undefined,
        source: str(asRecord(a[name] ?? b[name]).source),
      };
    });
}

export function countStatuses(rows: readonly { status: RowStatus }[]): StatusCounts {
  const c: StatusCounts = { added: 0, removed: 0, changed: 0, unchanged: 0 };
  for (const r of rows) c[r.status]++;
  return c;
}
