export interface RawChange {
  oldBlob: string | null;
  newBlob: string | null;
  status: 'A' | 'M' | 'D' | 'T';
  path: string;
}

export interface LogEntry {
  sha: string;
  parent: string | null;
  ts: string;
  message: string;
  changes: RawChange[];
}

const ZERO = /^0+$/;

export const LOG_FORMAT = '%x1e%H%x1f%P%x1f%cI%x1f%s';

/** Parse `git log --raw --no-abbrev --format=LOG_FORMAT` output (newest first). */
export function parseLog(out: string): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const rec of out.split('\x1e')) {
    if (!rec.trim()) continue;
    const lines = rec.split('\n');
    const [sha, parents, ts, message] = lines[0].split('\x1f');
    const changes: RawChange[] = [];
    for (const line of lines.slice(1)) {
      if (!line.startsWith(':')) continue;
      // :100644 100644 <old> <new> M\tpath
      const tab = line.indexOf('\t');
      const meta = line.slice(1, tab).split(' ');
      const path = line.slice(tab + 1);
      const [, , oldBlob, newBlob, status] = meta;
      changes.push({
        oldBlob: ZERO.test(oldBlob) ? null : oldBlob,
        newBlob: ZERO.test(newBlob) ? null : newBlob,
        status: status[0] as RawChange['status'],
        path,
      });
    }
    entries.push({ sha, parent: parents.split(' ')[0] || null, ts, message, changes });
  }
  return entries;
}

/**
 * Store layout: `facts/<org>/<inventory>/<host>.{static,dynamic}.yml`,
 * `runs/<org>/<inventory>/<run_id>.json`, `facts/<org>/<inventory>/_meta.yml`.
 * The legacy flat layout (`facts/<host>.*.yml`, `runs/<id>.json`) parses into the
 * placeholder scope `_`/`_` (collector slugs never equal `_`). Any other depth is ignored.
 */
export interface ScopePath {
  org: string;
  inventory: string;
}

export interface FactFileRef extends ScopePath {
  host: string;
  kind: 'static' | 'dynamic';
}

export interface RunFileRef extends ScopePath {
  runId: string;
}

/** Org and inventory slug of legacy flat-layout files. */
export const LEGACY_SLUG = '_';

const FACT_FILE = /^facts\/(?:([^/]+)\/([^/]+)\/)?([^/]+)\.(static|dynamic)\.ya?ml$/;
const RUN_FILE = /^runs\/(?:([^/]+)\/([^/]+)\/)?([^/]+)\.json$/;
const META_FILE = /^facts\/([^/]+)\/([^/]+)\/_meta\.ya?ml$/;

export function factFile(path: string): FactFileRef | null {
  const m = FACT_FILE.exec(path);
  return m ? { org: m[1] ?? LEGACY_SLUG, inventory: m[2] ?? LEGACY_SLUG, host: m[3], kind: m[4] as FactFileRef['kind'] } : null;
}

export function runFile(path: string): RunFileRef | null {
  const m = RUN_FILE.exec(path);
  return m ? { org: m[1] ?? LEGACY_SLUG, inventory: m[2] ?? LEGACY_SLUG, runId: m[3] } : null;
}

export function metaFile(path: string): ScopePath | null {
  const m = META_FILE.exec(path);
  return m ? { org: m[1], inventory: m[2] } : null;
}

export function runIdFromMessage(message: string): string | null {
  return /factot\w*\s+run\s+(\S+?):/.exec(message)?.[1] ?? null;
}
