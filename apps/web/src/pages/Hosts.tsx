import type { HostSummary } from '@factotum/core';
import {
  Alert,
  Button,
  Card,
  CardBody,
  EmptyState,
  EmptyStateBody,
  PageSection,
  SearchInput,
  Spinner,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import { SearchX } from 'lucide-react';
import { useDeferredValue, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useHosts } from '../api/hooks';
import { HostTable } from '../components/HostTable';
import { useScope } from '../lib/scope';

/** Fields matched by the host filter (all terms must match, case-insensitive). */
const haystack = (h: HostSummary) =>
  [h.host, h.inventory, h.org, h.os, h.kernel, h.arch, h.virtualization, h.failed ? 'failed' : '', h.latestStaticChanges ? 'drifted' : '']
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

export default function Hosts() {
  const hosts = useHosts(useScope());
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const dq = useDeferredValue(q);
  const setQ = (v: string) =>
    setSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        v ? n.set('q', v) : n.delete('q');
        return n;
      },
      { replace: true },
    );

  const all = hosts.data ?? [];
  const filtered = useMemo(() => {
    const terms = dq.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return all;
    return all.filter((h) => {
      const s = haystack(h);
      return terms.every((t) => s.includes(t));
    });
  }, [all, dq]);

  return (
    <>
      <PageSection>
        <Title headingLevel="h1">Hosts</Title>
        <p className="fx-subtle">Every host with facts in the store at HEAD.</p>
      </PageSection>
      <PageSection>
        {hosts.isLoading ? (
          <Spinner aria-label="Loading hosts" />
        ) : hosts.error ? (
          <Alert variant="danger" title="Could not load hosts">{(hosts.error as Error).message}</Alert>
        ) : (
          <Card>
            <CardBody>
              <Toolbar>
                <ToolbarContent>
                  <ToolbarItem style={{ flex: '1 1 24rem', maxInlineSize: '32rem' }}>
                    <SearchInput
                      placeholder="Filter by host, OS, kernel, virtualization, “drifted”, “failed”"
                      value={q}
                      onChange={(_e, v) => setQ(v)}
                      onClear={() => setQ('')}
                      aria-label="Filter hosts"
                      resultsCount={q ? `${filtered.length} / ${all.length}` : undefined}
                    />
                  </ToolbarItem>
                </ToolbarContent>
              </Toolbar>
              {filtered.length ? (
                <HostTable hosts={filtered} />
              ) : (
                <EmptyState titleText="No matching hosts" headingLevel="h2" icon={() => <SearchX aria-hidden />} variant="sm">
                  <EmptyStateBody>No host matches “{q}”.</EmptyStateBody>
                  <Button variant="link" onClick={() => setQ('')}>Clear filter</Button>
                </EmptyState>
              )}
            </CardBody>
          </Card>
        )}
      </PageSection>
    </>
  );
}
