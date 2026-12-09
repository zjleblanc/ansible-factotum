import { factFamily, type Category, type ChangeOp, type DriftFamily, type HeatCell, type Overview } from '@factotum/core';
import { Hono } from 'hono';
import { headRow, toCommit, toRun, type CommitRow, type Ctx, type RunRow } from '../context.js';
import { resolveScope, type ScopeSet } from '../scope.js';
import { hostSummaries } from './hosts-summary.js';

export function overviewRoutes(ctx: Ctx) {
  const app = new Hono();
  const { db, cfg, indexer } = ctx;

  /** Dashboard for the scopes selected by `?org=&inventory=` (default: everything allowed). */
  app.get('/overview', async (c) => {
    const head = headRow(db);
    const scopes = resolveScope(c, db);
    c.header('Cache-Control', 'no-cache');
    if (!head) {
      return c.json<Overview>({
        head: null,
        totals: { hosts: 0, runs: 0, commits: 0, driftedLastRun: 0, failedLastRun: 0, staticChangesLastRun: 0 },
        lastRun: null,
        recentRuns: [],
        heatmap: { shas: [], hosts: [], cells: [] },
        topCategories: [],
        drift: { window: [], families: [] },
        hosts: [],
        index: indexer.status,
      });
    }
    const w = scopes.where();
    const wr = scopes.where('r.scope_id');

    const runs = (db.prepare(`SELECT * FROM runs WHERE ${w.sql} ORDER BY seq DESC LIMIT 30`).all(...w.params) as unknown as RunRow[]).map(
      (r) => toRun(r, scopes),
    );
    const lastRun = runs[0] ?? null;
    const hosts = await hostSummaries(ctx, scopes, head.seq);

    // Commits that touched the selected scopes (host files or run logs).
    const scopeCommits = `SELECT seq FROM host_revs WHERE ${w.sql} UNION SELECT seq FROM runs WHERE ${w.sql}`;
    const scopeParams = [...w.params, ...w.params];

    // Heatmap: hosts × last N commits in scope. Drift presence comes from host_revs
    // (exact, available before indexing); magnitude from change_summary.
    const cols = (
      db
        .prepare(`SELECT * FROM commits WHERE seq IN (${scopeCommits}) ORDER BY seq DESC LIMIT ?`)
        .all(...scopeParams, cfg.heatmapRuns) as unknown as CommitRow[]
    ).reverse();
    const minSeq = cols[0]?.seq ?? Number.MAX_SAFE_INTEGER;
    const revs = db
      .prepare(
        `SELECT h.scope_id, h.host, h.seq, s.total, s.status FROM host_revs h
         LEFT JOIN change_summary s ON s.seq = h.seq AND s.scope_id = h.scope_id AND s.host = h.host AND s.kind = h.kind
         WHERE h.kind = 'static' AND h.seq >= ? AND ${scopes.where('h.scope_id').sql}`,
      )
      .all(minSeq, ...w.params) as { scope_id: number; host: string; seq: number; total: number | null; status: string | null }[];
    const revMap = new Map(revs.map((r) => [`${r.scope_id}:${r.host}@${r.seq}`, r]));
    const failedBySeq = new Map<string, Set<string>>();
    for (const r of db
      .prepare(`SELECT r.scope_id, r.seq, r.failed_hosts FROM runs r WHERE r.seq >= ? AND ${wr.sql}`)
      .all(minSeq, ...wr.params) as { scope_id: number; seq: number; failed_hosts: string }[]) {
      failedBySeq.set(`${r.scope_id}@${r.seq}`, new Set(Object.keys(JSON.parse(r.failed_hosts))));
    }
    const rows = hosts.map((h) => ({ ref: { org: h.org, inventory: h.inventory, host: h.host }, sid: scopes.idOf(h)! }));
    const cells: HeatCell[] = [];
    for (const col of cols) {
      for (const { ref, sid } of rows) {
        const r = revMap.get(`${sid}:${ref.host}@${col.seq}`);
        cells.push({
          ...ref,
          sha: col.sha,
          runId: col.run_id,
          // -1 = file changed but not yet indexed (magnitude unknown)
          changes: r ? (r.total ?? -1) : 0,
          status: r ? ((r.status as HeatCell['status']) ?? 'changed') : undefined,
          failed: failedBySeq.get(`${sid}@${col.seq}`)?.has(ref.host) ?? false,
          indexed: !!col.indexed,
        });
      }
    }

    // "Last run" totals: each inventory's latest run, summed (inventories run on their own schedules).
    const latestPerScope = db
      .prepare(
        `SELECT r.scope_id, r.seq, r.failed FROM runs r
         WHERE ${wr.sql} AND r.seq = (SELECT MAX(seq) FROM runs x WHERE x.scope_id = r.scope_id)`,
      )
      .all(...wr.params) as { scope_id: number; seq: number; failed: number }[];
    let driftedLastRun = 0;
    let staticChangesLastRun = 0;
    const lastSum = db.prepare(
      `SELECT COALESCE(SUM(total),0) AS n, COUNT(*) AS h FROM change_summary
       WHERE seq = ? AND scope_id = ? AND kind = 'static' AND status = 'changed' AND total > 0`,
    );
    for (const r of latestPerScope) {
      const x = lastSum.get(r.seq, r.scope_id) as { n: number; h: number };
      driftedLastRun += x.h;
      staticChangesLastRun += x.n;
    }

    // Category/path rollups over the last 30 commits in scope.
    const window =
      (db.prepare(`SELECT seq FROM commits WHERE seq IN (${scopeCommits}) ORDER BY seq DESC LIMIT 1 OFFSET 29`).get(...scopeParams) as
        | { seq: number }
        | undefined)?.seq ?? 0;
    const wc = scopes.where('c.scope_id');
    const topCategories = (
      db
        .prepare(
          `SELECT category, COUNT(*) AS count FROM changes c
           JOIN change_summary s ON s.seq = c.seq AND s.scope_id = c.scope_id AND s.host = c.host AND s.kind = c.kind
           WHERE c.kind = 'static' AND c.seq >= ? AND s.status = 'changed' AND ${wc.sql}
           GROUP BY category ORDER BY count DESC`,
        )
        .all(window, ...wc.params) as { category: Category; count: number }[]
    ).map((r) => ({ category: r.category, count: r.count }));
    const drift = driftFamilies(ctx, scopes, window, scopeCommits, scopeParams);

    const totals = {
      hosts: hosts.length,
      runs: (db.prepare(`SELECT COUNT(*) AS n FROM runs WHERE ${w.sql}`).get(...w.params) as { n: number }).n,
      commits: (db.prepare(`SELECT COUNT(*) AS n FROM (${scopeCommits})`).get(...scopeParams) as { n: number }).n,
      driftedLastRun,
      failedLastRun: latestPerScope.reduce((n, r) => n + r.failed, 0),
      staticChangesLastRun,
    };

    return c.json<Overview>({
      // Latest commit that touched the selected scopes (the store head may belong to another inventory).
      head: toCommit(cols.at(-1) ?? head),
      totals,
      lastRun,
      recentRuns: runs,
      heatmap: { shas: cols.map(toCommit), hosts: rows.map((r) => r.ref), cells },
      topCategories,
      drift,
      hosts,
      index: indexer.status,
    });
  });

  return app;
}

