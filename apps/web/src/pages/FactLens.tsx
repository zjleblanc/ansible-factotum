import type { FactKind } from '@factotum/core';
import { Alert, Card, CardBody, CardHeader, CardTitle, Label, PageSection, SearchInput, Spinner, Title, ToggleGroup, ToggleGroupItem } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { Server } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { stringify } from 'yaml';
import { useCompareAcross, usePathHistory } from '../api/hooks';
import { OpIcon } from '../components/OpIcon';
import { ValueDiff } from '../components/ValueDiff';
import { dateTime, formatValue, fullDateTime, runLabel, shortDateTime, shortSha } from '../lib/format';

const show = (v: unknown) => (v !== null && typeof v === 'object' ? stringify(v, { lineWidth: 0 }) : formatValue(v));

/** One fact path across the estate: current value per host + that path's history per host. */
export default function FactLens() {
  const [sp, setSp] = useSearchParams();
  const path = sp.get('path') ?? '';
  const kind = (sp.get('kind') as FactKind) ?? 'static';
  const [draft, setDraft] = useState(path);
  const [histHost, setHistHost] = useState<string>();
  const cmp = useCompareAcross(path || undefined, kind);
  const hist = usePathHistory(histHost, path || undefined, kind);

  const groups = new Map<string, string[]>();
  for (const v of cmp.data?.values ?? []) {
    const k = v.present ? show(v.value) : '∅ (absent)';
    groups.set(k, [...(groups.get(k) ?? []), v.host]);
  }

  const total = cmp.data?.values.length ?? 0;
  const majority = Math.max(0, ...[...groups.values()].map((g) => g.length));
  const hasMajority = groups.size > 1 && majority > total / 2;

  return (
    <>
      <PageSection>
        <Title headingLevel="h1">Fact lens</Title>
        <p className="fx-subtle">Inspect one fact across every host — spot outliers and see when each host diverged.</p>
        <form
          className="fx-row"
          style={{ marginBlockStart: '1rem' }}
          onSubmit={(e) => {
            e.preventDefault();
            setSp({ path: draft, kind });
          }}
        >
          <SearchInput
            aria-label="Fact path"
            placeholder='e.g. facts.kernel, facts.selinux.status, services["sshd.service"].state'
            value={draft}
            onChange={(_e, v) => setDraft(v)}
            onSearch={() => setSp({ path: draft, kind })}
            onClear={() => setDraft('')}
            style={{ minInlineSize: 'min(40rem, 100%)' }}
          />
          <ToggleGroup aria-label="Fact kind">
            <ToggleGroupItem text="Static" isSelected={kind === 'static'} onChange={() => setSp({ path, kind: 'static' })} />
            <ToggleGroupItem text="Dynamic" isSelected={kind === 'dynamic'} onChange={() => setSp({ path, kind: 'dynamic' })} />
          </ToggleGroup>
        </form>
      </PageSection>
      {path && (
        <PageSection>
          {cmp.isLoading ? (
            <Spinner aria-label="Loading" />
          ) : cmp.error ? (
            <Alert variant="danger" title="Could not compare">{(cmp.error as Error).message}</Alert>
          ) : (
            <div className="fx-split">
              <Card>
                <CardHeader>
                  <CardTitle>
                    <span className="fx-mono">{path}</span> · {groups.size} distinct value{groups.size === 1 ? '' : 's'}
                  </CardTitle>
                </CardHeader>
                <CardBody>
                  <Table aria-label="Values by host" variant="compact">
                    <Thead>
                      <Tr><Th width={60}>Value</Th><Th>Hosts</Th></Tr>
                    </Thead>
                    <Tbody>
                      {[...groups.entries()].sort((a, b) => b[1].length - a[1].length).map(([val, hs]) => (
                        <Tr key={val}>
                          <Td dataLabel="Value"><pre className="fx-pre" style={{ maxBlockSize: '12rem' }}>{val}</pre></Td>
                          <Td dataLabel="Hosts">
                            <span className="fx-row">
                              {hs.map((h) => (
                                <Label key={h} isCompact icon={<Server size={12} />} onClick={() => setHistHost(h)} color={h === histHost ? 'teal' : undefined}>
                                  {h}
                                </Label>
                              ))}
                              {hasMajority && hs.length < majority && <Label isCompact color="orange">differs from majority</Label>}
                            </span>
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                </CardBody>
              </Card>
              <Card>
                <CardHeader><CardTitle>History {histHost ? <>for <span className="fx-mono">{histHost}</span></> : ''}</CardTitle></CardHeader>
                <CardBody>
                  {!histHost ? (
                    <p className="fx-subtle">Select a host label to see when this fact changed on it.</p>
                  ) : hist.isLoading ? (
                    <Spinner size="md" aria-label="Loading history" />
                  ) : hist.data?.entries.length ? (
                    <ol className="fx-diff" style={{ listStyle: 'none', padding: 0 }}>
                      {hist.data.entries.map((e, i) => (
                        <li key={i} className="fx-diff-row" data-op={e.op} style={{ gridTemplateColumns: '1.5rem 9rem minmax(0,1fr)' }}>
                          <OpIcon op={e.op} />
                          <span>
                            <Link to={`/hosts/${encodeURIComponent(histHost)}?tab=changes&kind=${kind}&at=${e.sha}`}>{shortSha(e.sha)}</Link>
                            <div className="fx-subtle" style={{ fontSize: 'var(--pf-t--global--font--size--xs)' }}><span title={fullDateTime(e.ts)}>{shortDateTime(e.ts)}</span> · {runLabel(e.runId)}</div>
                          </span>
                          <span className="fx-diff-vals">
                            {e.path !== path && <span className="fx-subtle">{e.path.slice(path.length)}</span>}
                            <ValueDiff op={e.op} old={e.old} next={e.new} />
                          </span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="fx-subtle">Unchanged since this host was first collected.</p>
                  )}
                </CardBody>
              </Card>
            </div>
          )}
        </PageSection>
      )}
    </>
  );
}
