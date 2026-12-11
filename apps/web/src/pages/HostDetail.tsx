import { sameHost, type FactKind, type HostRef } from '@factotum/core';
import {
  Alert,
  Breadcrumb,
  BreadcrumbItem,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Label,
  PageSection,
  Spinner,
  Switch,
  Tab,
  Tabs,
  TabTitleText,
  Title,
  ToggleGroup,
  ToggleGroupItem,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import { Activity, Cog, FolderTree, GitCommitHorizontal, GitCompareArrows, History, Package, Server, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useDiff, useHostHistory, useHosts, useMetrics } from '../api/hooks';
import { Sparkline } from '../components/charts';
import { DiffList } from '../components/DiffList';
import { FactBrowser } from '../components/FactBrowser';
import { NodeDetail } from '../components/NodeDetail';
import { OpBadges } from '../components/OpIcon';
import { RevChip } from '../components/RevChip';
import { CurrentPicker, PreviousPicker } from '../components/RevisionPicker';
import { SoftwareTable } from '../components/SoftwareTable';
import { duration, fullDateTime, pct, relTime, shortDateTime, shortSha } from '../lib/format';
import { RunRef } from '../components/RunRef';
import { useScopeCrumbs } from '../components/ScopeCrumbs';
import { useLinks } from '../lib/scope';

type TabKey = 'changes' | 'facts' | 'packages' | 'services' | 'metrics' | 'history';
/** Tabs that read one revision against another (the Current / Previous pickers). */
const REV_TABS: TabKey[] = ['changes', 'facts', 'packages', 'services'];
/** Package and service tables come from static facts only. */
const STATIC_TABS: TabKey[] = ['packages', 'services'];

export default function HostDetail() {
  const params = useParams();
  const host: HostRef = { org: params.org ?? '', inventory: params.inventory ?? '', host: params.host ?? '' };
  const links = useLinks();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as TabKey) ?? 'changes';
  const kind = (sp.get('kind') as FactKind) ?? 'static';
  const at = sp.get('at') ?? 'HEAD';
  // Default baseline: the last state that differs from `at` (skips runs with identical facts).
  const compare = sp.get('compare') ?? 'lastchange';
  const path = sp.get('path') ?? undefined;
  const changedOnly = sp.get('changed') === '1';
  const set = (patch: Record<string, string | undefined>) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) v === undefined ? n.delete(k) : n.set(k, v);
        return n;
      },
      { replace: true },
    );

  // Summary for this exact host (the same name can exist in several inventories).
  const hosts = useHosts({ org: host.org, inventory: host.inventory });
  const summary = hosts.data?.find((h) => sameHost(h, host));
  const crumbs = useScopeCrumbs(host, '/hosts');
  // Packages and services live in the static document, so their revision pickers list static revisions.
  const revKind: FactKind = STATIC_TABS.includes(tab) ? 'static' : kind;
  const softwareTab = tab === 'packages' || tab === 'services' ? tab : undefined;
  // Static / dynamic lives inside the views that use it (Changes, Facts, History).
  const kindToggle = (
    <ToggleGroup aria-label="Fact kind">
      <ToggleGroupItem text="Static (drift)" isSelected={kind === 'static'} onChange={() => set({ kind: 'static', path: undefined })} />
      <ToggleGroupItem text="Dynamic (state)" isSelected={kind === 'dynamic'} onChange={() => set({ kind: 'dynamic', path: undefined })} />
    </ToggleGroup>
  );

  return (
    <>
      <PageSection>
        <Breadcrumb>
          <BreadcrumbItem><Link to={links.to('/hosts')}>Hosts</Link></BreadcrumbItem>
          {crumbs}
          <BreadcrumbItem isActive>{host.host}</BreadcrumbItem>
        </Breadcrumb>
        <Title headingLevel="h1" className="fx-icon-inline" style={{ marginBlockStart: '.5rem', display: 'flex' }}>
          <Server size={24} aria-hidden /> <span className="fx-mono">{host.host}</span>
          {summary?.failed && <Label color="red">Collection failed</Label>}
        </Title>
        {summary && (
          <DescriptionList isHorizontal isCompact columnModifier={{ default: '2Col', lg: '3Col' }} style={{ marginBlockStart: '1rem' }}>
            <DescriptionListGroup><DescriptionListTerm>OS</DescriptionListTerm><DescriptionListDescription>{summary.os ?? '—'}</DescriptionListDescription></DescriptionListGroup>
            <DescriptionListGroup><DescriptionListTerm>Kernel</DescriptionListTerm><DescriptionListDescription className="fx-mono">{summary.kernel ?? '—'}</DescriptionListDescription></DescriptionListGroup>
            <DescriptionListGroup><DescriptionListTerm>Uptime</DescriptionListTerm><DescriptionListDescription>{duration(summary.uptimeSeconds)}</DescriptionListDescription></DescriptionListGroup>
            <DescriptionListGroup><DescriptionListTerm>Last seen</DescriptionListTerm><DescriptionListDescription>{relTime(summary.lastSeen)}</DescriptionListDescription></DescriptionListGroup>
            <DescriptionListGroup><DescriptionListTerm>Last drift</DescriptionListTerm><DescriptionListDescription>{summary.lastDriftAt ? relTime(summary.lastDriftAt) : 'none recorded'}</DescriptionListDescription></DescriptionListGroup>
            <DescriptionListGroup><DescriptionListTerm>Memory used</DescriptionListTerm><DescriptionListDescription>{pct(summary.memUsedPct)}</DescriptionListDescription></DescriptionListGroup>
            <DescriptionListGroup><DescriptionListTerm>Fullest mount</DescriptionListTerm><DescriptionListDescription>{pct(summary.maxMountUsedPct)}</DescriptionListDescription></DescriptionListGroup>
            <DescriptionListGroup><DescriptionListTerm>Virtualization</DescriptionListTerm><DescriptionListDescription>{summary.virtualization ?? '—'}</DescriptionListDescription></DescriptionListGroup>
          </DescriptionList>
        )}
        {summary?.lastRun?.failure !== undefined && (
          <Alert isInline isPlain variant="danger" title={<>Collection failed in the latest run · <RunRef runId={summary.lastRun.runId} ts={summary.lastRun.ts} scope={host} /></>} style={{ marginBlockStart: '.5rem' }}>
            <code>{typeof summary.lastRun.failure === 'string' ? summary.lastRun.failure : JSON.stringify(summary.lastRun.failure)}</code>
          </Alert>
        )}
        {summary?.lastRun && summary.lastRun.notes.length > 0 && (
          <Alert isInline isPlain variant="warning" customIcon={<TriangleAlert size={16} />} title={<>Notes from the latest run · <RunRef runId={summary.lastRun.runId} ts={summary.lastRun.ts} scope={host} /></>} style={{ marginBlockStart: '.5rem' }}>
            {summary.lastRun.notes.map((m, i) => <div key={i} className="fx-mono" style={{ fontSize: 'var(--pf-t--global--font--size--sm)' }}>{m}</div>)}
          </Alert>
        )}
        {summary?.collectionErrors.map((e, i) => (
          <Alert key={i} isInline isPlain variant="warning" title="Collection warning" style={{ marginBlockStart: '.5rem' }}>
            <span className="fx-mono">{e}</span>
          </Alert>
        ))}
      </PageSection>

      <PageSection>
        {REV_TABS.includes(tab) && (
          <Toolbar className="fx-rev-toolbar">
            <ToolbarContent>
              <ToolbarItem>
                {/* A new Current resets Previous to Most recent drift (a picked commit may not be older any more). */}
                <CurrentPicker host={host} kind={revKind} category={softwareTab} value={at} onChange={(v) => set({ at: v === 'HEAD' ? undefined : v, compare: undefined })} />
              </ToolbarItem>
              <ToolbarItem>
                <PreviousPicker host={host} kind={revKind} category={softwareTab} value={compare} current={at} onChange={(v) => set({ compare: v === 'lastchange' ? undefined : v })} />
              </ToolbarItem>
            </ToolbarContent>
          </Toolbar>
        )}

        <Tabs activeKey={tab} onSelect={(_e, k) => set({ tab: String(k) })} aria-label="Host views" mountOnEnter unmountOnExit>
          <Tab eventKey="changes" title={<TabTitleText><span className="fx-icon-inline"><GitCompareArrows size={14} aria-hidden /> Changes</span></TabTitleText>}>
            <ChangesTab host={host} kind={kind} at={at} compare={compare} kindToggle={kindToggle} />
          </Tab>
          <Tab eventKey="facts" title={<TabTitleText><span className="fx-icon-inline"><FolderTree size={14} aria-hidden /> Facts</span></TabTitleText>}>
            <div className="fx-row" style={{ marginBlockStart: '1rem' }}>{kindToggle}</div>
            <div className="fx-split" style={{ marginBlockStart: '1rem' }}>
              <Card>
                <CardHeader actions={{ actions: <Switch id="changed-only" label="Changed only" isChecked={changedOnly} onChange={(_e, v) => set({ changed: v ? '1' : undefined })} isReversed />, hasNoOffset: true }}>
                  <CardTitle>Facts</CardTitle>
                </CardHeader>
                <CardBody>
                  <FactBrowser
                    host={host}
                    kind={kind}
                    at={at}
                    compare={compare}
                    changedOnly={changedOnly}
                    selectedPath={path}
                    onSelect={(p, op) => set({ path: p, ...(changedOnly && !op ? { changed: undefined } : {}) })}
                  />
                </CardBody>
              </Card>
              <div className="fx-sticky">
                <NodeDetail host={host} kind={kind} at={at} compare={compare} path={path} />
              </div>
            </div>
          </Tab>
          <Tab eventKey="packages" title={<TabTitleText><span className="fx-icon-inline"><Package size={14} aria-hidden /> Packages</span></TabTitleText>}>
            <SoftwareTable host={host} type="packages" at={at} compare={compare} />
          </Tab>
          <Tab eventKey="services" title={<TabTitleText><span className="fx-icon-inline"><Cog size={14} aria-hidden /> Services</span></TabTitleText>}>
            <SoftwareTable host={host} type="services" at={at} compare={compare} />
          </Tab>
          <Tab eventKey="metrics" title={<TabTitleText><span className="fx-icon-inline"><Activity size={14} aria-hidden /> Metrics</span></TabTitleText>}>
            <MetricsTab host={host} />
          </Tab>
          <Tab eventKey="history" title={<TabTitleText><span className="fx-icon-inline"><History size={14} aria-hidden /> History</span></TabTitleText>}>
            <div className="fx-row" style={{ marginBlockStart: '1rem' }}>{kindToggle}</div>
            <HistoryTab host={host} kind={kind} onPick={(sha) => set({ tab: 'changes', at: sha, compare: undefined })} />
          </Tab>
        </Tabs>
      </PageSection>
    </>
  );
}

