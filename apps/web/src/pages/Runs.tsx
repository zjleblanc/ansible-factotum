import { Alert, Button, Card, CardBody, Label, PageSection, Spinner, Title } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { CircleAlert, GitCommitHorizontal, History } from 'lucide-react';
import { Link } from 'react-router';
import { useRuns } from '../api/hooks';
import { ScopeLabel } from '../components/HostName';
import { useLinks, useScope, useShowScope } from '../lib/scope';
import { fullDateTime, relTime, shortDateTime, shortSha } from '../lib/format';
import { RunRef } from '../components/RunRef';

/**
 * Run history straight from the store's commit log. Pages are cursor-based so deep
 * history loads only as the administrator scrolls back.
 */
export default function Runs() {
  const scope = useScope();
  const runs = useRuns(scope);
  const links = useLinks();
  const showScope = useShowScope();
  const rows = runs.data?.pages.flatMap((p) => p.runs) ?? [];
  return (
    <>
      <PageSection>
        <Title headingLevel="h1">Runs &amp; History</Title>
        <p className="fx-subtle">One commit per collection run. Select a run to see per-host changes.</p>
      </PageSection>
      <PageSection>
        {runs.isLoading ? (
          <Spinner aria-label="Loading runs" />
        ) : runs.error ? (
          <Alert variant="danger" title="Could not load runs">{(runs.error as Error).message}</Alert>
        ) : (
          <Card>
            <CardBody>
              <Table aria-label="Runs" variant="compact">
                <Thead>
                  <Tr>
                    <Th>Run</Th>
                    {showScope && <Th>Inventory</Th>}
                    <Th>When</Th>
                    <Th>Commit</Th>
                    <Th>Collected</Th>
                    <Th>Changed hosts</Th>
                    <Th>Status</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {rows.map((r) => (
                    <Tr key={`${r.org}/${r.inventory}/${r.runId}`}>
                      <Td dataLabel="Run">
                        <RunRef runId={r.runId} ts={r.ts} scope={r} showDate={false} />
                      </Td>
                      {showScope && (
                        <Td dataLabel="Inventory">
                          <ScopeLabel org={r.org} inventory={r.inventory} force />
                        </Td>
                      )}
                      <Td dataLabel="When">
                        <span title={fullDateTime(r.ts)}>{shortDateTime(r.ts)}</span>
                        <div className="fx-subtle" style={{ fontSize: 'var(--pf-t--global--font--size--xs)' }}>{relTime(r.ts)}</div>
                      </Td>
                      <Td dataLabel="Commit"><span className="fx-icon-inline fx-mono fx-subtle" title={r.sha}><GitCommitHorizontal size={14} aria-hidden />{shortSha(r.sha)}</span></Td>
                      <Td dataLabel="Collected" className="fx-num">{r.successful}/{r.attempted}</Td>
                      <Td dataLabel="Changed hosts">
                        <span className="fx-row">
                          {r.changedHosts.length ? (
                            r.changedHosts.map((h) => (
                              <Label key={h} isCompact render={({ className, content, componentRef }) => (
                                <Link to={links.host({ org: r.org, inventory: r.inventory, host: h })} className={className} ref={componentRef}>{content}</Link>
                              )}>
                                {h}
                              </Label>
                            ))
                          ) : (
                            <span className="fx-subtle">none</span>
                          )}
                        </span>
                      </Td>
                      <Td dataLabel="Status">
                        {r.failed > 0 ? (
                          <Label color="red" isCompact icon={<CircleAlert size={12} />}>{r.failed} failed</Label>
                        ) : (
                          <Label color="green" isCompact>OK</Label>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
              {runs.hasNextPage && (
                <Button variant="secondary" icon={<History size={14} aria-hidden />} style={{ marginBlockStart: '1rem' }} onClick={() => void runs.fetchNextPage()} isLoading={runs.isFetchingNextPage}>
                  Load older runs
                </Button>
              )}
            </CardBody>
          </Card>
        )}
      </PageSection>
    </>
  );
}
