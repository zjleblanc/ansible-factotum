import type { ChangeOp, HostRef, PackageRow, PackageVersion, RowStatus, ServiceRow, SoftwareType } from '@factotum/core';
import {
  Alert,
  EmptyState,
  EmptyStateBody,
  Label,
  Pagination,
  SearchInput,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { Minus, PackageX, Plus, SearchX } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useSoftware } from '../api/hooks';
import { fullDateTime, num, shortDateTime } from '../lib/format';
import { OP_LABEL, OpBadges } from './OpIcon';
import { RevChip } from './RevChip';

const OP: Partial<Record<RowStatus, ChangeOp>> = { added: 'add', removed: 'remove', changed: 'modify' };
const NOUN: Record<SoftwareType, [string, string]> = { packages: ['package', 'packages'], services: ['service', 'services'] };

function Versions({ vs }: { vs: PackageVersion[] }) {
  if (!vs.length) return <span className="fx-subtle">—</span>;
  return (
    <div className="fx-sw-versions">
      {vs.map((v) => (
        <span key={`${v.version}@${v.arch}`}>
          {v.version}
          {v.arch && <span className="fx-subtle"> · {v.arch}</span>}
        </span>
      ))}
    </div>
  );
}

/**
 * Right-aligned change marks in the name cell: + (added / has a current value), − (removed / had a
 * previous value); a modified row shows both. Colors match the value text (green current, red previous).
 */
function ChangeMarks({ op }: { op: ChangeOp }) {
  return (
    <span className="fx-sw-marks" title={OP_LABEL[op]}>
      {op !== 'remove' && <Plus size={12} aria-hidden data-op="add" />}
      {op !== 'add' && <Minus size={12} aria-hidden data-op="remove" />}
      <span className="fx-visually-hidden">{OP_LABEL[op]}</span>
    </span>
  );
}

/** Header help for the two per-service values (systemd terms, as reported by service_facts). */
const STATE_HELP = 'Whether the service was running when facts were collected (running, stopped, inactive, failed…).';
const BOOT_HELP =
  'Whether the service starts at boot (the unit file state): enabled = starts at boot, disabled = does not, ' +
  'static = only when another unit needs it, masked = cannot be started, generated/alias/indirect = set up by other units.';

/** One service value cell ("—" when the service is absent at that revision). */
function SvcValue({ v, present }: { v?: string; present: boolean }) {
  if (!present) return <span className="fx-subtle">—</span>;
  return <span>{v ?? 'unknown'}</span>;
}

function RevHead({ label, ts, sha }: { label: string; ts: string | null; sha: string | null }) {
  return (
    <span className="fx-sw-head" title={`${fullDateTime(ts)}\nCommit ${sha}`}>
      <span>{label}</span>
      <span className="fx-sw-when">{shortDateTime(ts)}</span>
    </span>
  );
}

/**
 * Searchable package or service table for one host at `at`, compared with `compare`
 * (the host page's revision pickers). Static facts: any difference here is drift.
 */
