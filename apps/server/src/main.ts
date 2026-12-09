import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadConfig } from './config.js';
import type { Ctx } from './context.js';
import { Repo } from './git/repo.js';
import { openDb } from './index/db.js';
import { DocStore } from './index/docs.js';
import { Indexer } from './index/indexer.js';
import { factRoutes } from './routes/facts.js';
import { hostRoutes } from './routes/hosts.js';
import { overviewRoutes } from './routes/overview.js';
import { runRoutes } from './routes/runs.js';
import { systemRoutes } from './routes/system.js';

const cfg = loadConfig();
const db = openDb(cfg.dataDir);
const repo = new Repo(cfg);
const docs = new DocStore(repo);
const indexer = new Indexer(cfg, db, repo, docs);
const ctx: Ctx = { cfg, db, repo, docs, indexer };

const app = new Hono();
if (process.env.FACTOTUM_LOG_REQUESTS !== '0') app.use('/api/*', logger());
app.use('/api/*', async (c, next) => {
  // SSE must not be buffered by compression.
  if (c.req.path === '/api/events') return next();
  return compress()(c, next);
});

app.route('/', systemRoutes(ctx));
app.use('/api/*', async (c, next) => {
  if (!indexer.ready && c.req.path !== '/api/index/status') {
    return c.json({ error: 'Store is still loading', index: indexer.status }, 503);
  }
  return next();
});
app.route('/api', overviewRoutes(ctx));
app.route('/api', runRoutes(ctx));
app.route('/api', hostRoutes(ctx));
app.route('/api', factRoutes(ctx));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'Internal error' }, 500);
});

// Built SPA (production). Hashed assets are immutable; index.html is not.
if (existsSync(join(cfg.staticDir, 'index.html'))) {
  const root = relative(process.cwd(), cfg.staticDir) || '.';
  const indexHtml = readFileSync(join(cfg.staticDir, 'index.html'), 'utf8');
  app.use(
    '/assets/*',
    async (c, next) => {
      await next();
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    },
    serveStatic({ root }),
  );
  app.use('*', serveStatic({ root }));
  app.get('*', (c) => {
    if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not found' }, 404);
    // Missing hashed asset (e.g. stale tab after a deploy): 404, never the SPA shell.
    if (c.req.path.startsWith('/assets/')) return c.text('Not found', 404);
    c.header('Cache-Control', 'no-cache');
    return c.html(indexHtml);
  });
}

const server = serve({ fetch: app.fetch, port: cfg.port, hostname: cfg.host }, (info) => {
  console.log(`factotum listening on http://${info.address}:${info.port}`);
  console.log(`store: ${repo.managed ? cfg.repoUrl : repo.dir} (${repo.ref})`);
});

// Initialise the store, retrying with backoff (e.g. network not ready, missing credentials).
// Errors are surfaced via /api/index/status; /readyz stays 503 until this succeeds.
(async function init(attempt = 1): Promise<void> {
  try {
    await indexer.start();
    console.log(`index ready: head ${indexer.status.head?.slice(0, 8)}, ${indexer.status.commitsTotal} commits`);
  } catch (e) {
    const delay = Math.min(300, 5 * 2 ** (attempt - 1));
    indexer.status.state = 'error';
    indexer.status.lastError = (e as Error).message;
    console.error(`failed to initialise store (attempt ${attempt}, retrying in ${delay}s): ${(e as Error).message}`);
    setTimeout(() => void init(attempt + 1), delay * 1000);
  }
})();

// SSE (/api/events) keeps sockets open; server.close() alone can hang forever in
// node --watch ("Waiting for graceful termination...") until those clients drop.
let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) {
    process.exit(1);
  }
  shuttingDown = true;
  indexer.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  if ('closeAllConnections' in server) server.closeAllConnections();
  setTimeout(() => process.exit(1), 2_000).unref();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