/**
 * Static drift in the window folded into fact families, ranked by spread (hosts),
 * then persistence (commits). Leaf-level ranking is dominated by one noisy list.
 */
function driftFamilies(
  ctx: Ctx,
  scopes: ScopeSet,
  window: number,
  scopeCommits: string,
  scopeParams: (string | number)[],
  limit = 6,
): Overview['drift'] {
  const { db } = ctx;
  const cols = db
    .prepare(`SELECT * FROM commits WHERE seq IN (${scopeCommits}) AND seq >= ? ORDER BY seq`)
    .all(...scopeParams, window) as unknown as CommitRow[];
  const colIndex = new Map(cols.map((c, i) => [c.seq, i]));
  const wc = scopes.where('c.scope_id');
  const rows = db
    .prepare(
      `SELECT c.path, c.category, c.scope_id, c.host, c.seq, COUNT(*) AS n, MAX(c.rowid) AS last FROM changes c
       JOIN change_summary s ON s.seq = c.seq AND s.scope_id = c.scope_id AND s.host = c.host AND s.kind = c.kind
       WHERE c.kind = 'static' AND c.seq >= ? AND s.status = 'changed' AND ${wc.sql}
       GROUP BY c.path, c.scope_id, c.host, c.seq`,
    )
    .all(window, ...wc.params) as { path: string; category: Category; scope_id: number; host: string; seq: number; n: number; last: number }[];

  interface Acc {
    category: Category;
    hosts: Set<string>;
    members: Set<string>;
    changes: number;
    perCommit: Map<number, Set<string>>;
    last: { seq: number; rowid: number };
  }
  const fams = new Map<string, Acc>();
  for (const r of rows) {
    const { key, member } = factFamily(r.path, r.category);
    let f = fams.get(key);
    if (!f) {
      f = { category: r.category, hosts: new Set(), members: new Set(), changes: 0, perCommit: new Map(), last: { seq: -1, rowid: -1 } };
      fams.set(key, f);
    }
    const hk = `${r.scope_id}/${r.host}`;
    f.hosts.add(hk);
    if (member !== undefined) f.members.add(`${hk}/${member}`);
    f.changes += r.n;
    if (!f.perCommit.has(r.seq)) f.perCommit.set(r.seq, new Set());
    f.perCommit.get(r.seq)!.add(hk);
    if (r.seq > f.last.seq || (r.seq === f.last.seq && r.last > f.last.rowid)) f.last = { seq: r.seq, rowid: r.last };
  }

  const ranked = [...fams.entries()]
    .sort(([, a], [, b]) => b.hosts.size - a.hosts.size || b.perCommit.size - a.perCommit.size || b.changes - a.changes)
    .slice(0, limit);
  const latestStmt = db.prepare(
    `SELECT c.scope_id, c.host, c.path, c.op, c.old, c.new, k.sha, k.ts FROM changes c JOIN commits k ON k.seq = c.seq WHERE c.rowid = ?`,
  );
  const families: DriftFamily[] = ranked.map(([family, f]) => {
    const activity = cols.map(() => 0);
    for (const [seq, hs] of f.perCommit) {
      const i = colIndex.get(seq);
      if (i !== undefined) activity[i] = hs.size;
    }
    const l = latestStmt.get(f.last.rowid) as {
      scope_id: number; host: string; path: string; op: ChangeOp; old: string | null; new: string | null; sha: string; ts: string;
    };
    return {
      family,
      category: f.category,
      hosts: f.hosts.size,
      members: f.members.size,
      changes: f.changes,
      commits: f.perCommit.size,
      activity,
      latest: {
        ...scopes.ref(l.scope_id),
        host: l.host,
        path: l.path,
        op: l.op,
        old: l.old ?? undefined,
        new: l.new ?? undefined,
        sha: l.sha,
        ts: l.ts,
      },
    };
  });
  return { window: cols.map(toCommit), families };
}
