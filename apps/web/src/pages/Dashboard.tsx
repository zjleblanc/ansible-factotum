import { CATEGORY_LABELS, type Overview } from '@factotum/core';
import {
  Alert,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  EmptyState,
  EmptyStateBody,
  PageSection,
  Spinner,
  Title,
} from '@patternfly/react-core';
import { Clock, Database, GitCompareArrows, Server, ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useLinks, useScope } from '../lib/scope';
import { useOverview } from '../api/hooks';
import { BarList, ColumnChart } from '../components/charts';
import { DriftHeatmap } from '../components/DriftHeatmap';
import { DriftFamilies } from '../components/DriftFamilies';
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

  if (isLoading) return <PageSection><Spinner aria-label="Loading dashboard" /></PageSection>;
  if (error) return <PageSection><Alert variant="danger" title="Could not load dashboard">{(error as Error).message}</Alert></PageSection>;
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
  return (
    <>
      <PageSection>
        <Title headingLevel="h1">Dashboard</Title>
      </PageSection>
      <PageSection className={isPlaceholderData ? 'fx-refetching' : undefined}>
        <div className="fx-grid">
          <div className="fx-span-12"><Kpis o={o} /></div>

          <div className="fx-span-8">
            <Card className="fx-card">
              <CardHeader>
                <CardTitle>
                  <Title headingLevel="h2" size="lg">Drift Over Time</Title>
                </CardTitle>
                <span className="fx-subtle">Static fact changes per host, last {o.heatmap.shas.length} commits — select a cell to open the diff</span>
              </CardHeader>
              <CardBody><DriftHeatmap heatmap={o.heatmap} /></CardBody>
            </Card>
          </div>

          <div className="fx-span-4">
            <Card className="fx-card">
              <CardHeader>
                <CardTitle><Title headingLevel="h2" size="lg">Drift by Category</Title></CardTitle>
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
                <CardTitle><Title headingLevel="h2" size="lg">Hosts Changed per Run</Title></CardTitle>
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
                <CardTitle><Title headingLevel="h2" size="lg">Most-Drifting Facts</Title></CardTitle>
                <span className="fx-subtle">Fact families ranked by hosts affected, then how often they change. Last {o.drift.window.length} runs</span>
              </CardHeader>
              <CardBody><DriftFamilies drift={o.drift} hostsInScope={o.hosts.length} /></CardBody>
            </Card>
          </div>

          <div className="fx-span-12">
            <Card>
              <CardHeader>
                <CardTitle><Title headingLevel="h2" size="lg">Current State</Title></CardTitle>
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
