import type { HostRef, ScopeInfo, ScopeRef } from '@factotum/core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { LEGACY_SLUG } from './git/log.js';
import type { DB } from './index/db.js';

/**
 * Request scoping. Every query over host/run data filters on a ScopeSet produced
 * here, so access control has exactly one place to live:
 *
 *   allowedScopes(c)  → scopes the caller may see (today: all)
 *   resolveScope(c)   → allowed ∩ ?org=&inventory= filter (list endpoints)
 *   resolveHost(c)    → one host by :org/:inventory/:host, 404 if not allowed
 *   resolveRunScope(c)→ one scope by :org/:inventory, 404 if not allowed
 *
 * To add RBAC, make allowedScopes() consult the authenticated principal (e.g.
 * permitted org slugs or org/inventory pairs). Out-of-scope data answers 404 rather
 * than 403 so its existence isn't disclosed.
 */

export interface ScopeRow {
  id: number;
  org: string;
  inventory: string;
  org_name: string | null;
  inventory_name: string | null;
  org_id: string | null;
  inventory_id: string | null;
}

export interface ScopeSet {
  ids: number[];
  /** `col IN (?, ?, …)` (or a false predicate when empty) plus its params. */
  where(col?: string): { sql: string; params: number[] };
  ref(id: number): ScopeRef;
  idOf(ref: ScopeRef): number | undefined;
}

export interface ResolvedHost extends HostRef {
  scopeId: number;
}

function allScopes(db: DB): ScopeRow[] {
  return db.prepare('SELECT * FROM scopes ORDER BY org, inventory').all() as unknown as ScopeRow[];
}

/** The RBAC hook: scopes the current caller may read. */
export function allowedScopes(_c: Context, db: DB): ScopeRow[] {
  return allScopes(db);
}

function makeSet(rows: ScopeRow[]): ScopeSet {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ids = rows.map((r) => r.id);
  const bySlug = new Map(rows.map((r) => [`${r.org}/${r.inventory}`, r.id]));
  return {
    ids,
    where(col = 'scope_id') {
      return ids.length ? { sql: `${col} IN (${ids.map(() => '?').join(',')})`, params: ids } : { sql: '0', params: [] };
    },
    ref(id) {
      const r = byId.get(id);
      return r ? { org: r.org, inventory: r.inventory } : { org: '', inventory: '' };
    },
    idOf(ref) {
      return bySlug.get(`${ref.org}/${ref.inventory}`);
    },
  };
}

/** Allowed scopes narrowed by the `org` and `inventory` query params (slugs). */
export function resolveScope(c: Context, db: DB): ScopeSet {
  const org = c.req.query('org') || undefined;
  const inventory = c.req.query('inventory') || undefined;
  return makeSet(
    allowedScopes(c, db).filter((s) => (org === undefined || s.org === org) && (inventory === undefined || s.inventory === inventory)),
  );
}

/** Every allowed scope (used to label rows when no filter applies). */
export function allowedSet(c: Context, db: DB): ScopeSet {
  return makeSet(allowedScopes(c, db));
}

function findAllowed(c: Context, db: DB, org: string, inventory: string): ScopeRow {
  const row = allowedScopes(c, db).find((s) => s.org === org && s.inventory === inventory);
  if (!row) throw new HTTPException(404, { message: 'Not found' });
  return row;
}

/** Scope from `:org/:inventory` path params. */
export function resolveRunScope(c: Context, db: DB): ScopeRow {
  return findAllowed(c, db, c.req.param('org') ?? '', c.req.param('inventory') ?? '');
}

/** Host from `:org/:inventory/:host` path params, or `org`/`inventory`/`host` query params. */
export function resolveHost(c: Context, db: DB): ResolvedHost {
  const host = c.req.param('host') ?? c.req.query('host');
  const org = c.req.param('org') ?? c.req.query('org');
  const inventory = c.req.param('inventory') ?? c.req.query('inventory');
  if (!host || org === undefined || inventory === undefined) {
    throw new HTTPException(400, { message: 'org, inventory and host are required' });
  }
  const row = findAllowed(c, db, org, inventory);
  return { scopeId: row.id, org: row.org, inventory: row.inventory, host };
}

/** Org → Inventory listing for the scope picker, limited to scopes that still hold data. */
export function scopeInfos(c: Context, db: DB): ScopeInfo[] {
  const hostCount = db.prepare(`
    SELECT COUNT(*) AS n FROM (
      SELECT host, kind, blob, ROW_NUMBER() OVER (PARTITION BY host, kind ORDER BY seq DESC) AS rn
      FROM host_revs WHERE scope_id = ?
    ) WHERE rn = 1 AND blob IS NOT NULL AND kind = 'static'`);
  const lastRun = db.prepare('SELECT ts FROM runs WHERE scope_id = ? ORDER BY seq DESC LIMIT 1');
  const orgs = new Map<string, ScopeInfo>();
  for (const s of allowedScopes(c, db)) {
    const hosts = (hostCount.get(s.id) as { n: number }).n;
    const run = lastRun.get(s.id) as { ts: string } | undefined;
    if (!hosts && !run) continue;
    let o = orgs.get(s.org);
    if (!o) {
      o = { org: s.org, orgName: s.org_name ?? label(s.org), orgId: s.org_id ?? undefined, inventories: [] };
      orgs.set(s.org, o);
    }
    if (s.org_name) o.orgName = s.org_name;
    o.orgId ??= s.org_id ?? undefined;
    o.inventories.push({
      inventory: s.inventory,
      name: s.inventory_name ?? label(s.inventory),
      id: s.inventory_id ?? undefined,
      hosts,
      lastRunAt: run?.ts,
    });
  }
  return [...orgs.values()].sort((a, b) => a.orgName.localeCompare(b.orgName));
}

const label = (slug: string) => (slug === LEGACY_SLUG ? 'Unscoped (legacy)' : slug);
