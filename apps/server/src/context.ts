import type { Change, CommitInfo, FactKind, RunSummary } from '@factotum/core';
import { HTTPException } from 'hono/http-exception';
import type { Config } from './config.js';
import type { Repo } from './git/repo.js';
import type { DB } from './index/db.js';
import type { DocStore } from './index/docs.js';
import type { Indexer } from './index/indexer.js';
import type { ScopeSet } from './scope.js';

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

export function blobAt(db: DB, scopeId: number, host: string, kind: FactKind, seq: number): string | null {
  const row = db
    .prepare('SELECT blob FROM host_revs WHERE scope_id = ? AND host = ? AND kind = ? AND seq <= ? ORDER BY seq DESC LIMIT 1')
    .get(scopeId, host, kind, seq) as { blob: string | null } | undefined;
  return row?.blob ?? null;
}

export function previousCommit(db: DB, seq: number): CommitRow | undefined {
  return db.prepare('SELECT * FROM commits WHERE seq < ? ORDER BY seq DESC LIMIT 1').get(seq) as CommitRow | undefined;
}

/**
 * The comparison side of an `at`/`compare` pair: `prev` (the commit before `at`), `none`,
 * `lastchange` (the last state that differs from `at`: the blob before this host's most recent
 * change at or before `at`), or any revision (plain commit-vs-commit).
 */
export function resolveCompare(db: DB, scopeId: number, host: string, kind: FactKind, at: CommitRow, cmpQ: string) {
  let cmpSha: string | null = null;
  let cmpBlob: string | null = null;
  if (cmpQ === 'lastchange') {
    const r = db
      .prepare(
        `SELECT prev_blob, seq FROM host_revs
         WHERE scope_id = ? AND host = ? AND kind = ? AND seq <= ? AND prev_blob IS NOT NULL ORDER BY seq DESC LIMIT 1`,
      )
      .get(scopeId, host, kind, at.seq) as { prev_blob: string; seq: number } | undefined;
    if (r) {
      cmpBlob = r.prev_blob;
      cmpSha = previousCommit(db, r.seq)?.sha ?? null;
    }
  } else if (cmpQ !== 'none') {
    const cmp = cmpQ === 'prev' ? previousCommit(db, at.seq) : resolveRev(db, cmpQ);
    if (cmp) {
      cmpSha = cmp.sha;
      cmpBlob = blobAt(db, scopeId, host, kind, cmp.seq);
    }
  }
  return { cmpSha, cmpBlob };
}

/** Changes from blob `a` to blob `b` (either may be null), cached in diff_cache by blob pair. */
export async function diffBlobs(ctx: Pick<Ctx, 'db' | 'docs'>, a: string | null, b: string | null): Promise<Change[]> {
  const key = [a ?? '-', b ?? '-'] as const;
  const cached = ctx.db.prepare('SELECT body FROM diff_cache WHERE blob_a = ? AND blob_b = ?').get(...key) as { body: string } | undefined;
  if (cached) return JSON.parse(cached.body) as Change[];
  const changes = a === b ? [] : await ctx.docs.diff(a, b);
  ctx.db.prepare('INSERT OR REPLACE INTO diff_cache(blob_a, blob_b, body) VALUES (?, ?, ?)').run(key[0], key[1], JSON.stringify(changes));
  return changes;
}

export interface ScopedHost {
  scopeId: number;
  host: string;
}

/** Hosts in `scopes` whose static or dynamic file exists at `seq`. */
export function hostsAt(db: DB, scopes: ScopeSet, seq: number): ScopedHost[] {
  const w = scopes.where();
  const rows = db
    .prepare(
      `SELECT scope_id, host FROM (
         SELECT scope_id, host, kind, blob,
                ROW_NUMBER() OVER (PARTITION BY scope_id, host, kind ORDER BY seq DESC) AS rn
         FROM host_revs WHERE seq <= ? AND ${w.sql}
       ) WHERE rn = 1 AND blob IS NOT NULL GROUP BY scope_id, host ORDER BY host, scope_id`,
    )
    .all(seq, ...w.params) as { scope_id: number; host: string }[];
  return rows.map((r) => ({ scopeId: r.scope_id, host: r.host }));
}

export interface RunRow {
  scope_id: number;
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

export const toRun = (r: RunRow, scopes: ScopeSet): RunSummary => ({
  ...scopes.ref(r.scope_id),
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