function ChangesTab({ host, kind, at, compare, kindToggle }: { host: HostRef; kind: FactKind; at: string; compare: string; kindToggle: ReactNode }) {
  // The diff endpoint resolves symbolic compare choices (lastchange / prev / none) itself.
  const links = useLinks();
  const diff = useDiff(host, kind, at, compare);
  if (diff.isLoading || diff.error || !diff.data) {
    return (
      <div style={{ marginBlockStart: '1rem', display: 'grid', gap: '1rem', justifyItems: 'start' }}>
        {kindToggle}
        {diff.isLoading && <Spinner aria-label="Loading changes" />}
        {diff.error && <Alert isInline variant="danger" title="Could not load diff">{(diff.error as Error).message}</Alert>}
      </div>
    );
  }
  const d = diff.data;
  const hrefFor = (p: string) => links.host(host, { tab: 'facts', kind, at: d.to, compare: d.from ?? 'none', changed: '1', path: p });
  return (
    <div style={{ marginBlockStart: '1rem' }} className={diff.isPlaceholderData ? 'fx-refetching' : undefined}>
      <p className="fx-row" style={{ marginBlockEnd: '1rem' }}>
        <RevChip role="base" sha={d.from} /> → <RevChip role="at" sha={d.to} />
        <span className="fx-subtle">· {d.summary.total} change{d.summary.total === 1 ? '' : 's'}</span>
        {kind === 'dynamic' && <Label isCompact color="purple">Dynamic facts change every run — this is state, not drift</Label>}
      </p>
      <DiffList changes={d.changes} pathHref={(c) => hrefFor(c.path)} leading={kindToggle} />
    </div>
  );
}

