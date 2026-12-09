import { CATEGORY_LABELS, type Overview } from '@factotum/core';
import {
  Alert,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  EmptyState,
  EmptyStateBody,
  List,
  ListItem,
  PageSection,
  Spinner,
  Title,
} from '@patternfly/react-core';
import { Clock, Database, GitCompareArrows, Server, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useNavigate } from 'react-router';
import { ScopeLabel } from '../components/HostName';
import { useLinks, useScope } from '../lib/scope';
import { useOverview } from '../api/hooks';
import { BarList, ColumnChart } from '../components/charts';
import { DriftHeatmap } from '../components/DriftHeatmap';
import { HostTable } from '../components/HostTable';
import { dateTime, formatCommitMessage, fullDateTime, num, relTime, runLabel, runSummary, shortDateTime, shortSha } from '../lib/format';

function Kpi({ icon: Icon, label, value, meta, hero }: { icon: typeof Server; label: string; value: React.ReactNode; meta?: React.ReactNode; hero?: boolean }) {
  return (
    <Card isCompact className={hero ? 'fx-kpi-hero' : undefined}>
      <CardBody>
        <div className="fx-kpi-label">
          <Icon size={14} aria-hidden /> {label}
        </div>
        <div className="fx-kpi-value">{value}</div>
        {meta && <div className="fx-kpi-meta">{meta}</div>}
      </CardBody>
    </Card>
  );
}

function Kpis({ o }: { o: Overview }) {
  const idx = o.index.commitsTotal ? Math.round((o.index.commitsIndexed / o.index.commitsTotal) * 100) : 100;
  return (
    <div className="fx-kpis">
      <Kpi
        hero
        icon={GitCompareArrows}
        label="Hosts drifted, latest run"
        value={num(o.totals.driftedLastRun)}
        meta={`${num(o.totals.staticChangesLastRun)} static fact changes`}
      />
      <Kpi icon={Server} label="Hosts" value={num(o.totals.hosts)} meta={`${num(o.totals.runs)} runs recorded`} />
      <Kpi
        icon={ShieldAlert}
        label="Collection failures"
        value={num(o.totals.failedLastRun)}
        meta={o.lastRun ? `of ${o.lastRun.attempted} attempted` : undefined}
      />
      <Kpi icon={Clock} label="Last run" value={relTime(o.lastRun?.ts ?? o.head?.ts)} meta={o.lastRun ? runSummary(o.lastRun.runId, o.lastRun.ts) : undefined} />
      <Kpi icon={Database} label="History indexed" value={`${idx}%`} meta={`${num(o.index.commitsIndexed)} / ${num(o.index.commitsTotal)} commits`} />
    </div>
  );
}

