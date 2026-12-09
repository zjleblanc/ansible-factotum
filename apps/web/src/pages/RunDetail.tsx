import type { FactKind, HostRef } from '@factotum/core';
import {
  Alert,
  Breadcrumb,
  BreadcrumbItem,
  Card,
  CardBody,
  CardExpandableContent,
  CardHeader,
  CardTitle,
  Label,
  PageSection,
  Spinner,
  Title,
} from '@patternfly/react-core';
import { Server } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useDiff, useRun } from '../api/hooks';
import { DiffList } from '../components/DiffList';
import { OpBadges } from '../components/OpIcon';
import { useScopeCrumbs } from '../components/ScopeCrumbs';
import { useLinks } from '../lib/scope';
import { fullDateTime, parseRunId, runLabel, shortDateTime, shortSha } from '../lib/format';

function HostDiff({ host, kind, sha }: { host: HostRef; kind: FactKind; sha: string }) {
  const links = useLinks();
  const d = useDiff(host, kind, sha);
  if (d.isLoading) return <Spinner size="md" aria-label="Loading diff" />;
  return d.data ? <DiffList changes={d.data.changes} pathHref={(c) => links.host(host, { tab: 'facts', kind, at: sha, changed: '1', path: c.path })} /> : null;
}

export default function RunDetail() {
  const { org = '', inventory = '', runId = '' } = useParams();
  const scope = { org, inventory };
  const run = useRun(scope, runId);
  const links = useLinks();
  const crumbs = useScopeCrumbs(scope, '/runs');
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (run.isLoading) return <PageSection><Spinner aria-label="Loading run" /></PageSection>;
  if (run.error || !run.data) return <PageSection><Alert variant="danger" title="Run not found">{(run.error as Error | null)?.message}</Alert></PageSection>;
  const r = run.data;
  const statics = r.hosts.filter((h) => h.kind === 'static');
  const dynamics = r.hosts.filter((h) => h.kind === 'dynamic');
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const section = (title: string, list: typeof r.hosts, note: string) => (
    <>
      <Title headingLevel="h2" size="lg" style={{ marginBlock: '1rem .5rem' }}>{title}</Title>
      <p className="fx-subtle" style={{ marginBlockEnd: '.5rem' }}>{note}</p>
      {list.length === 0 && <p className="fx-subtle">No changes.</p>}
      <div style={{ display: 'grid', gap: '.5rem' }}>
        {list.map((h) => {
          const k = `${h.host}:${h.kind}`;
          return (
            <Card key={k} isExpanded={open.has(k)} isCompact>
              <CardHeader onExpand={() => toggle(k)} toggleButtonProps={{ 'aria-label': `Show ${h.kind} changes for ${h.host}`, 'aria-expanded': open.has(k) }}>
                <CardTitle>
                  <span className="fx-row">
                    <Server size={14} aria-hidden />
                    <Link to={links.host({ ...scope, host: h.host })} className="fx-mono">{h.host}</Link>
                    <span className="fx-subtle fx-num">{h.summary.total} changes</span>
                    <OpBadges counts={h.summary.ops} />
                    {r.newHosts.includes(h.host) && <Label isCompact color="purple">new host</Label>}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardExpandableContent>
                <CardBody>{open.has(k) && <HostDiff host={{ ...scope, host: h.host }} kind={h.kind} sha={r.sha} />}</CardBody>
              </CardExpandableContent>
            </Card>
          );
        })}
      </div>
    </>
  );

  return (
    <>
      <PageSection>
        <Breadcrumb>
          <BreadcrumbItem><Link to={links.to('/runs')}>Runs</Link></BreadcrumbItem>
          {crumbs}
          <BreadcrumbItem isActive>{runLabel(r.runId)}</BreadcrumbItem>
        </Breadcrumb>
        <Title headingLevel="h1" style={{ marginBlockStart: '.5rem' }}>{runLabel(r.runId)}</Title>
        <p className="fx-subtle">
          Collected <span title={fullDateTime(parseRunId(r.runId).collectedAt ?? r.ts)}>{shortDateTime((parseRunId(r.runId).collectedAt ?? new Date(r.ts)).toISOString())}</span> · {r.successful}/{r.attempted} hosts
          {' '}· commit <span className="fx-mono" title={r.sha}>{shortSha(r.sha)}</span>
          {r.failed ? ` · ${r.failed} failed` : ''}
        </p>
        {Object.entries(r.failedHosts).map(([h, why]) => (
          <Alert key={h} isInline variant="danger" title={`${h}: collection failed`}>{typeof why === 'string' ? why : JSON.stringify(why)}</Alert>
        ))}
      </PageSection>
      <PageSection>
        {section('Static drift', statics, 'Configuration and inventory facts. Any change here is drift.')}
        {section('Dynamic state', dynamics, 'Runtime facts (load, memory, mounts usage) that change every run.')}
      </PageSection>
    </>
  );
}
