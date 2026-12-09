import type { Category, HeatCell, Overview } from '@factotum/core';
import { Hono } from 'hono';
import { headRow, toCommit, toRun, type CommitRow, type Ctx, type RunRow } from '../context.js';
import { hostSummaries } from './hosts-summary.js';

export function overviewRoutes(ctx: Ctx) {
  const app = new Hono();
  const { db, cfg, indexer } = ctx;

  app.get('/overview', async (c) => {
    const head = headRow(db);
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

    const runs = (db.prepare('SELECT * FROM runs ORDER BY seq DESC LIMIT 30').all() as unknown as RunRow[]).map(toRun);
    const lastRun = runs[0] ?? null;
    const hosts = await hostSummaries(ctx, head.seq);

    // Heatmap: hosts × last N commits. Drift presence comes from host_revs
    // (exact, available before indexing); magnitude from change_summary.
    const cols = (db.prepare('SELECT * FROM commits ORDER BY seq DESC LIMIT ?').all(cfg.heatmapRuns) as unknown as CommitRow[]).reverse();
    const minSeq = cols[0]?.seq ?? 0;
    const revs = db
      .prepare(
        `SELECT h.host, h.seq, s.total, s.status FROM host_revs h
         LEFT JOIN change_summary s ON s.seq = h.seq AND s.host = h.host AND s.kind = h.kind
         WHERE h.kind = 'static' AND h.seq >= ?`,
      )
      .all(minSeq) as { host: string; seq: number; total: number | null; status: string | null }[];
    const revMap = new Map(revs.map((r) => [`${r.host}@${r.seq}`, r]));
    const failedBySeq = new Map(
      (db.prepare('SELECT seq, failed_hosts FROM runs WHERE seq >= ?').all(minSeq) as { seq: number; failed_hosts: string }[]).map(
        (r) => [r.seq, new Set(Object.keys(JSON.parse(r.failed_hosts)))],
      ),
    );
    const hostNames = hosts.map((h) => h.host);
    const cells: HeatCell[] = [];
    for (const col of cols) {
      for (const host of hostNames) {
        const r = revMap.get(`${host}@${col.seq}`);
        cells.push({
          host,
          sha: col.sha,
          runId: col.run_id,
          // -1 = file changed but not yet indexed (magnitude unknown)
          changes: r ? (r.total ?? -1) : 0,
          status: r ? ((r.status as HeatCell['status']) ?? 'changed') : undefined,
          failed: failedBySeq.get(col.seq)?.has(host) ?? false,
          indexed: !!col.indexed,
        });
      }
    }

    const lastCol = cols.at(-1);
    const staticLast = lastCol
      ? ((db
          .prepare("SELECT COALESCE(SUM(total),0) AS n, COUNT(*) AS h FROM change_summary WHERE seq = ? AND kind = 'static' AND status = 'changed' AND total > 0")
          .get(lastCol.seq) as { n: number; h: number }))
      : { n: 0, h: 0 };

    const window = (db.prepare('SELECT seq FROM commits ORDER BY seq DESC LIMIT 1 OFFSET 29').get() as { seq: number } | undefined)?.seq ?? 0;
    const topCategories = (
      db
        .prepare(
          `SELECT category, COUNT(*) AS count FROM changes c
           JOIN change_summary s ON s.seq = c.seq AND s.host = c.host AND s.kind = c.kind
           WHERE c.kind = 'static' AND c.seq >= ? AND s.status = 'changed'
           GROUP BY category ORDER BY count DESC`,
        )
        .all(window) as { category: Category; count: number }[]
    ).map((r) => ({ category: r.category, count: r.count }));
    const topPaths = db
      .prepare(
        `SELECT c.path, COUNT(DISTINCT c.host) AS hosts, COUNT(*) AS count FROM changes c
         JOIN change_summary s ON s.seq = c.seq AND s.host = c.host AND s.kind = c.kind
         WHERE c.kind = 'static' AND c.seq >= ? AND s.status = 'changed'
         GROUP BY c.path ORDER BY hosts DESC, count DESC LIMIT 15`,
      )
      .all(window) as { path: string; hosts: number; count: number }[];

    const totals = {
      hosts: hosts.length,
      runs: (db.prepare('SELECT COUNT(*) AS n FROM runs').get() as { n: number }).n,
      commits: (db.prepare('SELECT COUNT(*) AS n FROM commits').get() as { n: number }).n,
      driftedLastRun: staticLast.h,
      failedLastRun: lastRun?.failed ?? 0,
      staticChangesLastRun: staticLast.n,
    };

    c.header('Cache-Control', 'no-cache');
    return c.json<Overview>({
      head: toCommit(head),
      totals,
      lastRun,
      recentRuns: runs,
      heatmap: { shas: cols.map(toCommit), hosts: hostNames, cells },
      topCategories,
      topPaths: topPaths.map((p) => ({ path: p.path, hosts: p.hosts, count: p.count })),
      hosts,
      index: indexer.status,
    });
  });

  return app;
}