export default function Dashboard() {
  const scope = useScope();
  const { data: o, isLoading, error, isPlaceholderData } = useOverview(scope);
  const nav = useNavigate();
  const links = useLinks();

  if (isLoading) return <PageSection><Spinner aria-label="Loading overview" /></PageSection>;
  if (error) return <PageSection><Alert variant="danger" title="Could not load overview">{(error as Error).message}</Alert></PageSection>;
  if (!o || !o.head) {
    return (
      <PageSection>
        <EmptyState titleText="No facts yet" headingLevel="h1" icon={() => <Database aria-hidden />}>
          <EmptyStateBody>The store has no factotum commits yet. Run the collection job, then refresh.</EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }

  const runs = o.recentRuns.toReversed();
  // Each inventory runs on its own schedule: take the latest run of every inventory in view.
  const latestRuns = o.recentRuns.filter(
    (r, i, all) => all.findIndex((x) => x.org === r.org && x.inventory === r.inventory) === i,
  );
  const notes = latestRuns.flatMap((r) => Object.entries(r.notes).map(([host, msgs]) => ({ run: r, host, msgs })));
  const failed = latestRuns.flatMap((r) => Object.entries(r.failedHosts).map(([host, why]) => ({ run: r, host, why })));

  return (
    <>
      <PageSection>
        <Title headingLevel="h1">Estate overview</Title>
        <p className="fx-subtle">
          Latest: <span title={fullDateTime(o.head.ts)}>{shortDateTime(o.head.ts)}</span> · {formatCommitMessage(o.head.message)} ·{' '}
          <span className="fx-mono fx-subtle" title={o.head.sha}>{shortSha(o.head.sha)}</span>
        </p>
      </PageSection>
      <PageSection className={isPlaceholderData ? 'fx-refetching' : undefined}>
        <div className="fx-grid">
          <div className="fx-span-12"><Kpis o={o} /></div>

          <div className="fx-span-8">
            <Card className="fx-card">
              <CardHeader>
                <CardTitle>
                  <Title headingLevel="h2" size="lg">Drift over time</Title>
                </CardTitle>
                <span className="fx-subtle">Static fact changes per host, last {o.heatmap.shas.length} commits — select a cell to open the diff</span>
              </CardHeader>
              <CardBody><DriftHeatmap heatmap={o.heatmap} /></CardBody>
            </Card>
          </div>

          <div className="fx-span-4">
            <Card className="fx-card">
              <CardHeader>
                <CardTitle><Title headingLevel="h2" size="lg">Drift by category</Title></CardTitle>
                <span className="fx-subtle">Static changes, last 30 commits (new hosts excluded)</span>
              </CardHeader>
              <CardBody>
                {o.topCategories.length ? (
                  <BarList
                    ariaLabel="Static changes by category"
                    rows={o.topCategories.map((c) => ({ key: c.category, label: CATEGORY_LABELS[c.category], value: c.count }))}
                  />
                ) : (
                  <p className="fx-subtle">No drift recorded in this window.</p>
                )}
              </CardBody>
            </Card>
          </div>

          <div className="fx-span-6">
            <Card className="fx-card">
              <CardHeader>
                <CardTitle><Title headingLevel="h2" size="lg">Hosts changed per run</Title></CardTitle>
                <span className="fx-subtle">As reported by each run; red triangle = a host failed collection</span>
              </CardHeader>
              <CardBody>
                <ColumnChart
                  valueLabel="Hosts changed"
                  ariaLabel="Hosts changed per run"
                  data={runs.map((r) => ({
                    key: `${r.org}/${r.inventory}/${r.runId}`,
                    label: runSummary(r.runId, r.ts),
                    value: r.changed,
                    flag: r.failed > 0,
                    onClick: () => nav(links.run(r, r.runId), { viewTransition: true }),
                    tip: `${r.changed} hosts changed\n${runSummary(r.runId, r.ts)}\n${r.successful}/${r.attempted} collected${r.failed ? ` · ${r.failed} failed` : ''}`,
                  }))}
                />
              </CardBody>
            </Card>
          </div>

          <div className="fx-span-6">
            <Card className="fx-card">
              <CardHeader>
                <CardTitle><Title headingLevel="h2" size="lg">Most-drifting facts</Title></CardTitle>
                <span className="fx-subtle">Paths ranked by hosts affected, last 30 commits</span>
              </CardHeader>
              <CardBody>
                {o.topPaths.length ? (
                  <List isPlain>
                    {o.topPaths.slice(0, 8).map((p) => (
                      <ListItem key={p.path}>
                        <a
                          href={links.to(`/facts?path=${encodeURIComponent(p.path)}`)}
                          onClick={(e) => {
                            e.preventDefault();
                            nav(links.to(`/facts?path=${encodeURIComponent(p.path)}`), { viewTransition: true });
                          }}
                          className="fx-mono"
                          style={{ overflowWrap: 'anywhere', fontSize: 'var(--pf-t--global--font--size--sm)' }}
                        >
                          {p.path}
                        </a>{' '}
                        <span className="fx-subtle fx-num">· {p.hosts} host{p.hosts > 1 ? 's' : ''}, {p.count}×</span>
                      </ListItem>
                    ))}
                  </List>
                ) : (
                  <p className="fx-subtle">No drift recorded in this window.</p>
                )}
              </CardBody>
            </Card>
          </div>

          {(notes.length > 0 || failed.length > 0) && (
            <div className="fx-span-12">
              <Card>
                <CardHeader>
                  <CardTitle><Title headingLevel="h2" size="lg">Latest run notes</Title></CardTitle>
                </CardHeader>
                <CardBody>
                  {failed.map(({ run, host, why }) => (
                    <Alert
                      key={`${run.org}/${run.inventory}/${host}`}
                      isInline
                      isPlain
                      variant="danger"
                      title={<span className="fx-host-name">{host}: collection failed <ScopeLabel org={run.org} inventory={run.inventory} /></span>}
                    >
                      <code>{typeof why === 'string' ? why : JSON.stringify(why)}</code>
                    </Alert>
                  ))}
                  {notes.map(({ run, host, msgs }) => (
                    <Alert
                      key={`${run.org}/${run.inventory}/${host}`}
                      isInline
                      isPlain
                      variant="warning"
                      customIcon={<TriangleAlert size={16} />}
                      title={<span className="fx-host-name">{host} <ScopeLabel org={run.org} inventory={run.inventory} /></span>}
                    >
                      {msgs.map((m, i) => <div key={i} className="fx-mono" style={{ fontSize: 'var(--pf-t--global--font--size--sm)' }}>{m}</div>)}
                    </Alert>
                  ))}
                </CardBody>
              </Card>
            </div>
          )}

          <div className="fx-span-12">
            <Card>
              <CardHeader>
                <CardTitle><Title headingLevel="h2" size="lg">Current state</Title></CardTitle>
                <span className="fx-subtle">Identity from static facts, vitals from the latest dynamic collection</span>
              </CardHeader>
              <CardBody><HostTable hosts={o.hosts} /></CardBody>
            </Card>
          </div>
        </div>
      </PageSection>
    </>
  );
}
