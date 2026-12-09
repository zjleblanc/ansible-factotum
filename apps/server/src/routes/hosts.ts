import {
  childViews,
  countStatuses,
  findNode,
  nodeValue,
  packageRows,
  parsePath,
  searchTree,
  serviceRows,
  viewNode,
  type FactKind,
  type HostHistory,
  type HostMetrics,
  type MetricPoint,
  type SearchResponse,
  type SoftwareResponse,
  type TreeResponse,
} from '@factotum/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { blobAt, headRow, isPinned, parseKind, previousCommit, resolveRev, type CommitRow, type Ctx } from '../context.js';
import { resolveHost, resolveScope, scopeInfos } from '../scope.js';
import { hostSummaries } from './hosts-summary.js';
import { toSummary, type SummaryRow } from './runs.js';

export function hostRoutes(ctx: Ctx) {
  const app = new Hono();
  const { db, docs, indexer } = ctx;

  /**
   * The comparison side of an `at`/`compare` pair: `prev` (the commit before `at`), `none`,
   * `lastchange` (the blob before this host's most recent change at or before `at`), or a revision.
   */
  function resolveCompare(scopeId: number, host: string, kind: FactKind, at: CommitRow, cmpQ: string) {
    let cmpSha: string | null = null;
    let cmpBlob: string | null = null;
    if (cmpQ === 'lastchange') {
      const r = db
        .prepare(
          `SELECT h.prev_blob, c.sha FROM host_revs h JOIN commits c ON c.seq = h.seq
           WHERE h.scope_id = ? AND h.host = ? AND h.kind = ? AND h.seq <= ? AND h.prev_blob IS NOT NULL ORDER BY h.seq DESC LIMIT 1`,
        )
        .get(scopeId, host, kind, at.seq) as { prev_blob: string; sha: string } | undefined;
      if (r) {
        cmpBlob = r.prev_blob;
        const prev = previousCommit(db, (db.prepare('SELECT seq FROM commits WHERE sha = ?').get(r.sha) as { seq: number }).seq);
        cmpSha = prev?.sha ?? null;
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

  /** Organization → Inventory tree the caller may see (scope picker). */
  app.get('/scopes', (c) => {
    c.header('Cache-Control', 'no-cache');
    return c.json(scopeInfos(c, db));
  });

  app.get('/hosts', async (c) => {
    const head = headRow(db);
    if (!head) return c.json([]);
    c.header('Cache-Control', 'no-cache');
    return c.json(await hostSummaries(ctx, resolveScope(c, db), head.seq));
  });

  const H = '/hosts/:org/:inventory/:host';

  /**
   * Revisions where this host's fact files changed (newest first). Cheap: read
   * from host_revs, which is complete for all history after Tier 0. Diff
   * summaries are attached where indexed; pass `summaries=1` to index on demand.
   */
  app.get(`${H}/history`, async (c) => {
    const h = resolveHost(c, db);
    const { host, scopeId } = h;
    const ref = { org: h.org, inventory: h.inventory, host };
    const kindQ = c.req.query('kind');
    const kinds: FactKind[] = kindQ ? [parseKind(kindQ)] : ['static', 'dynamic'];
    const limit = Math.min(Number(c.req.query('limit') ?? 50), 500);
    const cursor = Number(c.req.query('cursor') ?? Number.MAX_SAFE_INTEGER);
    const driftOnly = c.req.query('drift') === '1';
    const rows = db
      .prepare(
        `SELECT h.seq, h.kind, h.blob, h.prev_blob, c.sha, c.ts, c.run_id, c.message, c.indexed
         FROM host_revs h JOIN commits c ON c.seq = h.seq
         WHERE h.scope_id = ? AND h.host = ? AND h.kind IN (${kinds.map(() => '?').join(',')}) AND h.seq < ?
         ${driftOnly ? 'AND h.prev_blob IS NOT NULL' : ''}
         ORDER BY h.seq DESC, h.kind DESC LIMIT ?`,
      )
      .all(scopeId, host, ...kinds, cursor, limit + 1) as {
      seq: number;
      kind: FactKind;
      blob: string | null;
      prev_blob: string | null;
      sha: string;
      ts: string;
      run_id: string | null;
      message: string;
      indexed: number;
    }[];
    const page = rows.slice(0, limit);
    if (c.req.query('summaries') === '1') {
      for (const r of page) if (!r.indexed) await indexer.ensureIndexed(r.seq);
    }
    const sumStmt = db.prepare('SELECT * FROM change_summary WHERE seq = ? AND scope_id = ? AND host = ? AND kind = ?');
    return c.json<HostHistory>({
      ...ref,
      revisions: page.map((r) => {
        const s = sumStmt.get(r.seq, scopeId, host, r.kind) as SummaryRow | undefined;
        return {
          sha: r.sha,
          ts: r.ts,
          runId: r.run_id,
          message: r.message,
          kind: r.kind,
          blob: r.blob,
          summary: s ? toSummary(s) : undefined,
        };
      }),
      nextCursor: rows.length > limit ? String(page.at(-1)!.seq) : null,
    });
  });

  /**
   * Lazy merged tree. `at` defaults to HEAD; `compare` defaults to the previous
   * commit (HEAD~1). `compare=none` gives a plain tree; `compare=lastchange`
   * compares against the blob before this host's most recent change.
   */
  app.get(`${H}/tree`, async (c) => {
    const h = resolveHost(c, db);
    const { host, scopeId } = h;
    const ref = { org: h.org, inventory: h.inventory, host };
    const kind = parseKind(c.req.query('kind'));
    const at = resolveRev(db, c.req.query('at'));
    const cmpQ = c.req.query('compare') ?? 'prev';
    const atBlob = blobAt(db, scopeId, host, kind, at.seq);
    const { cmpSha, cmpBlob } = resolveCompare(scopeId, host, kind, at, cmpQ);
    const usingCompare = cmpQ !== 'none' && cmpSha !== null;
    const t = await docs.tree(atBlob, usingCompare ? cmpBlob : null);
    if (!t) throw new HTTPException(404, { message: `No ${kind} facts for ${host} at ${at.sha.slice(0, 8)}` });

    const pathQ = c.req.query('path') ?? '';
    const tokens = pathQ ? parsePath(pathQ) : [];
    const node = findNode(t.root, tokens);
    if (!node) throw new HTTPException(404, { message: `Path not found: ${pathQ}` });
    const withValue = c.req.query('values') === '1';

    if (isPinned(c.req.query('at')) && (cmpQ === 'none' || isPinned(cmpQ))) {
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    }
    return c.json<TreeResponse>({
      ...ref,
      kind,
      at: at.sha,
      compare: usingCompare ? cmpSha : null,
      node: viewNode(node, t.ifaces),
      children: childViews(node, { changedOnly: c.req.query('changedOnly') === '1' }, t.ifaces),
      value: withValue ? nodeValue(node, 'after') : undefined,
      beforeValue: withValue && usingCompare ? nodeValue(node, 'before') : undefined,
    });
  });

  /**
   * Package or service table from the static document at `at`, beside `compare`
   * (same choices as the tree; default `prev`). Rows are sorted by name.
   */
  app.get(`${H}/software`, async (c) => {
    const h = resolveHost(c, db);
    const { host, scopeId } = h;
    const ref = { org: h.org, inventory: h.inventory, host };
    const type = c.req.query('type');
    if (type !== 'packages' && type !== 'services') throw new HTTPException(400, { message: 'type must be packages or services' });
    const at = resolveRev(db, c.req.query('at'));
    const cmpQ = c.req.query('compare') ?? 'prev';
    const atDoc = (await docs.load(blobAt(db, scopeId, host, 'static', at.seq)))?.doc as Record<string, unknown> | undefined;
    if (!atDoc) throw new HTTPException(404, { message: `No static facts for ${host} at ${at.sha.slice(0, 8)}` });
    const { cmpSha, cmpBlob } = resolveCompare(scopeId, host, 'static', at, cmpQ);
    const usingCompare = cmpQ !== 'none' && cmpSha !== null;
    const cmpDoc = usingCompare ? ((await docs.load(cmpBlob))?.doc as Record<string, unknown> | undefined) : undefined;
    const after = atDoc[type];
    // A comparison revision without the host (new host) compares against an empty map.
    const before = usingCompare ? (cmpDoc?.[type] ?? {}) : null;
    const rows = type === 'packages' ? packageRows(after, before) : serviceRows(after, before);

    if (isPinned(c.req.query('at')) && (cmpQ === 'none' || isPinned(cmpQ))) {
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    }
    return c.json<SoftwareResponse>({
      ...ref,
      type,
      at: at.sha,
      compare: usingCompare ? cmpSha : null,
      atTs: at.ts,
      compareTs: usingCompare ? ((db.prepare('SELECT ts FROM commits WHERE sha = ?').get(cmpSha) as { ts: string } | undefined)?.ts ?? null) : null,
      collected: !!after && typeof after === 'object' && Object.keys(after).length > 0,
      counts: countStatuses(rows),
      ...(type === 'packages' ? { packages: rows as SoftwareResponse['packages'] } : { services: rows as SoftwareResponse['services'] }),
    });
  });

  app.get(`${H}/search`, async (c) => {
    const h = resolveHost(c, db);
    const { host, scopeId } = h;
    const ref = { org: h.org, inventory: h.inventory, host };
    const kind = parseKind(c.req.query('kind'));
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 2) return c.json<SearchResponse>({ hits: [] });
    const at = resolveRev(db, c.req.query('at'));
    const t = await docs.tree(blobAt(db, scopeId, host, kind, at.seq), null);
    return c.json<SearchResponse>({ hits: t ? searchTree(t.root, q, 200) : [] });
  });

  app.get(`${H}/metrics`, (c) => {
    const h = resolveHost(c, db);
    const { host, scopeId } = h;
    const ref = { org: h.org, inventory: h.inventory, host };
    const limit = Math.min(Number(c.req.query('limit') ?? 200), 5000);
    const keys = (c.req.query('keys') ?? 'loadavg.1m,loadavg.5m,memory.used_pct,mount.max_used_pct,uptime_seconds')
      .split(',')
      .filter(Boolean);
    const stmt = db.prepare(
      `SELECT m.ts, c.sha, m.value FROM metrics m JOIN commits c ON c.seq = m.seq
       WHERE m.scope_id = ? AND m.host = ? AND m.key = ? ORDER BY m.seq DESC LIMIT ?`,
    );
    const series: Record<string, MetricPoint[]> = {};
    for (const k of keys) series[k] = (stmt.all(scopeId, host, k, limit) as unknown as MetricPoint[]).reverse();
    return c.json<HostMetrics>({ ...ref, series });
  });

  return app;
}
