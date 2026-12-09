import type { HostSummary } from '@factotum/core';
import { blobAt, hostsAt, type Ctx } from '../context.js';
import type { ScopeSet } from '../scope.js';

const str = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v));

interface LatestRun {
  runId: string;
  ts: string;
  failedHosts: Record<string, unknown>;
  notes: Record<string, string[]>;
}

/** Latest run of each scope at `seq` (each inventory runs on its own schedule). */
export function latestRunByScope(ctx: Ctx, scopes: ScopeSet, seq: number): Map<number, LatestRun> {
  const w = scopes.where('r.scope_id');
  const rows = ctx.db
    .prepare(
      `SELECT r.scope_id, r.run_id, r.ts, r.failed_hosts, r.notes FROM runs r
       WHERE ${w.sql} AND r.seq = (SELECT MAX(seq) FROM runs x WHERE x.scope_id = r.scope_id AND x.seq <= ?)`,
    )
    .all(...w.params, seq) as { scope_id: number; run_id: string; ts: string; failed_hosts: string; notes: string }[];
  return new Map(
    rows.map((r) => [
      r.scope_id,
      { runId: r.run_id, ts: r.ts, failedHosts: JSON.parse(r.failed_hosts), notes: JSON.parse(r.notes) },
    ]),
  );
}

/** Inventory row per host at a commit: identity from static facts, vitals from metrics. */
export async function hostSummaries(ctx: Ctx, scopes: ScopeSet, seq: number): Promise<HostSummary[]> {
  const { db, docs } = ctx;
  const hosts = hostsAt(db, scopes, seq);
  const latestRun = latestRunByScope(ctx, scopes, seq);
  // Drift window: the scope's own last 30 commits (inventories run on independent schedules).
  const windowStmt = db.prepare(
    'SELECT seq FROM (SELECT DISTINCT seq FROM host_revs WHERE scope_id = ? AND seq <= ?) ORDER BY seq DESC LIMIT 1 OFFSET 29',
  );
  const windows = new Map<number, number>();
  const windowFor = (sid: number) => {
    if (!windows.has(sid)) windows.set(sid, (windowStmt.get(sid, seq) as { seq: number } | undefined)?.seq ?? 0);
    return windows.get(sid)!;
  };

  const lastDrift = db.prepare(`
    SELECT h.seq, c.sha, c.ts FROM host_revs h JOIN commits c ON c.seq = h.seq
    WHERE h.scope_id = ? AND h.host = ? AND h.kind = 'static' AND h.prev_blob IS NOT NULL AND h.seq <= ?
    ORDER BY h.seq DESC LIMIT 1`);
  const driftCount = db.prepare(`
    SELECT COUNT(*) AS n FROM host_revs
    WHERE scope_id = ? AND host = ? AND kind = 'static' AND prev_blob IS NOT NULL AND seq > ? AND seq <= ?`);
  const latestSummary = db.prepare(
    'SELECT total FROM change_summary WHERE scope_id = ? AND host = ? AND kind = ? AND seq = ? AND status = \'changed\'',
  );
  const lastSeen = db.prepare(`
    SELECT c.ts, c.run_id FROM host_revs h JOIN commits c ON c.seq = h.seq
    WHERE h.scope_id = ? AND h.host = ? AND h.kind = 'dynamic' AND h.seq <= ? ORDER BY h.seq DESC LIMIT 1`);
  const metric = db.prepare(
    'SELECT value FROM metrics WHERE scope_id = ? AND host = ? AND key = ? AND seq <= ? ORDER BY seq DESC LIMIT 1',
  );
  const m = (sid: number, host: string, key: string) =>
    (metric.get(sid, host, key, seq) as { value: number } | undefined)?.value;

  return Promise.all(
    hosts.map(async ({ scopeId: sid, host }): Promise<HostSummary> => {
      const sdoc = (await docs.load(blobAt(db, sid, host, 'static', seq)))?.doc;
      const ddoc = (await docs.load(blobAt(db, sid, host, 'dynamic', seq)))?.doc;
      const f = (sdoc?.facts ?? {}) as Record<string, unknown>;
      const drift = lastDrift.get(sid, host, seq) as { seq: number; sha: string; ts: string } | undefined;
      const seen = lastSeen.get(sid, host, seq) as { ts: string; run_id: string | null } | undefined;
      const run = latestRun.get(sid);
      const failed = !!run && Object.hasOwn(run.failedHosts, host);
      const errs = Array.isArray(ddoc?.collection_errors) ? (ddoc.collection_errors as unknown[]).map(String) : [];
      return {
        ...scopes.ref(sid),
        host,
        os: [str(f.distribution), str(f.distribution_version)].filter(Boolean).join(' ') || undefined,
        kernel: str(f.kernel),
        arch: str(f.architecture),
        virtualization: [str(f.virtualization_type), str(f.virtualization_role)].filter(Boolean).join(' / ') || undefined,
        lastSeen: str(ddoc?.collected_at) ?? seen?.ts,
        lastRunId: str(ddoc?.run_id) ?? seen?.run_id ?? undefined,
        lastDriftAt: drift?.ts,
        lastDriftSha: drift?.sha,
        driftCount30: (driftCount.get(sid, host, windowFor(sid), seq) as { n: number }).n,
        latestStaticChanges: (latestSummary.get(sid, host, 'static', seq) as { total: number } | undefined)?.total ?? 0,
        latestDynamicChanges: (latestSummary.get(sid, host, 'dynamic', seq) as { total: number } | undefined)?.total ?? 0,
        failed,
        collectionErrors: errs,
        lastRun: run && {
          runId: run.runId,
          ts: run.ts,
          failure: failed ? run.failedHosts[host] : undefined,
          notes: run.notes[host] ?? [],
        },
        uptimeSeconds: m(sid, host, 'uptime_seconds'),
        loadavg1: m(sid, host, 'loadavg.1m'),
        memUsedPct: m(sid, host, 'memory.used_pct'),
        maxMountUsedPct: m(sid, host, 'mount.max_used_pct'),
      };
    }),
  );
}
