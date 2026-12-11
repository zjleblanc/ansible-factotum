import type {
  CompareAcrossHosts,
  DiffResponse,
  FactKind,
  HostCommits,
  ResolvedRevs,
  HostHistory,
  HostMetrics,
  HostSummary,
  IndexStatus,
  Overview,
  PathHistoryEntry,
  RunDetail,
  RunSummary,
  ScopeInfo,
  ScopeRef,
  SearchResponse,
  SoftwareResponse,
  SoftwareType,
  TreeResponse,
  HostRef,
} from '@factotum/core';
import { hostKey } from '@factotum/core';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './client';
import { scopeParams, type ScopeFilter } from '../lib/scope';

const enc = encodeURIComponent;
const hostBase = (h: HostRef) => `/hosts/${enc(h.org)}/${enc(h.inventory)}/${enc(h.host)}`;

/**
 * Revision selector: 'HEAD', 'HEAD~1', a sha, or for compare: 'prev' (the commit before `at`; the API
 * default) | 'lastchange' (the last state that differs from `at`; the host page default) | 'none'.
 */
export type Rev = string;

/** Organization → Inventory tree the user can see (scope picker, display names). */
export const useScopes = () => useQuery({ queryKey: ['scopes'], queryFn: () => api<ScopeInfo[]>('/scopes'), staleTime: 60_000 });

const sk = (s: ScopeFilter) => [s.org ?? '', s.inventory ?? ''];

export const useOverview = (scope: ScopeFilter) =>
  useQuery({
    queryKey: ['overview', ...sk(scope)],
    queryFn: () => api<Overview>('/overview', scopeParams(scope)),
    placeholderData: keepPreviousData,
  });

export const useHosts = (scope: ScopeFilter) =>
  useQuery({ queryKey: ['hosts', ...sk(scope)], queryFn: () => api<HostSummary[]>('/hosts', scopeParams(scope)) });