function HistoryTab({ host, kind, onPick }: { host: HostRef; kind: FactKind; onPick: (sha: string) => void }) {
  const hist = useHostHistory(host, kind, false);
  if (hist.isLoading) return <Spinner aria-label="Loading history" />;
  const revs = hist.data?.pages.flatMap((p) => p.revisions) ?? [];
  return (
    <div style={{ marginBlockStart: '1rem' }}>
      <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '.5rem' }} aria-label={`${kind} revisions for ${host.host}`}>
        {revs.map((r) => (
          <li key={r.sha + r.kind}>
            <Card isCompact isClickable isSelectable={false}>
              <CardHeader selectableActions={{ onClickAction: () => onPick(r.sha), selectableActionAriaLabel: `Open changes at ${shortSha(r.sha)}` }}>
                <div className="fx-row">
                  <span title={fullDateTime(r.ts)} style={{ fontWeight: 600 }}>{shortDateTime(r.ts)}</span>
                  <RunRef runId={r.runId} scope={host} showDate={false} />
                  <span className="fx-icon-inline fx-mono fx-subtle" title={r.sha}><GitCommitHorizontal size={14} aria-hidden />{shortSha(r.sha)}</span>
                  {r.summary ? (
                    r.summary.total === 0 ? (
                      <Label isCompact>Rewritten, no semantic change</Label>
                    ) : (
                      <OpBadges counts={r.summary.ops} />
                    )
                  ) : (
                    <Label isCompact>first revision / not indexed</Label>
                  )}
                </div>
              </CardHeader>
            </Card>
          </li>
        ))}
      </ol>
      {hist.hasNextPage && (
        <Button variant="secondary" icon={<History size={14} aria-hidden />} style={{ marginBlockStart: '1rem' }} onClick={() => void hist.fetchNextPage()} isLoading={hist.isFetchingNextPage}>
          Load older revisions
        </Button>
      )}
      {!hist.hasNextPage && revs.length > 0 && <p className="fx-subtle" style={{ marginBlockStart: '1rem' }}>Beginning of recorded history.</p>}
    </div>
  );
}

