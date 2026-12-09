import type { HostHistory, HostSummary, RunDetail, RunSummary, ScopeInfo } from '@factotum/core';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Ctx } from '../src/context.js';
import { Repo } from '../src/git/repo.js';
import { openDb } from '../src/index/db.js';
import { DocStore } from '../src/index/docs.js';
import { Indexer } from '../src/index/indexer.js';
import { hostRoutes } from '../src/routes/hosts.js';
import { overviewRoutes } from '../src/routes/overview.js';
import { runRoutes } from '../src/routes/runs.js';

/**
 * Store history: two flat-layout runs, a migration commit (pure renames + _meta.yml),
 * then one run per inventory where both inventories have a host named `web` and the
 * same run id.
 */
let root: string;
let ctx: Ctx;
let shas: string[] = [];

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' });
}

function write(dir: string, path: string, body: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), body);
}

const staticDoc = (kernel: string) => `schema_version: 1\ninventory_hostname: web\nfacts:\n  kernel: "${kernel}"\n  distribution: Fedora\n`;
const dynDoc = (load: number) => `schema_version: 1\ninventory_hostname: web\nfacts:\n  loadavg:\n    1m: ${load}\n`;
const runDoc = (id: string, failed: Record<string, string> = {}) =>
  JSON.stringify({ run_id: id, timestamp: '2026-12-08T00:00:00Z', hosts: { attempted: ['web'], successful: ['web'], failed, changed: [], new: [] } });

function commit(dir: string, msg: string) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', msg);
  shas.push(git(dir, 'rev-parse', 'HEAD').trim());
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'factotum-test-'));
  const store = join(root, 'store');
  mkdirSync(store);
  git(store, 'init', '-q', '-b', 'main');

  write(store, 'facts/web.static.yml', staticDoc('6.1'));
  write(store, 'facts/web.dynamic.yml', dynDoc(0.5));
  write(store, 'runs/r1.json', runDoc('r1'));
  commit(store, 'factotum run r1: 1/1 collected');

  write(store, 'facts/web.static.yml', staticDoc('6.2'));
  write(store, 'facts/web.dynamic.yml', dynDoc(0.7));
  write(store, 'runs/r2.json', runDoc('r2'));
  commit(store, 'factotum run r2: 1/1 collected');

  mkdirSync(join(store, 'facts/autodotes/autodotes_lab'), { recursive: true });
  mkdirSync(join(store, 'runs/autodotes/autodotes_lab'), { recursive: true });
  git(store, 'mv', 'facts/web.static.yml', 'facts/web.dynamic.yml', 'facts/autodotes/autodotes_lab/');
  git(store, 'mv', 'runs/r1.json', 'runs/r2.json', 'runs/autodotes/autodotes_lab/');
  write(
    store,
    'facts/autodotes/autodotes_lab/_meta.yml',
    'schema_version: 1\norganization: { name: Autodotes, slug: autodotes, id: null }\ninventory: { name: Autodotes Lab, slug: autodotes_lab, id: null }\n',
  );
  commit(store, 'Move store to Organization/Inventory layout');

  write(store, 'facts/autodotes/autodotes_lab/web.static.yml', staticDoc('6.3'));
  write(store, 'runs/autodotes/autodotes_lab/r3.json', runDoc('r3'));
  write(store, 'facts/autodotes/other/web.static.yml', staticDoc('5.0'));
  write(store, 'facts/autodotes/other/web.dynamic.yml', dynDoc(2));
  write(store, 'runs/autodotes/other/r3.json', runDoc('r3', { web: 'unreachable' }));
  commit(store, 'factotum run r3: two inventories');

  const cfg: Config = {
    repoUrl: '',
    repoBranch: 'HEAD',
    repoPath: store,
    dataDir: join(root, 'data'),
    fetchIntervalHours: 0,
    indexDepth: undefined,
    port: 0,
    host: '127.0.0.1',
    staticDir: join(root, 'none'),
    heatmapRuns: 20,
  };
  const db = openDb(cfg.dataDir);
  const repo = new Repo(cfg);
  const docs = new DocStore(repo);
  const indexer = new Indexer(cfg, db, repo, docs);
  ctx = { cfg, db, repo, docs, indexer };
  await indexer.start();
  await indexer.ensureRange(1, Number.MAX_SAFE_INTEGER);
});

afterAll(async () => {
  // Let the background Tier 2 walk finish before closing the database.
  const idx = ctx?.indexer as unknown as { loopRunning: boolean } | undefined;
  while (idx?.loopRunning) await new Promise((r) => setTimeout(r, 10));
  ctx?.indexer.stop();
  ctx?.db.close();
  rmSync(root, { recursive: true, force: true });
});