export const useRuns = (scope: ScopeFilter) =>
  useInfiniteQuery({
    queryKey: ['runs', ...sk(scope)],
    queryFn: ({ pageParam }) =>
      api<{ runs: RunSummary[]; nextCursor: string | null }>('/runs', { ...scopeParams(scope), cursor: pageParam, limit: 50 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const useRun = (scope: ScopeRef | undefined, runId: string | undefined) =>
  useQuery({
    queryKey: ['run', scope?.org, scope?.inventory, runId],
    queryFn: () => api<RunDetail>(`/runs/${enc(scope!.org)}/${enc(scope!.inventory)}/${enc(runId!)}`),
    enabled: !!scope && !!runId,
    staleTime: Infinity,
  });

export const useHostHistory = (host: HostRef, kind?: FactKind, driftOnly = false) =>
  useInfiniteQuery({
    queryKey: ['host-history', hostKey(host), kind, driftOnly],
    queryFn: ({ pageParam }) =>
      api<HostHistory>(`${hostBase(host)}/history`, { kind, cursor: pageParam, drift: driftOnly, summaries: true, limit: 30 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export interface TreeArgs {
  host: HostRef;
  kind: FactKind;
  at?: Rev;
  compare?: Rev;
  path?: string;
  changedOnly?: boolean;
  values?: boolean;
}

export const treeKey = (a: TreeArgs) => ['tree', hostKey(a.host), a.kind, a.at ?? 'HEAD', a.compare ?? 'prev', a.path ?? '', !!a.changedOnly, !!a.values];
export const fetchTree = (a: TreeArgs) =>
  api<TreeResponse>(`${hostBase(a.host)}/tree`, {
    kind: a.kind,
    at: a.at,
    compare: a.compare,
    path: a.path,
    changedOnly: a.changedOnly,
    values: a.values,
  });

export const useTree = (a: TreeArgs, enabled = true) =>
  useQuery({ queryKey: treeKey(a), queryFn: () => fetchTree(a), enabled, placeholderData: keepPreviousData });

export const loadTreeChildren = (qc: QueryClient, a: TreeArgs) => qc.fetchQuery({ queryKey: treeKey(a), queryFn: () => fetchTree(a) });

export const useHostSearch = (host: HostRef, kind: FactKind, q: string, at?: Rev) =>
  useQuery({
    queryKey: ['search', hostKey(host), kind, at, q],
    queryFn: () => api<SearchResponse>(`${hostBase(host)}/search`, { kind, q, at }),
    enabled: q.trim().length >= 2,
    placeholderData: keepPreviousData,
  });

export const useDiff = (host: HostRef, kind: FactKind, to?: Rev, from?: Rev, enabled = true) =>
  useQuery({
    queryKey: ['diff', hostKey(host), kind, to ?? 'HEAD', from ?? 'prev'],
    queryFn: () => api<DiffResponse>('/diff', { ...host, kind, to, from }),
    enabled,
    placeholderData: keepPreviousData,
  });

/** Package or service table at `at` beside `compare` (static document; default compare: previous commit). */
export const useSoftware = (host: HostRef, type: SoftwareType, at?: Rev, compare?: Rev) =>
  useQuery({
    queryKey: ['software', hostKey(host), type, at ?? 'HEAD', compare ?? 'prev'],
    queryFn: () => api<SoftwareResponse>(`${hostBase(host)}/software`, { type, at, compare }),
    placeholderData: keepPreviousData,
  });

export interface HostCommitArgs {
  kind: FactKind;
  /** at = Current picker (any commit); compare = Previous picker (commits older than `current`). */
  role: 'at' | 'compare';
  /** The chosen Current revision; every count is relative to it. */
  current: Rev;
  category?: SoftwareType;
  /** Previous picker: only commits where the host changed and whose state differs from Current. */
  changesOnly?: boolean;
  q?: string;
}

/** Choices for the host page's Current / Previous pickers (paged; search by sha or run id). */
export const useHostCommits = (host: HostRef, a: HostCommitArgs, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['host-commits', hostKey(host), a.kind, a.role, a.current, a.category ?? '', !!a.changesOnly, a.q ?? ''],
    queryFn: ({ pageParam }) =>
      api<HostCommits>(`${hostBase(host)}/commits`, {
        kind: a.kind,
        role: a.role,
        current: a.current,
        category: a.category,
        changes: a.changesOnly,
        q: a.q,
        cursor: pageParam,
        limit: 30,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    placeholderData: keepPreviousData,
  });

/** The commits a Current / Previous selection resolves to (e.g. which commit "Most recent drift" is). */
export const useResolvedRevs = (host: HostRef, kind: FactKind, at: Rev, compare?: Rev) =>
  useQuery({
    queryKey: ['resolve', hostKey(host), kind, at, compare ?? ''],
    queryFn: () => api<ResolvedRevs>(`${hostBase(host)}/resolve`, { kind, at, compare }),
    placeholderData: keepPreviousData,
  });

export const useMetrics = (host: HostRef, keys?: string[]) =>
  useQuery({
    queryKey: ['metrics', hostKey(host), keys?.join(',')],
    queryFn: () => api<HostMetrics>(`${hostBase(host)}/metrics`, { keys: keys?.join(',') }),
  });

export const usePathHistory = (host: HostRef | undefined, path: string | undefined, kind: FactKind, deep = false) =>
  useQuery({
    queryKey: ['path-history', host ? hostKey(host) : '', path, kind, deep],
    queryFn: () =>
      api<{ entries: (PathHistoryEntry & { path: string })[]; complete: boolean }>('/facts/path-history', { ...host, path, kind, deep }),
    enabled: !!host && !!path,
  });

export const useCompareAcross = (scope: ScopeFilter, path: string | undefined, kind: FactKind) =>
  useQuery({
    queryKey: ['compare-across', ...sk(scope), path, kind],
    queryFn: () => api<CompareAcrossHosts>('/facts/compare', { ...scopeParams(scope), path, kind }),
    enabled: !!path,
  });

export const useIndexStatus = () =>
  useQuery({ queryKey: ['index-status'], queryFn: () => api<IndexStatus>('/index/status'), refetchInterval: 30_000 });

/**
 * Live updates over SSE: status pings update the index indicator; a `head` event
 * (new commits in the store) invalidates HEAD-relative queries. Pinned-sha queries
 * are immutable and stay cached.
 */
export function useLiveUpdates() {
  const qc = useQueryClient();
  useEffect(() => {
    const es = new EventSource('/api/events');
    es.addEventListener('status', (e) => qc.setQueryData(['index-status'], JSON.parse((e as MessageEvent).data)));
    es.addEventListener('head', () => {
      void qc.invalidateQueries({
        predicate: (q) => !['run'].includes(q.queryKey[0] as string),
      });
    });
    return () => es.close();
  }, [qc]);
}

export async function refreshStore(qc: QueryClient) {
  const status = await api<IndexStatus>('/refresh', undefined, { method: 'POST' });
  qc.setQueryData(['index-status'], status);
  await qc.invalidateQueries();
}
