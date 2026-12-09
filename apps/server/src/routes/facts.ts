import {
  findNode,
  nodeValue,
  parsePath,
  summarize,
  type Change,
  type CompareAcrossHosts,
  type DiffResponse,
  type PathHistoryEntry,
} from '@factotum/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { blobAt, hostsAt, isPinned, parseKind, previousCommit, resolveRev, type Ctx } from '../context.js';
import { resolveHost, resolveScope } from '../scope.js';

export function factRoutes(ctx: Ctx) {
  const app = new Hono();
  const { db, docs, indexer } = ctx;

  /** Arbitrary compare between any two revisions, cached by blob pair. */
  app.get('/diff', async (c) => {
    const { scopeId, ...ref } = resolveHost(c, db);
    const { host } = ref;
    const kind = parseKind(c.req.query('kind'));
    const to = resolveRev(db, c.req.query('to'));
    const fromQ = c.req.query('from');
    const from = fromQ ? resolveRev(db, fromQ) : previousCommit(db, to.seq);
    const a = from ? blobAt(db, scopeId, host, kind, from.seq) : null;
    const b = blobAt(db, scopeId, host, kind, to.seq);

    let changes: Change[];
    const key = [a ?? '-', b ?? '-'] as const;
    const cached = db.prepare('SELECT body FROM diff_cache WHERE blob_a = ? AND blob_b = ?').get(...key) as
      | { body: string }
      | undefined;
    if (cached) changes = JSON.parse(cached.body);
    else {
      changes = a === b ? [] : await docs.diff(a, b);
      db.prepare('INSERT OR REPLACE INTO diff_cache(blob_a, blob_b, body) VALUES (?, ?, ?)').run(key[0], key[1], JSON.stringify(changes));
    }
    const category = c.req.query('category');
    const filtered = category ? changes.filter((x) => x.category === category) : changes;
    if (isPinned(c.req.query('to')) && isPinned(fromQ)) c.header('Cache-Control', 'public, max-age=31536000, immutable');
    c.header('ETag', `"${key[0]}..${key[1]}${category ? `:${category}` : ''}"`);
    return c.json<DiffResponse>({
      ...ref,
      kind,
      from: from?.sha ?? null,
      to: to.sha,
      summary: summarize(changes),
      changes: filtered,
    });
  });

  /**
   * History of a single fact path (or subtree) for a host. Served from the
   * index; `deep=1` indexes any remaining history first (slower, on demand).
   */
  app.get('/facts/path-history', async (c) => {
    const { scopeId, host } = resolveHost(c, db);
    const path = c.req.query('path');
    if (!path) throw new HTTPException(400, { message: 'path is required' });
    const kind = parseKind(c.req.query('kind'));
    if (c.req.query('deep') === '1') await indexer.ensureRange(1, Number.MAX_SAFE_INTEGER);
    const rows = db
      .prepare(
        `SELECT c.sha, c.ts, c.run_id, ch.path, ch.op, ch.old, ch.new
         FROM changes ch JOIN commits c ON c.seq = ch.seq
         JOIN change_summary s ON s.seq = ch.seq AND s.scope_id = ch.scope_id AND s.host = ch.host AND s.kind = ch.kind
         WHERE ch.scope_id = ? AND ch.host = ? AND ch.kind = ? AND s.status = 'changed'
           AND (ch.path = ? OR substr(ch.path, 1, ?) IN (?, ?))
         ORDER BY ch.seq DESC LIMIT 1000`,
      )
      .all(scopeId, host, kind, path, path.length + 1, `${path}.`, `${path}[`) as {
      sha: string;
      ts: string;
      run_id: string | null;
      path: string;
      op: Change['op'];
      old: string | null;
      new: string | null;
    }[];
    const coverage = db.prepare('SELECT COUNT(*) AS total, SUM(indexed) AS done FROM commits').get() as {
      total: number;
      done: number | null;
    };
    return c.json<{ entries: (PathHistoryEntry & { path: string })[]; complete: boolean }>({
      entries: rows.map((r) => ({
        sha: r.sha,
        ts: r.ts,
        runId: r.run_id,
        path: r.path,
        op: r.op,
        old: r.old === null ? undefined : JSON.parse(r.old),
        new: r.new === null ? undefined : JSON.parse(r.new),
      })),
      complete: (coverage.done ?? 0) >= coverage.total,
    });
  });

  /** One fact path across every host in `?org=&inventory=` at a revision (default HEAD). */
  app.get('/facts/compare', async (c) => {
    const path = c.req.query('path');
    if (!path) throw new HTTPException(400, { message: 'path is required' });
    const kind = parseKind(c.req.query('kind'));
    const at = resolveRev(db, c.req.query('at'));
    const scopes = resolveScope(c, db);
    const tokens = parsePath(path);
    const values = await Promise.all(
      hostsAt(db, scopes, at.seq).map(async ({ scopeId, host }) => {
        const t = await docs.tree(blobAt(db, scopeId, host, kind, at.seq), null);
        const node = t ? findNode(t.root, tokens) : undefined;
        return { ...scopes.ref(scopeId), host, present: !!node, value: node ? nodeValue(node) : null };
      }),
    );
    return c.json<CompareAcrossHosts>({ path, kind, values });
  });

  return app;
}
