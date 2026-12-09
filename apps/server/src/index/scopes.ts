import type { DB } from './db.js';

/** Maps (org, inventory) directory slugs to `scopes.id`, creating rows on first sight. */
export class ScopeIds {
  private cache = new Map<string, number>();

  constructor(private readonly db: DB) {}

  clear(): void {
    this.cache.clear();
  }

  id(org: string, inventory: string): number {
    const key = `${org}/${inventory}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    this.db.prepare('INSERT OR IGNORE INTO scopes(org, inventory) VALUES (?, ?)').run(org, inventory);
    const row = this.db.prepare('SELECT id FROM scopes WHERE org = ? AND inventory = ?').get(org, inventory) as { id: number };
    this.cache.set(key, row.id);
    return row.id;
  }

  /** Apply a parsed `_meta.yml` (real AAP names and ids) to a scope. */
  applyMeta(id: number, meta: unknown): void {
    const m = (meta ?? {}) as { organization?: Record<string, unknown>; inventory?: Record<string, unknown> };
    const s = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v));
    this.db
      .prepare('UPDATE scopes SET org_name = ?, inventory_name = ?, org_id = ?, inventory_id = ? WHERE id = ?')
      .run(s(m.organization?.name), s(m.inventory?.name), s(m.organization?.id), s(m.inventory?.id), id);
  }
}
