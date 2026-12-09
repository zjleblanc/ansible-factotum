import { type Category, type HeatCell, type Overview } from '@factotum/core';
import { Hono } from 'hono';
import { headRow, toCommit, toRun, type CommitRow, type Ctx, type RunRow } from '../context.js';
import { resolveScope } from '../scope.js';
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
        topPaths: [],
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
    const topPaths = db
      .prepare(
        `SELECT c.path, COUNT(DISTINCT c.scope_id || '/' || c.host) AS hosts, COUNT(*) AS count FROM changes c
         JOIN change_summary s ON s.seq = c.seq AND s.scope_id = c.scope_id AND s.host = c.host AND s.kind = c.kind
         WHERE c.kind = 'static' AND c.seq >= ? AND s.status = 'changed' AND ${wc.sql}
         GROUP BY c.path ORDER BY hosts DESC, count DESC LIMIT 15`,
      )
      .all(window, ...wc.params) as { path: string; hosts: number; count: number }[];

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
      topPaths: topPaths.map((p) => ({ path: p.path, hosts: p.hosts, count: p.count })),
      hosts,
      index: indexer.status,
    });
  });

  return app;
}
