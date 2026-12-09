import type {
  CompareAcrossHosts,
  DiffResponse,
  FactKind,
  HostHistory,
  HostMetrics,
  HostSummary,
  IndexStatus,
  Overview,
  PathHistoryEntry,
  RunDetail,
  RunSummary,
  SearchResponse,
  TreeResponse,
} from '@factotum/core';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './client';

/** Revision selector: 'HEAD', 'HEAD~1', a sha, or for compare: 'prev' | 'lastchange' | 'none'. */
export type Rev = string;

export const useOverview = () =>
  useQuery({ queryKey: ['overview'], queryFn: () => api<Overview>('/overview'), placeholderData: keepPreviousData });

export const useHosts = () => useQuery({ queryKey: ['hosts'], queryFn: () => api<HostSummary[]>('/hosts') });

export const useRuns = () =>
  useInfiniteQuery({
    queryKey: ['runs'],
    queryFn: ({ pageParam }) => api<{ runs: RunSummary[]; nextCursor: string | null }>('/runs', { cursor: pageParam, limit: 50 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const useRun = (runId: string | undefined) =>
  useQuery({ queryKey: ['run', runId], queryFn: () => api<RunDetail>(`/runs/${encodeURIComponent(runId!)}`), enabled: !!runId, staleTime: Infinity });

export const useHostHistory = (host: string, kind?: FactKind, driftOnly = false) =>
  useInfiniteQuery({
    queryKey: ['host-history', host, kind, driftOnly],
    queryFn: ({ pageParam }) =>
      api<HostHistory>(`/hosts/${encodeURIComponent(host)}/history`, { kind, cursor: pageParam, drift: driftOnly, summaries: true, limit: 30 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export interface TreeArgs {
  host: string;
  kind: FactKind;
  at?: Rev;
  compare?: Rev;
  path?: string;
  changedOnly?: boolean;
  values?: boolean;
}

export const treeKey = (a: TreeArgs) => ['tree', a.host, a.kind, a.at ?? 'HEAD', a.compare ?? 'prev', a.path ?? '', !!a.changedOnly, !!a.values];
export const fetchTree = (a: TreeArgs) =>
  api<TreeResponse>(`/hosts/${encodeURIComponent(a.host)}/tree`, {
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

export const useHostSearch = (host: string, kind: FactKind, q: string, at?: Rev) =>
  useQuery({
    queryKey: ['search', host, kind, at, q],
    queryFn: () => api<SearchResponse>(`/hosts/${encodeURIComponent(host)}/search`, { kind, q, at }),
    enabled: q.trim().length >= 2,
    placeholderData: keepPreviousData,
  });

export const useDiff = (host: string, kind: FactKind, to?: Rev, from?: Rev, enabled = true) =>
  useQuery({
    queryKey: ['diff', host, kind, to ?? 'HEAD', from ?? 'prev'],
    queryFn: () => api<DiffResponse>('/diff', { host, kind, to, from }),
    enabled,
    placeholderData: keepPreviousData,
  });

export const useMetrics = (host: string, keys?: string[]) =>
  useQuery({
    queryKey: ['metrics', host, keys?.join(',')],
    queryFn: () => api<HostMetrics>(`/hosts/${encodeURIComponent(host)}/metrics`, { keys: keys?.join(',') }),
  });

export const usePathHistory = (host: string | undefined, path: string | undefined, kind: FactKind, deep = false) =>
  useQuery({
    queryKey: ['path-history', host, path, kind, deep],
    queryFn: () =>
      api<{ entries: (PathHistoryEntry & { path: string })[]; complete: boolean }>('/facts/path-history', { host, path, kind, deep }),
    enabled: !!host && !!path,
  });

export const useCompareAcross = (path: string | undefined, kind: FactKind) =>
  useQuery({
    queryKey: ['compare-across', path, kind],
    queryFn: () => api<CompareAcrossHosts>('/facts/compare', { path, kind }),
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
