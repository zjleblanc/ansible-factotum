/** API contract shared by server and web. */
import type { Category } from './categories.js';
import type { Change, ChangeOp, DiffSummary, OpCounts } from './diff.js';
import type { FactNodeView, SearchHit } from './tree.js';
import type { HostRef, ScopeRef } from './scope.js';
import type { PackageRow, ServiceRow, SoftwareType, StatusCounts } from './software.js';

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
  /** From the latest run of the host's inventory: why collection failed (when `failed`) and any notes it left for this host. */
  lastRun?: { runId: string; ts: string; failure?: unknown; notes: string[] };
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
  /** Static drift grouped into fact families over the scope's last 30 commits. */
  drift: { window: CommitInfo[]; families: DriftFamily[] };
  hosts: HostSummary[];
  index: IndexStatus;
}

/** One fact family's drift in the window (see `factFamily`). */
export interface DriftFamily {
  family: string;
  category: Category;
  /** Distinct hosts with a change in this family. */
  hosts: number;
  /** Distinct members (list items / interfaces) that changed; 0 when the family has none. */
  members: number;
  changes: number;
  /** Commits in the window with at least one change. */
  commits: number;
  /** Hosts changed per window commit, oldest → newest (aligned with `drift.window`). */
  activity: number[];
  /** Most recent change, as a concrete example. Values are JSON-encoded leaves. */
  latest: HostRef & { path: string; op: ChangeOp; old?: string; new?: string; sha: string; ts: string };
}

/** A commit as shown in the host page's revision pickers. */
export interface CommitRef {
  sha: string;
  ts: string;
  runId: string | null;
}

/**
 * `GET /api/hosts/:org/:inventory/:host/resolve?kind&at&compare`: the commits a Current / Previous
 * selection (including symbolic `HEAD`, `lastchange`, `prev`) resolves to. `compare` is null with
 * `compare=none`, when omitted, or when there is no earlier state.
 */
export interface ResolvedRevs {
  at: CommitRef;
  compare: CommitRef | null;
}

/** One choice in a host's Current / Previous revision pickers. */
export interface HostCommit {
  sha: string;
  ts: string;
  runId: string | null;
  message: string;
  /** This host's facts (of the requested kind) changed in this commit. */
  hostChanged: boolean;
  /**
   * Differences between this commit's state and the chosen Current revision's, in the view's units
   * (package/service rows with `category`, changed facts otherwise). null = Current has no facts.
   */
  count: number | null;
}

/**
 * `GET /api/hosts/:org/:inventory/:host/commits?role=at|compare&current&kind&category&changes&q&cursor&limit`:
 * commits of the host's inventory since its first collection, newest first, counted against `current`.
 * `role=compare` lists only commits older than `current`; `changes=1` keeps only commits where the host
 * changed and whose state differs from Current.
 */
export interface HostCommits {
  commits: HostCommit[];
  nextCursor: string | null;
}

/** `GET /api/hosts/:org/:inventory/:host/software?type&at&compare`. */
export interface SoftwareResponse extends HostRef {
  type: SoftwareType;
  at: string;
  /** Comparison revision, or null with `compare=none` (then `previous` is empty and every row is unchanged). */
  compare: string | null;
  /** Commit timestamps of `at` and `compare` (ISO). */
  atTs: string;
  compareTs: string | null;
  /** False when the host's static document has no map for this type (not collected, e.g. Windows or disabled). */
  collected: boolean;
  counts: StatusCounts;
  packages?: PackageRow[];
  services?: ServiceRow[];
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
