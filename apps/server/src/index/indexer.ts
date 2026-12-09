import { summarize, type Change, type IndexStatus } from '@factotum/core';
import { setImmediate as yieldTick } from 'node:timers/promises';
import type { Config } from '../config.js';
import { factFile, runFile, runIdFromMessage, type LogEntry } from '../git/log.js';
import type { Repo } from '../git/repo.js';
import { getMeta, resetDb, setMeta, tx, type DB } from './db.js';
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
  ready = false;

  constructor(
    private readonly cfg: Config,
    private readonly db: DB,
    private readonly repo: Repo,
    private readonly docs: DocStore,
  ) {}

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

  /** Insert commits (oldest first), host revisions and run summaries. */
  private async ingest(entries: LogEntry[]): Promise<void> {
    const runBlobs: { seq: number; entry: LogEntry; blob: string; runId: string }[] = [];
    const maxSeq = (this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM commits').get() as { m: number }).m;

    tx(this.db, () => {
      const insCommit = this.db.prepare(
        'INSERT OR IGNORE INTO commits(seq, sha, parent, ts, message, run_id) VALUES (?, ?, ?, ?, ?, ?)',
      );
      const insRev = this.db.prepare(
        'INSERT OR REPLACE INTO host_revs(host, kind, seq, blob, prev_blob) VALUES (?, ?, ?, ?, ?)',
      );
      entries.forEach((e, i) => {
        const seq = maxSeq + i + 1;
        let runId = runIdFromMessage(e.message);
        for (const c of e.changes) {
          const ff = factFile(c.path);
          if (ff) {
            insRev.run(ff.host, ff.kind, seq, c.newBlob, c.oldBlob);
            continue;
          }
          const rid = runFile(c.path);
          if (rid && c.newBlob) {
            runId ??= rid;
            runBlobs.push({ seq, entry: e, blob: c.newBlob, runId: rid });
          }
        }
        insCommit.run(seq, e.sha, e.parent, e.ts, e.message, runId);
      });
    });

    await this.repo.prefetch(runBlobs.map((r) => r.blob));
    const insRun = this.db.prepare(`
      INSERT OR REPLACE INTO runs(run_id, seq, sha, ts, job_id, attempted, successful, failed, changed,
        changed_hosts, failed_hosts, new_hosts, notes, message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of runBlobs) {
      const text = await this.repo.blobs.readText(r.blob);
      if (!text) continue;
      try {
        const j = JSON.parse(text);
        const h = j.hosts ?? {};
        const s = j.summary ?? {};
        insRun.run(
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
    const revs = this.db.prepare('SELECT host, kind, blob, prev_blob FROM host_revs WHERE seq = ?').all(seq) as {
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
      const delC = this.db.prepare('DELETE FROM changes WHERE seq = ? AND host = ? AND kind = ?');
      const insC = this.db.prepare(
        'INSERT INTO changes(seq, host, kind, path, category, op, old, new) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const insS = this.db.prepare(
        `INSERT OR REPLACE INTO change_summary(seq, host, kind, status, total, adds, removes, modifies, categories)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insM = this.db.prepare('INSERT OR REPLACE INTO metrics(seq, host, key, ts, value) VALUES (?, ?, ?, ?, ?)');
      for (const r of results) {
        delC.run(seq, r.host, r.kind);
        for (const c of r.changes) {
          insC.run(
            seq,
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
        insS.run(seq, r.host, r.kind, status, s.total, s.ops.add, s.ops.remove, s.ops.modify, JSON.stringify(s.categories));
        if (r.metrics) for (const [k, v] of Object.entries(r.metrics)) insM.run(seq, r.host, k, ts, v);
      }
      this.db.prepare('UPDATE commits SET indexed = 1 WHERE seq = ?').run(seq);
    });
  }
}
