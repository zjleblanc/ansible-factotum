import type { DiffSummary, FactKind, RunDetail, RunSummary } from '@factotum/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { toRun, type Ctx, type RunRow } from '../context.js';
import { allowedSet, resolveRunScope, resolveScope } from '../scope.js';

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

  /**
   * Cursor pagination over runs in `?org=&inventory=`, newest first. `cursor` is
   * `<seq>` or `<seq>:<scope_id>` (several inventories can share a commit seq only
   * in hand-made commits, but keep the order total anyway).
   */
  app.get('/runs', (c) => {
    const scopes = resolveScope(c, db);
    const w = scopes.where();
    const limit = Math.min(Number(c.req.query('limit') ?? 50), 200);
    const [cs, cid] = (c.req.query('cursor') ?? '').split(':');
    const cursorSeq = cs ? Number(cs) : Number.MAX_SAFE_INTEGER;
    const cursorId = cid ? Number(cid) : Number.MAX_SAFE_INTEGER;
    const rows = db
      .prepare(
        `SELECT * FROM runs WHERE (seq < ? OR (seq = ? AND scope_id < ?)) AND ${w.sql}
         ORDER BY seq DESC, scope_id DESC LIMIT ?`,
      )
      .all(cursorSeq, cursorSeq, cursorId, ...w.params, limit + 1) as unknown as RunRow[];
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return c.json<{ runs: RunSummary[]; nextCursor: string | null }>({
      runs: page.map((r) => toRun(r, scopes)),
      nextCursor: rows.length > limit && last ? `${last.seq}:${last.scope_id}` : null,
    });
  });

  app.get('/runs/:org/:inventory/:runId', async (c) => {
    const scope = resolveRunScope(c, db);
    const row = db.prepare('SELECT * FROM runs WHERE scope_id = ? AND run_id = ?').get(scope.id, c.req.param('runId')) as
      | RunRow
      | undefined;
    if (!row) throw new HTTPException(404, { message: 'Run not found' });
    await indexer.ensureIndexed(row.seq);
    const sums = db
      .prepare('SELECT * FROM change_summary WHERE seq = ? AND scope_id = ? ORDER BY kind DESC, total DESC, host')
      .all(row.seq, scope.id) as unknown as SummaryRow[];
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    return c.json<RunDetail>({
      ...toRun(row, allowedSet(c, db)),
      hosts: sums.map((s) => ({ host: s.host, kind: s.kind, summary: toSummary(s) })),
    });
  });

  return app;
}