const get = async <T>(app: { request: (p: string) => Response | Promise<Response> }, path: string): Promise<[number, T]> => {
  const r = await app.request(path);
  return [r.status, (await r.json()) as T];
};

describe('scoped indexing', () => {
  it('lists Organization → Inventory with real names from _meta.yml, hiding the emptied legacy scope', async () => {
    const [, scopes] = await get<ScopeInfo[]>(hostRoutes(ctx), '/scopes');
    expect(scopes).toHaveLength(1);
    expect(scopes[0]).toMatchObject({ org: 'autodotes', orgName: 'Autodotes' });
    expect(scopes[0].inventories.map((i) => [i.inventory, i.name, i.hosts])).toEqual([
      ['autodotes_lab', 'Autodotes Lab', 1],
      ['other', 'other', 1],
    ]);
  });

  it('keeps host history continuous across the migration, with no drift at the move', async () => {
    const [status, h] = await get<HostHistory>(hostRoutes(ctx), '/hosts/autodotes/autodotes_lab/web/history?kind=static');
    expect(status).toBe(200);
    expect(h.revisions.map((r) => r.sha)).toEqual([shas[3], shas[1], shas[0]]);
    const atMove = ctx.db.prepare('SELECT COUNT(*) AS n FROM host_revs WHERE seq = 3').get() as { n: number };
    expect(atMove.n).toBe(0);
    const legacy = ctx.db.prepare("SELECT COUNT(*) AS n FROM host_revs h JOIN scopes s ON s.id = h.scope_id WHERE s.org = '_'").get() as {
      n: number;
    };
    expect(legacy.n).toBe(0);
  });

  it('moves indexed metrics with the host', async () => {
    const n = ctx.db
      .prepare("SELECT COUNT(*) AS n FROM metrics m JOIN scopes s ON s.id = m.scope_id WHERE s.inventory = 'autodotes_lab'")
      .get() as { n: number };
    expect(n.n).toBeGreaterThan(0);
  });

  it('keeps same-named hosts in different inventories apart and filters by scope', async () => {
    const app = hostRoutes(ctx);
    const [, all] = await get<HostSummary[]>(app, '/hosts');
    expect(all.map((h) => `${h.org}/${h.inventory}/${h.host}`).sort()).toEqual(['autodotes/autodotes_lab/web', 'autodotes/other/web']);
    const [, lab] = await get<HostSummary[]>(app, '/hosts?org=autodotes&inventory=autodotes_lab');
    expect(lab).toHaveLength(1);
    expect(lab[0]).toMatchObject({ kernel: '6.3', failed: false });
    const [, other] = await get<HostSummary[]>(app, '/hosts?inventory=other');
    expect(other[0]).toMatchObject({ kernel: '5.0', failed: true });
    const [, none] = await get<HostSummary[]>(app, '/hosts?org=nope');
    expect(none).toEqual([]);
  });

  it('keeps same run ids in different inventories apart, and moved runs keep their scope', async () => {
    const app = runRoutes(ctx);
    const [, page] = await get<{ runs: RunSummary[] }>(app, '/runs?org=autodotes');
    expect(page.runs.map((r) => `${r.inventory}:${r.runId}`).sort()).toEqual([
      'autodotes_lab:r1',
      'autodotes_lab:r2',
      'autodotes_lab:r3',
      'other:r3',
    ]);
    const [s1, lab] = await get<RunDetail>(app, '/runs/autodotes/autodotes_lab/r3');
    const [s2, other] = await get<RunDetail>(app, '/runs/autodotes/other/r3');
    expect([s1, s2]).toEqual([200, 200]);
    expect(lab.hosts.every((h) => h.host === 'web')).toBe(true);
    expect(other.failed).toBe(1);
    expect((await app.request('/runs/autodotes/missing/r3')).status).toBe(404);
  });

  it('scopes the overview totals and heatmap', async () => {
    const app = overviewRoutes(ctx);
    const [, o] = await get<{ totals: { hosts: number; runs: number; failedLastRun: number }; heatmap: { hosts: unknown[] } }>(
      app,
      '/overview?inventory=autodotes_lab',
    );
    expect(o.totals).toMatchObject({ hosts: 1, runs: 3, failedLastRun: 0 });
    expect(o.heatmap.hosts).toEqual([{ org: 'autodotes', inventory: 'autodotes_lab', host: 'web' }]);
    const [, all] = await get<{ totals: { hosts: number; failedLastRun: number } }>(app, '/overview');
    expect(all.totals).toMatchObject({ hosts: 2, failedLastRun: 1 });
  });
});
