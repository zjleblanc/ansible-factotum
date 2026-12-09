import type { DiffSummary, FactKind, RunDetail, RunSummary } from '@factotum/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { toRun, type Ctx, type RunRow } from '../context.js';

export interface SummaryRow {
  host: string;
  kind: FactKind;
  status: string;
  total: number;
  adds: number;
  removes: number;
  modifies: number;
  categories: string;
}

export const toSummary = (r: SummaryRow): DiffSummary => ({
  total: r.total,
  ops: { add: r.adds, remove: r.removes, modify: r.modifies },
  categories: JSON.parse(r.categories),
});

export function runRoutes(ctx: Ctx) {
  const app = new Hono();
  const { db, indexer } = ctx;

  /** Cursor pagination over runs, newest first. `cursor` is the seq to start below. */
  app.get('/runs', (c) => {
    const limit = Math.min(Number(c.req.query('limit') ?? 50), 200);
    const cursor = Number(c.req.query('cursor') ?? Number.MAX_SAFE_INTEGER);
    const rows = db.prepare('SELECT * FROM runs WHERE seq < ? ORDER BY seq DESC LIMIT ?').all(cursor, limit + 1) as unknown as RunRow[];
    const page = rows.slice(0, limit);
    return c.json<{ runs: RunSummary[]; nextCursor: string | null }>({
      runs: page.map(toRun),
      nextCursor: rows.length > limit ? String(page.at(-1)!.seq) : null,
    });
  });

  app.get('/runs/:runId', async (c) => {
    const row = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(c.req.param('runId')) as RunRow | undefined;
    if (!row) throw new HTTPException(404, { message: 'Run not found' });
    await indexer.ensureIndexed(row.seq);
    const sums = db
      .prepare('SELECT * FROM change_summary WHERE seq = ? ORDER BY kind DESC, total DESC, host')
      .all(row.seq) as unknown as SummaryRow[];
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    return c.json<RunDetail>({
      ...toRun(row),
      hosts: sums.map((s) => ({ host: s.host, kind: s.kind, summary: toSummary(s) })),
    });
  });

  return app;
}
