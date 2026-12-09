import { summarize, type Change, type IndexStatus } from '@factotum/core';
import { setImmediate as yieldTick } from 'node:timers/promises';
import type { Config } from '../config.js';
import { parse as parseYaml } from 'yaml';
import { factFile, metaFile, runFile, runIdFromMessage, type FactFileRef, type LogEntry } from '../git/log.js';
import type { Repo } from '../git/repo.js';
import { getMeta, resetDb, setMeta, tx, type DB } from './db.js';
import { ScopeIds } from './scopes.js';
import type { DocStore } from './docs.js';
import { extractMetrics } from './metrics.js';

const BATCH = 25;

/**
 * Builds and maintains the derived index.
 *
 * Tier 0 (sync): `git log --raw` → commits, host_revs, runs. No fact blobs read.
 * Tier 1 (eager): diff the newest commit(s) immediately after each sync.
 * Tier 2 (background): walk remaining commits newest → oldest, diffing only
 *   files whose blob changed, until `indexDepth` is reached. Older commits are
 *   indexed on demand via `ensureIndexed`.
 */
export class Indexer {
  readonly status: IndexStatus = { state: 'idle', commitsTotal: 0, commitsIndexed: 0 };
  private inflight = new Map<number, Promise<void>>();
  private loopRunning = false;
  private syncing: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private listeners = new Set<() => void>();
  private scopes: ScopeIds;
  ready = false;