const METRICS: { key: string; label: string; format: (v: number) => string; domain?: [number, number] }[] = [
  { key: 'loadavg.1m', label: 'Load average (1m)', format: (v) => v.toFixed(2) },
  { key: 'loadavg.5m', label: 'Load average (5m)', format: (v) => v.toFixed(2) },
  { key: 'memory.used_pct', label: 'Memory used', format: (v) => `${v.toFixed(1)}%`, domain: [0, 100] },
  { key: 'mount.max_used_pct', label: 'Fullest mount', format: (v) => `${v.toFixed(1)}%`, domain: [0, 100] },
  { key: 'uptime_seconds', label: 'Uptime', format: (v) => duration(v) },
];

function MetricsTab({ host }: { host: HostRef }) {
  const m = useMetrics(host, METRICS.map((x) => x.key));
  if (m.isLoading) return <Spinner aria-label="Loading metrics" />;
  return (
    <div className="fx-grid" style={{ marginBlockStart: '1rem' }}>
      {METRICS.map((x) => {
        const pts = m.data?.series[x.key] ?? [];
        const last = pts.at(-1);
        return (
          <div key={x.key} className="fx-span-4">
            <Card isCompact className="fx-card">
              <CardBody>
                <div className="fx-kpi-label">{x.label}</div>
                <div className="fx-kpi-value" style={{ fontSize: '1.5rem' }}>{last ? x.format(last.value) : '—'}</div>
                <Sparkline points={pts} format={x.format} ariaLabel={`${x.label} over ${pts.length} runs`} domain={x.domain} />
                <div className="fx-kpi-meta">{pts.length} samples{pts[0] ? ` since ${shortDateTime(pts[0].ts)}` : ''}</div>
              </CardBody>
            </Card>
          </div>
        );
      })}
    </div>
  );
}
