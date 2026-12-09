import type { CommitInfo, FactKind, RunSummary } from '@factotum/core';
import { HTTPException } from 'hono/http-exception';
import type { Config } from './config.js';
import type { Repo } from './git/repo.js';
import type { DB } from './index/db.js';
import type { DocStore } from './index/docs.js';
import type { Indexer } from './index/indexer.js';

export interface Ctx {
  cfg: Config;
  db: DB;
  repo: Repo;
  docs: DocStore;
  indexer: Indexer;
}

export interface CommitRow {
  seq: number;
  sha: string;
  parent: string | null;
  ts: string;
  message: string;
  run_id: string | null;
  indexed: number;
}

export const toCommit = (r: CommitRow): CommitInfo => ({
  sha: r.sha,
  parent: r.parent,
  ts: r.ts,
  message: r.message,
  runId: r.run_id,
});

export function headRow(db: DB): CommitRow | undefined {
  return db.prepare('SELECT * FROM commits ORDER BY seq DESC LIMIT 1').get() as CommitRow | undefined;
}

/**
 * Resolve a revision expression to an indexed commit:
 *   HEAD, HEAD~N (N commits back along the store's first-parent history),
 *   a full sha, or an unambiguous prefix (>= 7 chars).
 */
export function resolveRev(db: DB, rev: string | undefined | null): CommitRow {
  const r = (rev ?? 'HEAD').trim();
  const head = headRow(db);
  if (!head) throw new HTTPException(503, { message: 'Store not indexed yet' });
  const m = /^HEAD(?:~(\d+))?$/.exec(r);
  if (m) {
    const back = Number(m[1] ?? 0);
    const row = db.prepare('SELECT * FROM commits ORDER BY seq DESC LIMIT 1 OFFSET ?').get(back) as CommitRow | undefined;
    if (!row) throw new HTTPException(404, { message: `No commit ${r}` });
    return row;
  }
  if (!/^[0-9a-f]{7,40}$/i.test(r)) throw new HTTPException(400, { message: `Bad revision: ${r}` });
  const p = r.toLowerCase();
  const rows = db.prepare('SELECT * FROM commits WHERE sha >= ? AND sha < ? LIMIT 2').all(p, `${p}g`) as unknown as CommitRow[];
  if (rows.length !== 1) throw new HTTPException(404, { message: `Unknown or ambiguous revision ${r}` });
  return rows[0];
}

/** True if a revision expression pins an immutable commit (cacheable forever). */
export const isPinned = (rev: string | undefined | null) => !!rev && /^[0-9a-f]{40}$/i.test(rev);

export function blobAt(db: DB, host: string, kind: FactKind, seq: number): string | null {
  const row = db
    .prepare('SELECT blob FROM host_revs WHERE host = ? AND kind = ? AND seq <= ? ORDER BY seq DESC LIMIT 1')
    .get(host, kind, seq) as { blob: string | null } | undefined;
  return row?.blob ?? null;
}

export function previousCommit(db: DB, seq: number): CommitRow | undefined {
  return db.prepare('SELECT * FROM commits WHERE seq < ? ORDER BY seq DESC LIMIT 1').get(seq) as CommitRow | undefined;
}

/** Hosts whose static or dynamic file exists at `seq`. */
export function hostsAt(db: DB, seq: number): string[] {
  const rows = db
    .prepare(
      `SELECT host FROM (
         SELECT host, kind, blob, ROW_NUMBER() OVER (PARTITION BY host, kind ORDER BY seq DESC) AS rn
         FROM host_revs WHERE seq <= ?
       ) WHERE rn = 1 AND blob IS NOT NULL GROUP BY host ORDER BY host`,
    )
    .all(seq) as { host: string }[];
  return rows.map((r) => r.host);
}

export interface RunRow {
  run_id: string;
  seq: number;
  sha: string;
  ts: string;
  job_id: string | null;
  attempted: number;
  successful: number;
  failed: number;
  changed: number;
  changed_hosts: string;
  failed_hosts: string;
  new_hosts: string;
  notes: string;
  message: string;
}

export const toRun = (r: RunRow): RunSummary => ({
  runId: r.run_id,
  sha: r.sha,
  ts: r.ts,
  jobId: r.job_id ?? undefined,
  attempted: r.attempted,
  successful: r.successful,
  failed: r.failed,
  changed: r.changed,
  changedHosts: JSON.parse(r.changed_hosts),
  failedHosts: JSON.parse(r.failed_hosts),
  newHosts: JSON.parse(r.new_hosts),
  notes: JSON.parse(r.notes),
  message: r.message,
});

export function parseKind(v: string | undefined): FactKind {
  if (v === undefined || v === 'static') return 'static';
  if (v === 'dynamic') return 'dynamic';
  throw new HTTPException(400, { message: `kind must be static|dynamic` });
}
