import type { HostSummary } from '@factotum/core';
import { blobAt, hostsAt, type Ctx } from '../context.js';

const str = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v));

/** Inventory row per host at a commit: identity from static facts, vitals from metrics. */
export async function hostSummaries(ctx: Ctx, seq: number): Promise<HostSummary[]> {
  const { db, docs } = ctx;
  const hosts = hostsAt(db, seq);
  const lastRun = db.prepare('SELECT failed_hosts FROM runs WHERE seq <= ? ORDER BY seq DESC LIMIT 1').get(seq) as
    | { failed_hosts: string }
    | undefined;
  const failed = new Set(Object.keys(lastRun ? JSON.parse(lastRun.failed_hosts) : {}));
  const window = (db.prepare('SELECT seq FROM commits WHERE seq <= ? ORDER BY seq DESC LIMIT 1 OFFSET 29').get(seq) as
    | { seq: number }
    | undefined)?.seq ?? 0;

  const lastDrift = db.prepare(`
    SELECT h.seq, c.sha, c.ts FROM host_revs h JOIN commits c ON c.seq = h.seq
    WHERE h.host = ? AND h.kind = 'static' AND h.prev_blob IS NOT NULL AND h.seq <= ?
    ORDER BY h.seq DESC LIMIT 1`);
  const driftCount = db.prepare(`
    SELECT COUNT(*) AS n FROM host_revs
    WHERE host = ? AND kind = 'static' AND prev_blob IS NOT NULL AND seq > ? AND seq <= ?`);
  const latestSummary = db.prepare(
    'SELECT total FROM change_summary WHERE host = ? AND kind = ? AND seq = ? AND status = \'changed\'',
  );
  const lastSeen = db.prepare(`
    SELECT c.ts, c.run_id FROM host_revs h JOIN commits c ON c.seq = h.seq
    WHERE h.host = ? AND h.kind = 'dynamic' AND h.seq <= ? ORDER BY h.seq DESC LIMIT 1`);
  const metric = db.prepare(
    'SELECT value FROM metrics WHERE host = ? AND key = ? AND seq <= ? ORDER BY seq DESC LIMIT 1',
  );
  const m = (host: string, key: string) =>
    (metric.get(host, key, seq) as { value: number } | undefined)?.value;

  return Promise.all(
    hosts.map(async (host): Promise<HostSummary> => {
      const sdoc = (await docs.load(blobAt(db, host, 'static', seq)))?.doc;
      const ddoc = (await docs.load(blobAt(db, host, 'dynamic', seq)))?.doc;
      const f = (sdoc?.facts ?? {}) as Record<string, unknown>;
      const drift = lastDrift.get(host, seq) as { seq: number; sha: string; ts: string } | undefined;
      const seen = lastSeen.get(host, seq) as { ts: string; run_id: string | null } | undefined;
      const errs = Array.isArray(ddoc?.collection_errors) ? (ddoc.collection_errors as unknown[]).map(String) : [];
      return {
        host,
        os: [str(f.distribution), str(f.distribution_version)].filter(Boolean).join(' ') || undefined,
        kernel: str(f.kernel),
        arch: str(f.architecture),
        virtualization: [str(f.virtualization_type), str(f.virtualization_role)].filter(Boolean).join(' / ') || undefined,
        lastSeen: str(ddoc?.collected_at) ?? seen?.ts,
        lastRunId: str(ddoc?.run_id) ?? seen?.run_id ?? undefined,
        lastDriftAt: drift?.ts,
        lastDriftSha: drift?.sha,
        driftCount30: (driftCount.get(host, window, seq) as { n: number }).n,
        latestStaticChanges: (latestSummary.get(host, 'static', seq) as { total: number } | undefined)?.total ?? 0,
        latestDynamicChanges: (latestSummary.get(host, 'dynamic', seq) as { total: number } | undefined)?.total ?? 0,
        failed: failed.has(host),
        collectionErrors: errs,
        uptimeSeconds: m(host, 'uptime_seconds'),
        loadavg1: m(host, 'loadavg.1m'),
        memUsedPct: m(host, 'memory.used_pct'),
        maxMountUsedPct: m(host, 'mount.max_used_pct'),
      };
    }),
  );
}
