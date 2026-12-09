/** API contract shared by server and web. */
import type { Category } from './categories.js';
import type { Change, DiffSummary, OpCounts } from './diff.js';
import type { FactNodeView, SearchHit } from './tree.js';
import type { HostRef, ScopeRef } from './scope.js';

export type FactKind = 'static' | 'dynamic';

/** Host names inside a run (changedHosts, failedHosts, …) are bare names within the run's scope. */
export interface RunSummary extends ScopeRef {
  runId: string;
  sha: string;
  ts: string;
  jobId?: string;
  attempted: number;
  successful: number;
  failed: number;
  changed: number;
  changedHosts: string[];
  failedHosts: Record<string, unknown>;
  newHosts: string[];
  notes: Record<string, string[]>;
  message: string;
}

export interface CommitInfo {
  sha: string;
  parent: string | null;
  ts: string;
  message: string;
  runId: string | null;
}

export interface HostSummary extends HostRef {
  os?: string;
  kernel?: string;
  arch?: string;
  virtualization?: string;
  lastSeen?: string;
  lastRunId?: string;
  lastDriftAt?: string;
  lastDriftSha?: string;
  driftCount30?: number;
  latestStaticChanges: number;
  latestDynamicChanges: number;
  failed: boolean;
  collectionErrors: string[];
  uptimeSeconds?: number;
  loadavg1?: number;
  memUsedPct?: number;
  maxMountUsedPct?: number;
}

export interface HeatCell extends HostRef {
  sha: string;
  runId: string | null;
  /** Static changes; -1 = file changed but not indexed yet; 0 = no change. */
  changes: number;
  /** new = first revision of the host; removed = file deleted. */
  status?: 'new' | 'changed' | 'removed';
  failed: boolean;
  indexed: boolean;
}

export interface Overview {
  head: CommitInfo | null;
  totals: {
    hosts: number;
    runs: number;
    commits: number;
    driftedLastRun: number;
    failedLastRun: number;
    staticChangesLastRun: number;
  };
  lastRun: RunSummary | null;
  recentRuns: RunSummary[];
  heatmap: { shas: CommitInfo[]; hosts: HostRef[]; cells: HeatCell[] };
  topCategories: { category: Category; count: number }[];
  topPaths: { path: string; hosts: number; count: number }[];
  hosts: HostSummary[];
  index: IndexStatus;
}

export interface IndexStatus {
  state: 'idle' | 'indexing' | 'syncing' | 'error';
  commitsTotal: number;
  commitsIndexed: number;
  oldestIndexed?: string;
  lastFetch?: string;
  lastError?: string;
  head?: string;
}

export interface HostRevision {
  sha: string;
  ts: string;
  runId: string | null;
  message: string;
  kind: FactKind;
  blob: string | null;
  summary?: DiffSummary;
}

export interface HostHistory extends HostRef {
  revisions: HostRevision[];
  nextCursor: string | null;
}

export interface TreeResponse extends HostRef {
  kind: FactKind;
  at: string;
  compare: string | null;
  node: FactNodeView;
  children: FactNodeView[];
  value?: unknown;
  beforeValue?: unknown;
}

export interface DiffResponse extends HostRef {
  kind: FactKind;
  from: string | null;
  to: string;
  summary: DiffSummary;
  changes: Change[];
}

export interface RunDetail extends RunSummary {
  hosts: { host: string; kind: FactKind; summary: DiffSummary }[]; // bare names in the run's scope
}

export interface MetricPoint {
  ts: string;
  sha: string;
  value: number;
}

export interface HostMetrics extends HostRef {
  series: Record<string, MetricPoint[]>;
}

export interface PathHistoryEntry {
  sha: string;
  ts: string;
  runId: string | null;
  op: Change['op'];
  old?: unknown;
  new?: unknown;
}

export interface CompareAcrossHosts {
  path: string;
  kind: FactKind;
  values: (HostRef & { value: unknown; present: boolean })[];
}

export interface SearchResponse {
  hits: SearchHit[];
}

export type { OpCounts };
