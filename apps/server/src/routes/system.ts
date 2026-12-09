import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { Ctx } from '../context.js';

export function systemRoutes(ctx: Ctx) {
  const app = new Hono();
  const { indexer } = ctx;

  app.get('/healthz', (c) => c.text('ok'));
  app.get('/readyz', (c) => (indexer.ready ? c.text('ready') : c.text('starting', 503)));

  app.get('/api/index/status', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(indexer.status);
  });

  /** Webhook / manual refresh: fetch from origin and sync. */
  app.post('/api/refresh', async (c) => {
    await indexer.refresh();
    return c.json(indexer.status);
  });

  /** Server-sent events: `head` when new commits land, periodic `status` pings. */
  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      let alive = true;
      const off = indexer.onChange(() => {
        void stream.writeSSE({ event: 'head', data: indexer.status.head ?? '' });
      });
      stream.onAbort(() => {
        alive = false;
        off();
      });
      while (alive) {
        await stream.writeSSE({ event: 'status', data: JSON.stringify(indexer.status) });
        await stream.sleep(5000);
      }
    }),
  );

  return app;
}
