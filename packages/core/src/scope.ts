/**
 * Scope = AAP Organization → Inventory. In the store each scope owns the prefixes
 * `facts/<org>/<inventory>/` and `runs/<org>/<inventory>/`; `org`/`inventory` here are
 * those directory slugs. Real names come from `facts/<org>/<inventory>/_meta.yml`.
 * Legacy flat-layout files (pre-scope) carry the placeholder scope `_`/`_`.
 */
export interface ScopeRef {
  org: string;
  inventory: string;
}

export interface HostRef extends ScopeRef {
  host: string;
}

export interface InventoryInfo {
  inventory: string;
  name: string;
  id?: number | string;
  hosts: number;
  lastRunAt?: string;
}

export interface ScopeInfo {
  org: string;
  orgName: string;
  orgId?: number | string;
  inventories: InventoryInfo[];
}

/** Stable string key for a host across scopes (map keys, React keys, URL params). */
export function hostKey(ref: HostRef): string {
  return `${ref.org}/${ref.inventory}/${ref.host}`;
}

export function parseHostKey(key: string): HostRef | null {
  const parts = key.split('/');
  if (parts.length !== 3 || !parts[2]) return null;
  return { org: parts[0], inventory: parts[1], host: parts[2] };
}

export function scopeKey(ref: ScopeRef): string {
  return `${ref.org}/${ref.inventory}`;
}

export function sameHost(a: HostRef, b: HostRef): boolean {
  return a.host === b.host && a.org === b.org && a.inventory === b.inventory;
}
