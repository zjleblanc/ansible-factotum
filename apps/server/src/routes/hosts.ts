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
  type HostCommit,
  type HostCommits,
  type ResolvedRevs,
  type SearchResponse,
  type SoftwareResponse,
  type SoftwareType,
  type TreeResponse,
} from '@factotum/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { Lru } from '../index/docs.js';
import { blobAt, diffBlobs, headRow, isPinned, parseKind, resolveCompare, resolveRev, type CommitRow, type Ctx } from '../context.js';
import { resolveHost, resolveScope, scopeInfos } from '../scope.js';
import { hostSummaries } from './hosts-summary.js';
import { toSummary, type SummaryRow } from './runs.js';

export function hostRoutes(ctx: Ctx) {
  const app = new Hono();
  const { db, docs, indexer } = ctx;

  /**
   * Package/service rows of the static doc `atBlob` beside `cmpBlob` (null `before` when not comparing;
   * a comparison revision without the host compares against an empty map). Shared by the table and its counts.
   */
  async function softwareRows(type: SoftwareType, atBlob: string | null, cmpBlob: string | null, usingCompare: boolean) {
    const atDoc = (await docs.load(atBlob))?.doc as Record<string, unknown> | undefined;
    if (!atDoc) return null;
    const cmpDoc = usingCompare ? ((await docs.load(cmpBlob))?.doc as Record<string, unknown> | undefined) : undefined;
    const after = atDoc[type];
    const before = usingCompare ? (cmpDoc?.[type] ?? {}) : null;
    return { after, rows: type === 'packages' ? packageRows(after, before) : serviceRows(after, before) };
  }

  /** Difference counts by blob pair (immutable). */
  const countCache = new Lru<string, number>(2000);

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
    const { cmpSha, cmpBlob } = resolveCompare(db, scopeId, host, kind, at, cmpQ);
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
    const { cmpSha, cmpBlob } = resolveCompare(db, scopeId, host, 'static', at, cmpQ);
    const usingCompare = cmpQ !== 'none' && cmpSha !== null;
    const sw = await softwareRows(type, blobAt(db, scopeId, host, 'static', at.seq), cmpBlob, usingCompare);
    if (!sw) throw new HTTPException(404, { message: `No static facts for ${host} at ${at.sha.slice(0, 8)}` });
    const { after, rows } = sw;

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

  /** Differences between two states in the view's units (package/service rows, or changed facts). */
  async function countFor(kind: FactKind, category: SoftwareType | undefined, atBlob: string, cmpBlob: string | null): Promise<number> {
    if (atBlob === cmpBlob) return 0;
    const key = `${category ?? kind}:${atBlob}:${cmpBlob ?? '-'}`;
    let n = countCache.get(key);
    if (n === undefined) {
      if (category) {
        const cs = countStatuses((await softwareRows(category, atBlob, cmpBlob, true))?.rows ?? []);
        n = cs.added + cs.removed + cs.changed;
      } else {
        n = (await diffBlobs(ctx, cmpBlob, atBlob)).length;
      }
      countCache.set(key, n);
    }
    return n;
  }

  /**
   * Choices for the host page's Current / Previous pickers: commits of the host's inventory (plus any
   * commit that changed the host) since its first collection, newest first, each with its number of
   * differences from the chosen Current revision. See `HostCommits` for the parameters.
   */
  app.get(`${H}/commits`, async (c) => {
    const { host, scopeId } = resolveHost(c, db);
    const catQ = c.req.query('category');
    if (catQ !== undefined && catQ !== 'packages' && catQ !== 'services') {
      throw new HTTPException(400, { message: 'category must be packages or services' });
    }
    const category: SoftwareType | undefined = catQ;
    const kind: FactKind = category ? 'static' : parseKind(c.req.query('kind'));
    const role = c.req.query('role') === 'compare' ? 'compare' : 'at';
    const currentQ = c.req.query('current') || 'HEAD';
    const changesOnly = role === 'compare' && c.req.query('changes') === '1';
    // Search: sha prefix or run id substring ("job #19425", "#19425" and "19425" all match "…-job19425").
    const q = (c.req.query('q') ?? '').toLowerCase().replace(/[%_\\#\s]/g, '');
    const limit = Math.max(1, Math.min(Number(c.req.query('limit') ?? 30), 100));
    let cursor = Number(c.req.query('cursor') ?? Number.MAX_SAFE_INTEGER);

    const first = (db.prepare('SELECT MIN(seq) AS s FROM host_revs WHERE scope_id = ? AND host = ? AND kind = ?').get(scopeId, host, kind) as {
      s: number | null;
    }).s;
    if (first === null) return c.json<HostCommits>({ commits: [], nextCursor: null });
    // Counts are always relative to Current; the Previous picker lists only commits older than it.
    const current = resolveRev(db, currentQ);
    const currentBlob = blobAt(db, scopeId, host, kind, current.seq);
    if (role === 'compare') cursor = Math.min(cursor, current.seq);

    const where = `c.seq >= ? AND c.seq < ?
      AND (h.seq IS NOT NULL ${changesOnly ? '' : 'OR EXISTS (SELECT 1 FROM runs r WHERE r.scope_id = ? AND r.seq = c.seq)'})
      ${q ? "AND (c.sha LIKE ? OR lower(coalesce(c.run_id, '')) LIKE ?)" : ''}`;
    const params = (before: number) => [
      scopeId, host, kind, first, before,
      ...(changesOnly ? [] : [scopeId]),
      ...(q ? [`${q}%`, `%${q}%`] : []),
    ];
    const stmt = db.prepare(
      `SELECT c.*, h.seq IS NOT NULL AS changed FROM commits c
       LEFT JOIN host_revs h ON h.scope_id = ? AND h.host = ? AND h.kind = ? AND h.seq = c.seq
       WHERE ${where} ORDER BY c.seq DESC LIMIT ?`,
    );

    const out: HostCommit[] = [];
    let exhausted = false;
    for (let scanned = 0; out.length < limit && scanned < 2000; ) {
      const rows = stmt.all(...params(cursor), limit) as unknown as (CommitRow & { changed: number })[];
      if (rows.length < limit) exhausted = true;
      for (const r of rows) {
        cursor = r.seq;
        scanned++;
        const blob = blobAt(db, scopeId, host, kind, r.seq);
        const count = currentBlob ? await countFor(kind, category, currentBlob, blob) : null;
        if (changesOnly && count === 0) continue;
        out.push({ sha: r.sha, ts: r.ts, runId: r.run_id, message: r.message, hostChanged: !!r.changed, count });
        if (out.length === limit) break;
      }
      if (exhausted) break;
    }
    // More if anything remains below the last commit scanned (filtered pages can come back short).
    const more = !!stmt.get(...params(cursor), 1);
    return c.json<HostCommits>({ commits: out, nextCursor: more ? String(cursor) : null });
  });

  /** What a Current / Previous selection resolves to (symbolic choices included), for picker labels. */
  app.get(`${H}/resolve`, (c) => {
    const { host, scopeId } = resolveHost(c, db);
    const kind = parseKind(c.req.query('kind'));
    const at = resolveRev(db, c.req.query('at'));
    const cmpQ = c.req.query('compare');
    const ref = (r: CommitRow) => ({ sha: r.sha, ts: r.ts, runId: r.run_id });
    let compare: ResolvedRevs['compare'] = null;
    if (cmpQ && cmpQ !== 'none') {
      const { cmpSha } = resolveCompare(db, scopeId, host, kind, at, cmpQ);
      const row = cmpSha ? (db.prepare('SELECT * FROM commits WHERE sha = ?').get(cmpSha) as CommitRow | undefined) : undefined;
      if (row) compare = ref(row);
    }
    if (isPinned(c.req.query('at')) && (!cmpQ || cmpQ === 'none' || isPinned(cmpQ))) {
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    }
    return c.json<ResolvedRevs>({ at: ref(at), compare });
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
