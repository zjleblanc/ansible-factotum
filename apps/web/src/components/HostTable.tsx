import { hostKey, type HostSummary } from '@factotum/core';
import { Label } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr, type ThProps } from '@patternfly/react-table';
import { ArrowUp, CircleAlert, GitCompareArrows, Server, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { duration, pct, relTime } from '../lib/format';
import { useLinks } from '../lib/scope';
import { ScopeLabel, useHostText } from './HostName';

function Meter({ value, label }: { value?: number; label: string }) {
  if (value === undefined) return <span className="fx-subtle">—</span>;
  const lvl = value >= 90 ? 'danger' : value >= 75 ? 'warn' : undefined;
  return (
    <span className="fx-row" style={{ flexWrap: 'nowrap' }}>
      <span className="fx-meter" data-level={lvl} role="meter" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <i style={{ inlineSize: `${Math.min(100, value)}%` }} />
      </span>
      <span className="fx-num">{pct(value)}</span>
      {lvl && <TriangleAlert size={14} aria-label={lvl === 'danger' ? 'critical' : 'warning'} color={`var(--pf-t--global--color--status--${lvl === 'danger' ? 'danger' : 'warning'}--default)`} />}
    </span>
  );
}

type SortKey = 'host' | 'os' | 'lastDriftAt' | 'driftCount30' | 'memUsedPct' | 'maxMountUsedPct' | 'loadavg1';

export function HostTable({ hosts }: { hosts: HostSummary[] }) {
  const links = useLinks();
  const hostText = useHostText();
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'host', dir: 'asc' });
  const cols: { key: SortKey; label: string }[] = [
    { key: 'host', label: 'Host' },
    { key: 'os', label: 'OS / kernel' },
    { key: 'lastDriftAt', label: 'Last drift' },
    { key: 'driftCount30', label: 'Drift (30 runs)' },
    { key: 'loadavg1', label: 'Load 1m' },
    { key: 'memUsedPct', label: 'Memory' },
    { key: 'maxMountUsedPct', label: 'Fullest mount' },
  ];
  const sorted = hosts.toSorted((a, b) => {
    const av = a[sort.key] ?? '';
    const bv = b[sort.key] ?? '';
    const r = av < bv ? -1 : av > bv ? 1 : 0;
    return sort.dir === 'asc' ? r : -r;
  });
  const sortBy = (i: number): ThProps['sort'] => ({
    sortBy: { index: cols.findIndex((c) => c.key === sort.key), direction: sort.dir },
    onSort: (_e, _i, dir) => setSort({ key: cols[i].key, dir }),
    columnIndex: i,
  });

  return (
    <Table aria-label="Hosts" variant="compact" isStriped>
      <Thead>
        <Tr>
          {cols.map((c, i) => (
            <Th key={c.key} sort={sortBy(i)}>{c.label}</Th>
          ))}
          <Th screenReaderText="Status" />
        </Tr>
      </Thead>
      <Tbody>
        {sorted.map((h) => (
          <Tr key={hostKey(h)}>
            <Td dataLabel="Host">
              <span className="fx-host-name">
                <Link to={links.host(h)} viewTransition className="fx-icon-inline fx-mono">
                  <Server size={14} aria-hidden /> {h.host}
                </Link>
                <ScopeLabel org={h.org} inventory={h.inventory} />
              </span>
              {h.uptimeSeconds !== undefined && (
                <div className="fx-subtle fx-icon-inline" style={{ display: 'flex', fontSize: 'var(--pf-t--global--font--size--xs)' }} title="Uptime">
                  <ArrowUp size={12} aria-label="Up" /> {duration(h.uptimeSeconds)}
                </div>
              )}
            </Td>
            <Td dataLabel="OS / kernel">
              {h.os ?? '—'}
              <div className="fx-subtle fx-mono" style={{ fontSize: 'var(--pf-t--global--font--size--xs)' }}>{h.kernel}</div>
            </Td>
            <Td dataLabel="Last drift">
              {h.lastDriftAt ? (
                <Link to={links.host(h, { tab: 'changes', compare: 'lastchange' })} className="fx-icon-inline">
                  <GitCompareArrows size={14} aria-hidden /> {relTime(h.lastDriftAt)}
                </Link>
              ) : (
                <span className="fx-subtle">none recorded</span>
              )}
            </Td>
            <Td dataLabel="Drift (30 runs)" className="fx-num">{h.driftCount30 ?? 0}</Td>
            <Td dataLabel="Load 1m" className="fx-num">{h.loadavg1?.toFixed(2) ?? '—'}</Td>
            <Td dataLabel="Memory"><Meter value={h.memUsedPct} label={`${hostText(h)} memory used`} /></Td>
            <Td dataLabel="Fullest mount"><Meter value={h.maxMountUsedPct} label={`${hostText(h)} fullest mount used`} /></Td>
            <Td dataLabel="Status">
              <span className="fx-row">
                {h.failed && <Label color="red" icon={<CircleAlert size={12} />} isCompact>Failed</Label>}
                {h.latestStaticChanges > 0 && <Label color="orange" icon={<GitCompareArrows size={12} />} isCompact>Drifted</Label>}
                {h.collectionErrors.length > 0 && (
                  <Label color="yellow" icon={<TriangleAlert size={12} />} isCompact title={h.collectionErrors.join('\n')}>
                    {h.collectionErrors.length} warning{h.collectionErrors.length > 1 ? 's' : ''}
                  </Label>
                )}
              </span>
            </Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}
