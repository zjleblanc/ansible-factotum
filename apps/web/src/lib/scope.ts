import type { HostRef, ScopeRef } from '@factotum/core';
import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { useScopes } from '../api/hooks';

/**
 * The global Organization → Inventory filter. The URL (`?org=&inv=`, directory slugs)
 * is the source of truth so filtered views can be shared; every in-app link carries it.
 */
export interface ScopeFilter {
  org?: string;
  inventory?: string;
}

export function useScope(): ScopeFilter {
  const [sp] = useSearchParams();
  const org = sp.get('org') || undefined;
  const inventory = sp.get('inv') || undefined;
  return useMemo(() => ({ org, inventory }), [org, inventory]);
}

/** API params for list endpoints. */
export const scopeParams = (s: ScopeFilter) => ({ org: s.org, inventory: s.inventory });

/** Append the filter to an in-app path (keeps any query it already has). */
export function withScope(to: string, s: ScopeFilter): string {
  const [path, query = ''] = to.split('?');
  const u = new URLSearchParams(query);
  if (s.org) u.set('org', s.org);
  if (s.inventory) u.set('inv', s.inventory);
  const q = u.toString();
  return q ? `${path}?${q}` : path;
}

const enc = encodeURIComponent;
const toQuery = (params?: Record<string, string | undefined>) =>
  Object.entries(params ?? {})
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${enc(v!)}`)
    .join('&');

export const hostPath = (ref: HostRef) => `/hosts/${enc(ref.org)}/${enc(ref.inventory)}/${enc(ref.host)}`;
export const runPath = (ref: ScopeRef, runId: string) => `/runs/${enc(ref.org)}/${enc(ref.inventory)}/${enc(runId)}`;

/** Link builders that keep the current scope filter. */
export function useLinks() {
  const scope = useScope();
  return useMemo(
    () => ({
      to: (path: string) => withScope(path, scope),
      host: (ref: HostRef, params?: Record<string, string | undefined>) => {
        const q = toQuery(params);
        return withScope(`${hostPath(ref)}${q ? `?${q}` : ''}`, scope);
      },
      run: (ref: ScopeRef, runId: string) => withScope(runPath(ref, runId), scope),
    }),
    [scope],
  );
}

/** Change the filter in place (current page, other params kept). */
export function useSetScope() {
  const [sp] = useSearchParams();
  const loc = useLocation();
  const nav = useNavigate();
  return useCallback(
    (s: ScopeFilter) => {
      const next = new URLSearchParams(sp);
      for (const [k, v] of [
        ['org', s.org],
        ['inv', s.inventory],
      ] as const) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      // A selected host/node belongs to the previous scope; drop it.
      next.delete('host');
      const q = next.toString();
      nav(`${loc.pathname}${q ? `?${q}` : ''}`);
    },
    [sp, loc.pathname, nav],
  );
}

/** Display names for scope slugs, from /api/scopes. */
export function useScopeNames() {
  const { data } = useScopes();
  return useMemo(() => {
    const orgs = new Map((data ?? []).map((o) => [o.org, o]));
    const inventoryCount = (data ?? []).reduce((n, o) => n + o.inventories.length, 0);
    return {
      data,
      inventoryCount,
      orgName: (org: string) => orgs.get(org)?.orgName ?? org,
      inventoryName: (org: string, inventory: string) =>
        orgs.get(org)?.inventories.find((i) => i.inventory === inventory)?.name ?? inventory,
    };
  }, [data]);
}

/**
 * Whether rows should name their inventory: true unless the filter pins a single
 * inventory or the store only has one.
 */
export function useShowScope(): boolean {
  const s = useScope();
  const { inventoryCount } = useScopeNames();
  return !(s.org && s.inventory) && inventoryCount > 1;
}