export function SoftwareTable({ host, type, at, compare }: { host: HostRef; type: SoftwareType; at: string; compare: string }) {
  const q = useSoftware(host, type, at === 'HEAD' ? undefined : at, compare === 'prev' ? undefined : compare);
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search.trim().toLowerCase());
  const [changedOnly, setChangedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(50);
  const [one, many] = NOUN[type];

  if (q.isLoading) return <Spinner aria-label={`Loading ${many}`} />;
  if (q.error) return <Alert isInline variant="danger" title={`Could not load ${many}`}>{(q.error as Error).message}</Alert>;
  if (!q.data) return null;
  const d = q.data;
  const rows: (PackageRow | ServiceRow)[] = (type === 'packages' ? d.packages : d.services) ?? [];
  const comparing = d.compare !== null;
  const changed = d.counts.added + d.counts.removed + d.counts.changed;
  const showChanged = comparing && changedOnly;
  const filtered = rows.filter((r) => (!showChanged || r.status !== 'unchanged') && (!term || r.name.toLowerCase().includes(term)));
  const lastPage = Math.max(1, Math.ceil(filtered.length / perPage));
  const current = Math.min(page, lastPage);
  const visible = filtered.slice((current - 1) * perPage, current * perPage);

  if (!d.collected && rows.length === 0) {
    return (
      <EmptyState titleText={`No ${many} collected`} headingLevel="h3" icon={() => <PackageX aria-hidden />} variant="sm">
        <EmptyStateBody>
          This host's static facts have no {many} at this revision. The collector skips them on Windows hosts, when
          <code> factotum_collect_{type}</code> is false, or when the module failed (see the run notes).
        </EmptyStateBody>
      </EmptyState>
    );
  }

  return (
    <div style={{ marginBlockStart: '1rem' }} className={q.isPlaceholderData ? 'fx-refetching' : undefined}>
      <p className="fx-row" style={{ marginBlockEnd: '.5rem' }}>
        {comparing && <><RevChip role="base" sha={d.compare} /> →</>} <RevChip role="at" sha={d.at} />
        <span className="fx-subtle fx-num">
          · {num(rows.length - d.counts.removed)} {rows.length - d.counts.removed === 1 ? one : many}
          {comparing && <> · {changed ? `${num(changed)} changed` : 'no changes'}</>}
        </span>
        {comparing && <OpBadges counts={{ add: d.counts.added, remove: d.counts.removed, modify: d.counts.changed }} />}
      </p>
      <Toolbar inset={{ default: 'insetNone' }}>
        <ToolbarContent>
          <ToolbarItem>
            <SearchInput
              aria-label={`Filter ${many} by name`}
              placeholder={`Filter ${many} by name`}
              value={search}
              onChange={(_e, v) => {
                setSearch(v);
                setPage(1);
              }}
              onClear={() => {
                setSearch('');
                setPage(1);
              }}
            />
          </ToolbarItem>
          <ToolbarItem>
            <ToggleGroup aria-label={`Which ${many} to show`}>
              <ToggleGroupItem text={`All (${num(rows.length)})`} isSelected={!showChanged} onChange={() => { setChangedOnly(false); setPage(1); }} />
              <ToggleGroupItem
                text={`Changed (${num(changed)})`}
                isSelected={showChanged}
                isDisabled={!comparing}
                onChange={() => { setChangedOnly(true); setPage(1); }}
              />
            </ToggleGroup>
          </ToolbarItem>
          <ToolbarItem variant="pagination" align={{ default: 'alignEnd' }}>
            <Pagination
              isCompact
              itemCount={filtered.length}
              perPage={perPage}
              page={current}
              onSetPage={(_e, p) => setPage(p)}
              onPerPageSelect={(_e, pp) => {
                setPerPage(pp);
                setPage(1);
              }}
              perPageOptions={[25, 50, 100, 250].map((n) => ({ title: String(n), value: n }))}
            />
          </ToolbarItem>
        </ToolbarContent>
      </Toolbar>

      {filtered.length === 0 ? (
        <EmptyState titleText={`No matching ${many}`} headingLevel="h3" icon={() => <SearchX aria-hidden />} variant="sm">
          <EmptyStateBody>{showChanged ? `No ${many} changed between these revisions.` : `Nothing matches "${search}".`}</EmptyStateBody>
        </EmptyState>
      ) : (
        <Table variant="compact" aria-label={`${many} for ${host.host}`} className="fx-sw-table">
          <Thead>
            {type === 'packages' ? (
              <Tr>
                <Th width={30}>Name</Th>
                <Th className="fx-sw-cur fx-sw-start fx-sw-end fx-sw-top">
                  <RevHead label="Current version" ts={d.atTs} sha={d.at} />
                </Th>
                {comparing && (
                  <Th className="fx-sw-prev fx-sw-start fx-sw-end fx-sw-top">
                    <RevHead label="Previous version" ts={d.compareTs} sha={d.compare} />
                  </Th>
                )}
                <Th>Source</Th>
              </Tr>
            ) : (
              <>
                <Tr>
                  <Th width={30} rowSpan={2}>Name</Th>
                  <Th colSpan={2} className="fx-sw-cur fx-sw-start fx-sw-end fx-sw-top">
                    <RevHead label="Current" ts={d.atTs} sha={d.at} />
                  </Th>
                  {comparing && (
                    <Th colSpan={2} className="fx-sw-prev fx-sw-start fx-sw-end fx-sw-top">
                      <RevHead label="Previous" ts={d.compareTs} sha={d.compare} />
                    </Th>
                  )}
                  <Th rowSpan={2}>Source</Th>
                </Tr>
                <Tr>
                  <Th className="fx-sw-cur fx-sw-start fx-sw-sub" info={{ tooltip: STATE_HELP }}>State</Th>
                  <Th className="fx-sw-cur fx-sw-end fx-sw-sub" info={{ tooltip: BOOT_HELP }}>Start at boot</Th>
                  {comparing && (
                    <>
                      <Th className="fx-sw-prev fx-sw-start fx-sw-sub" info={{ tooltip: STATE_HELP }}>State</Th>
                      <Th className="fx-sw-prev fx-sw-end fx-sw-sub" info={{ tooltip: BOOT_HELP }}>Start at boot</Th>
                    </>
                  )}
                </Tr>
              </>
            )}
          </Thead>
          <Tbody>
            {visible.map((r) => {
              const op = OP[r.status];
              const name = (
                <Td dataLabel="Name" className="fx-mono">
                  <span className="fx-sw-name">
                    <span>{r.name}</span>
                    {op && <ChangeMarks op={op} />}
                  </span>
                </Td>
              );
              const source = <Td dataLabel="Source">{r.source ? <Label isCompact variant="outline">{r.source}</Label> : '—'}</Td>;
              if (type === 'packages') {
                const p = r as PackageRow;
                return (
                  <Tr key={r.name} data-op={op}>
                    {name}
                    <Td dataLabel="Current version" className="fx-mono fx-sw-cur fx-sw-start fx-sw-end"><Versions vs={p.current} /></Td>
                    {comparing && (
                      <Td dataLabel="Previous version" className="fx-mono fx-sw-prev fx-sw-start fx-sw-end"><Versions vs={p.previous} /></Td>
                    )}
                    {source}
                  </Tr>
                );
              }
              const sv = r as ServiceRow;
              // Color only the value that actually changed (state vs. start-at-boot); added/removed rows change both.
              const stateChanged = op !== undefined && (op !== 'modify' || sv.current?.state !== sv.previous?.state);
              const bootChanged = op !== undefined && (op !== 'modify' || sv.current?.status !== sv.previous?.status);
              return (
                <Tr key={r.name} data-op={op}>
                  {name}
                  <Td dataLabel="Current state" className="fx-sw-cur fx-sw-start" data-changed={stateChanged || undefined}>
                    <SvcValue v={sv.current?.state} present={!!sv.current} />
                  </Td>
                  <Td dataLabel="Current start at boot" className="fx-sw-cur fx-sw-end" data-changed={bootChanged || undefined}>
                    <SvcValue v={sv.current?.status} present={!!sv.current} />
                  </Td>
                  {comparing && (
                    <>
                      <Td dataLabel="Previous state" className="fx-sw-prev fx-sw-start" data-changed={stateChanged || undefined}>
                        <SvcValue v={sv.previous?.state} present={!!sv.previous} />
                      </Td>
                      <Td dataLabel="Previous start at boot" className="fx-sw-prev fx-sw-end" data-changed={bootChanged || undefined}>
                        <SvcValue v={sv.previous?.status} present={!!sv.previous} />
                      </Td>
                    </>
                  )}
                  {source}
                </Tr>
              );
            })}
          </Tbody>
        </Table>
      )}
    </div>
  );
}