  constructor(
    private readonly cfg: Config,
    private readonly db: DB,
    private readonly repo: Repo,
    private readonly docs: DocStore,
  ) {
    this.scopes = new ScopeIds(db);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async start(): Promise<void> {
    await this.repo.ensure();
    await this.refresh({ fetch: false });
    this.ready = true;
    if (this.cfg.fetchIntervalHours > 0) {
      this.timer = setInterval(() => void this.refresh().catch(() => {}), Math.min(this.cfg.fetchIntervalHours * 3_600_000, 2 ** 31 - 1));
      this.timer.unref();
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.repo.blobs.close();
  }

  /** Fetch from origin (managed mode) and sync the index. Coalesces concurrent calls. */
  refresh(opts: { fetch?: boolean } = {}): Promise<void> {
    if (this.syncing) return this.syncing;
    this.syncing = (async () => {
      try {
        this.status.state = 'syncing';
        if (opts.fetch !== false) {
          await this.repo.fetch();
          this.status.lastFetch = new Date().toISOString();
        }
        const changed = await this.sync();
        this.status.lastError = undefined;
        if (changed) for (const l of this.listeners) l();
      } catch (e) {
        this.status.state = 'error';
        this.status.lastError = (e as Error).message;
        throw e;
      } finally {
        this.syncing = null;
        if (this.status.state === 'syncing') this.status.state = 'idle';
        void this.loop();
      }
    })();
    return this.syncing;
  }

  private async sync(): Promise<boolean> {
    const head = await this.repo.head();
    if (!head) throw new Error(`Ref ${this.repo.ref} not found in store`);
    const prev = getMeta(this.db, 'head');
    this.status.head = head;
    if (prev === head) {
      this.updateCounts();
      return false;
    }

    let entries: LogEntry[];
    if (prev && (await this.repo.isAncestor(prev, head))) {
      entries = await this.repo.log(`${prev}..${head}`);
    } else {
      // First boot or history rewritten: rebuild from scratch.
      tx(this.db, () => resetDb(this.db));
      this.scopes.clear();
      entries = await this.repo.log(head);
    }

    await this.ingest(entries.reverse());
    setMeta(this.db, 'head', head);
    this.updateCounts();

    // Tier 1: make HEAD-vs-parent available before the background walk.
    const newest = this.db.prepare('SELECT seq FROM commits ORDER BY seq DESC LIMIT 2').all() as { seq: number }[];
    for (const { seq } of newest) await this.ensureIndexed(seq);
    return true;
  }

  /**
   * Insert commits (oldest first), host revisions and run summaries.
   *
   * Moves: a commit that deletes a fact/run file in one scope and adds the same
   * host/kind (or run id) with the identical blob in another scope is a move, not
   * drift. Existing rows are re-scoped, so history stays continuous across the
   * flat → Organization/Inventory migration (and any later directory move).
   */
  private async ingest(entries: LogEntry[]): Promise<void> {
    const runBlobs: { seq: number; entry: LogEntry; blob: string; runId: string; scopeId: number }[] = [];
    const runMoves: { from: number; to: number; runId: string }[] = [];
    const metaBlobs = new Map<number, string>();
    const maxSeq = (this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM commits').get() as { m: number }).m;

    tx(this.db, () => {
      const insCommit = this.db.prepare(
        'INSERT OR IGNORE INTO commits(seq, sha, parent, ts, message, run_id) VALUES (?, ?, ?, ?, ?, ?)',
      );
      const insRev = this.db.prepare(
        'INSERT OR REPLACE INTO host_revs(scope_id, host, kind, seq, blob, prev_blob) VALUES (?, ?, ?, ?, ?, ?)',
      );
      const hasRows = this.db.prepare('SELECT 1 FROM host_revs WHERE scope_id = ? AND host = ? AND kind = ? LIMIT 1');
      const moveStmts = [
        this.db.prepare('UPDATE host_revs SET scope_id = ? WHERE scope_id = ? AND host = ? AND kind = ?'),
        this.db.prepare('UPDATE changes SET scope_id = ? WHERE scope_id = ? AND host = ? AND kind = ?'),
        this.db.prepare('UPDATE change_summary SET scope_id = ? WHERE scope_id = ? AND host = ? AND kind = ?'),
      ];
      const moveMetrics = this.db.prepare('UPDATE metrics SET scope_id = ? WHERE scope_id = ? AND host = ?');

      entries.forEach((e, i) => {
        const seq = maxSeq + i + 1;
        let runId = runIdFromMessage(e.message);
        const facts: (FactFileRef & { scopeId: number; oldBlob: string | null; newBlob: string | null })[] = [];
        const runs: { scopeId: number; runId: string; oldBlob: string | null; newBlob: string | null }[] = [];
        for (const c of e.changes) {
          const ff = factFile(c.path);
          if (ff) {
            facts.push({ ...ff, scopeId: this.scopes.id(ff.org, ff.inventory), oldBlob: c.oldBlob, newBlob: c.newBlob });
            continue;
          }
          const mf = metaFile(c.path);
          if (mf) {
            const id = this.scopes.id(mf.org, mf.inventory);
            if (c.newBlob) metaBlobs.set(id, c.newBlob);
            continue;
          }
          const rf = runFile(c.path);
          if (rf) runs.push({ scopeId: this.scopes.id(rf.org, rf.inventory), runId: rf.runId, oldBlob: c.oldBlob, newBlob: c.newBlob });
        }

        // Pair deletions with identical additions in another scope.
        const moved = new Set<object>();
        for (const d of facts) {
          if (d.newBlob || !d.oldBlob) continue;
          const a = facts.find(
            (x) => !moved.has(x) && !x.oldBlob && x.newBlob === d.oldBlob && x.host === d.host && x.kind === d.kind && x.scopeId !== d.scopeId,
          );
          if (!a || hasRows.get(a.scopeId, a.host, a.kind)) continue;
          for (const st of moveStmts) st.run(a.scopeId, d.scopeId, d.host, d.kind);
          if (d.kind === 'dynamic') moveMetrics.run(a.scopeId, d.scopeId, d.host);
          moved.add(a).add(d);
        }
        for (const f of facts) if (!moved.has(f)) insRev.run(f.scopeId, f.host, f.kind, seq, f.newBlob, f.oldBlob);

        for (const d of runs) {
          if (d.newBlob || !d.oldBlob) continue;
          const a = runs.find((x) => !moved.has(x) && !x.oldBlob && x.newBlob === d.oldBlob && x.runId === d.runId && x.scopeId !== d.scopeId);
          if (!a) continue;
          runMoves.push({ from: d.scopeId, to: a.scopeId, runId: d.runId });
          moved.add(a).add(d);
        }
        for (const r of runs) {
          if (moved.has(r) || !r.newBlob) continue;
          runId ??= r.runId;
          runBlobs.push({ seq, entry: e, blob: r.newBlob, runId: r.runId, scopeId: r.scopeId });
        }
        insCommit.run(seq, e.sha, e.parent, e.ts, e.message, runId);
      });
    });

    await this.repo.prefetch([...runBlobs.map((r) => r.blob), ...metaBlobs.values()]);
    const insRun = this.db.prepare(`
      INSERT OR REPLACE INTO runs(scope_id, run_id, seq, sha, ts, job_id, attempted, successful, failed, changed,
        changed_hosts, failed_hosts, new_hosts, notes, message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of runBlobs) {
      const text = await this.repo.blobs.readText(r.blob);
      if (!text) continue;
      try {
        const j = JSON.parse(text);
        const h = j.hosts ?? {};
        const s = j.summary ?? {};
        insRun.run(
          r.scopeId,
          j.run_id ?? r.runId,
          r.seq,
          r.entry.sha,
          j.timestamp ?? r.entry.ts,
          j.job_id ?? null,
          Number(s.attempted ?? h.attempted?.length ?? 0),
          Number(s.successful ?? h.successful?.length ?? 0),
          Number(s.failed ?? Object.keys(h.failed ?? {}).length),
          Number(s.changed ?? h.changed?.length ?? 0),
          JSON.stringify(h.changed ?? []),
          JSON.stringify(h.failed ?? {}),
          JSON.stringify(h.new ?? []),
          JSON.stringify(h.notes ?? {}),
          r.entry.message,
        );
      } catch {
        /* malformed run file: commit still indexed */
      }
    }
    // Run rows are inserted after the commit transaction, so apply run moves afterwards (in order).
    const moveRun = this.db.prepare('UPDATE OR IGNORE runs SET scope_id = ? WHERE scope_id = ? AND run_id = ?');
    for (const m of runMoves) moveRun.run(m.to, m.from, m.runId);

    for (const [scopeId, blob] of metaBlobs) {
      const text = await this.repo.blobs.readText(blob);
      if (!text) continue;
      try {
        this.scopes.applyMeta(scopeId, parseYaml(text));
      } catch {
        /* malformed meta: keep slug names */
      }
    }
  }

  private depthFloor(): number {
    const d = this.cfg.indexDepth;
    if (!d) return 0;
    if ('commits' in d) {
      const row = this.db.prepare('SELECT seq FROM commits ORDER BY seq DESC LIMIT 1 OFFSET ?').get(d.commits - 1) as
        | { seq: number }
        | undefined;
      return row?.seq ?? 0;
    }
    const since = new Date(Date.now() - d.days * 86_400_000).toISOString();
    const row = this.db.prepare('SELECT MIN(seq) AS s FROM commits WHERE ts >= ?').get(since) as { s: number | null };
    return row.s ?? Number.MAX_SAFE_INTEGER;
  }

  private updateCounts(): void {
    const floor = this.depthFloor();
    const r = this.db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(indexed) AS done,
                (SELECT ts FROM commits WHERE indexed = 1 ORDER BY seq ASC LIMIT 1) AS oldest
         FROM commits WHERE seq >= ?`,
      )
      .get(floor) as { total: number; done: number | null; oldest: string | null };
    this.status.commitsTotal = r.total;
    this.status.commitsIndexed = r.done ?? 0;
    this.status.oldestIndexed = r.oldest ?? undefined;
  }

  /** Background Tier 2 walk: newest unindexed → oldest, within depth. */
  private async loop(): Promise<void> {
    if (this.loopRunning) return;
    this.loopRunning = true;
    try {
      for (;;) {
        const floor = this.depthFloor();
        const batch = this.db
          .prepare('SELECT seq FROM commits WHERE indexed = 0 AND seq >= ? ORDER BY seq DESC LIMIT ?')
          .all(floor, BATCH) as { seq: number }[];
        if (batch.length === 0) break;
        if (this.status.state !== 'syncing') this.status.state = 'indexing';
        await this.prefetchFor(batch.map((b) => b.seq));
        for (const { seq } of batch) {
          await this.ensureIndexed(seq);
          await yieldTick();
        }
        this.updateCounts();
      }
    } catch (e) {
      this.status.lastError = (e as Error).message;
    } finally {
      this.loopRunning = false;
      if (this.status.state === 'indexing') this.status.state = 'idle';
      this.updateCounts();
    }
  }

  private async prefetchFor(seqs: number[]): Promise<void> {
    if (!seqs.length) return;
    const rows = this.db
      .prepare(`SELECT blob, prev_blob FROM host_revs WHERE seq IN (${seqs.map(() => '?').join(',')})`)
      .all(...seqs) as { blob: string | null; prev_blob: string | null }[];
    const oids = new Set<string>();
    for (const r of rows) {
      if (r.blob) oids.add(r.blob);
      if (r.prev_blob) oids.add(r.prev_blob);
    }
    await this.repo.prefetch([...oids]);
  }

  /** Index a commit if needed (idempotent, safe to call concurrently). */
  ensureIndexed(seq: number): Promise<void> {
    const done = this.db.prepare('SELECT indexed FROM commits WHERE seq = ?').get(seq) as { indexed: number } | undefined;
    if (!done || done.indexed) return Promise.resolve();
    let p = this.inflight.get(seq);
    if (!p) {
      p = this.indexCommit(seq).finally(() => this.inflight.delete(seq));
      this.inflight.set(seq, p);
    }
    return p;
  }

  /** Ensure every commit in [fromSeq, toSeq] is indexed (on-demand deep history). */
  async ensureRange(fromSeq: number, toSeq: number): Promise<void> {
    const rows = this.db
      .prepare('SELECT seq FROM commits WHERE indexed = 0 AND seq BETWEEN ? AND ? ORDER BY seq DESC')
      .all(fromSeq, toSeq) as { seq: number }[];
    if (!rows.length) return;
    await this.prefetchFor(rows.map((r) => r.seq));
    for (const r of rows) await this.ensureIndexed(r.seq);
    this.updateCounts();
  }

  private async indexCommit(seq: number): Promise<void> {
    const revs = this.db.prepare('SELECT scope_id, host, kind, blob, prev_blob FROM host_revs WHERE seq = ?').all(seq) as {
      scope_id: number;
      host: string;
      kind: 'static' | 'dynamic';
      blob: string | null;
      prev_blob: string | null;
    }[];
    const ts = (this.db.prepare('SELECT ts FROM commits WHERE seq = ?').get(seq) as { ts: string }).ts;

    const results: (typeof revs[number] & { changes: Change[]; metrics: Record<string, number> | null })[] = [];
    for (const r of revs) {
      const changes = await this.docs.diff(r.prev_blob, r.blob);
      const metrics = r.kind === 'dynamic' && r.blob ? extractMetrics((await this.docs.load(r.blob))?.doc ?? {}) : null;
      results.push({ ...r, changes, metrics });
    }

    tx(this.db, () => {
      const delC = this.db.prepare('DELETE FROM changes WHERE seq = ? AND scope_id = ? AND host = ? AND kind = ?');
      const insC = this.db.prepare(
        'INSERT INTO changes(seq, scope_id, host, kind, path, category, op, old, new) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const insS = this.db.prepare(
        `INSERT OR REPLACE INTO change_summary(seq, scope_id, host, kind, status, total, adds, removes, modifies, categories)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insM = this.db.prepare(
        'INSERT OR REPLACE INTO metrics(seq, scope_id, host, key, ts, value) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const r of results) {
        delC.run(seq, r.scope_id, r.host, r.kind);
        for (const c of r.changes) {
          insC.run(
            seq,
            r.scope_id,
            r.host,
            r.kind,
            c.path,
            c.category,
            c.op,
            c.old === undefined ? null : JSON.stringify(c.old),
            c.new === undefined ? null : JSON.stringify(c.new),
          );
        }
        const s = summarize(r.changes);
        const status = !r.prev_blob ? 'new' : !r.blob ? 'removed' : 'changed';
        insS.run(seq, r.scope_id, r.host, r.kind, status, s.total, s.ops.add, s.ops.remove, s.ops.modify, JSON.stringify(s.categories));
        if (r.metrics) for (const [k, v] of Object.entries(r.metrics)) insM.run(seq, r.scope_id, r.host, k, ts, v);
      }
      this.db.prepare('UPDATE commits SET indexed = 1 WHERE seq = ?').run(seq);
    });
  }
}
