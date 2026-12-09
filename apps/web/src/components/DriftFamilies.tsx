import { CATEGORY_LABELS, type DriftFamily, type Overview } from '@factotum/core';
import { Button, Label, Tooltip } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { CircleDot, Layers, Repeat2, Shuffle } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { formatValue, num, relTime, runSummary } from '../lib/format';
import { useLinks } from '../lib/scope';

type Pattern = { key: 'recurring' | 'fleet' | 'oneoff' | 'intermittent'; label: string; hint: string; icon: typeof Repeat2 };

/**
 * What the shape of a family's drift suggests. Recurring static drift is usually
 * state stored as a static fact; a fleet-wide one-off is usually a rollout.
 */
function pattern(f: DriftFamily, windowSize: number, hostsInScope: number): Pattern {
  if (f.commits >= 3 && f.commits / windowSize >= 0.5)
    return { key: 'recurring', label: 'Changes most runs', hint: 'Changes on most runs: likely state stored as a static fact, not drift', icon: Repeat2 };
  if (f.hosts >= Math.max(2, Math.ceil(hostsInScope / 2)) && f.commits <= 2)
    return { key: 'fleet', label: 'Fleet-wide', hint: 'Many hosts changed together: looks like a rollout', icon: Layers };
  if (f.commits === 1) return { key: 'oneoff', label: 'One-off', hint: 'Changed once in the window', icon: CircleDot };
  return { key: 'intermittent', label: 'Intermittent', hint: 'Changes now and then', icon: Shuffle };
}

const leaf = (json?: string) => {
  if (json === undefined) return '';
  try {
    const v: unknown = JSON.parse(json);
    return typeof v === 'number' ? num(v) : formatValue(v);
  } catch {
    return json;
  }
};

function Latest({ f }: { f: DriftFamily }) {
  const links = useLinks();
  const l = f.latest;
  const value =
    l.op === 'modify' ? (
      <><span className="fx-drift-old">{leaf(l.old)}</span> → <span>{leaf(l.new)}</span></>
    ) : l.op === 'add' ? (
      <>added <span>{leaf(l.new)}</span></>
    ) : (
      <>removed <span className="fx-drift-old">{leaf(l.old)}</span></>
    );
  return (
    <div className="fx-drift-latest">
      <span className="fx-subtle">Latest</span>{' '}
      <Link to={links.host(l, { tab: 'changes', at: l.sha })} className="fx-mono">{l.host}</Link>{' '}
      <span className="fx-subtle">{relTime(l.ts)}:</span>{' '}
      <span className="fx-mono" title={`${l.path}\n${leaf(l.old)} → ${leaf(l.new)}`}>{value}</span>
    </div>
  );
}

/**
 * Static drift grouped into fact families. Each row answers: how wide (hosts), how
 * persistent (activity strip, one cell per run), and what actually changed (latest).
 */
export function DriftFamilies({ drift, hostsInScope }: { drift: Overview['drift']; hostsInScope: number }) {
  const links = useLinks();
  const [asTable, setAsTable] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const tipRef = useRef<HTMLElement | null>(null);
  const { window, families } = drift;
  if (!families.length) return <p className="fx-subtle">No drift recorded in this window.</p>;
  const lens = (f: DriftFamily) => links.to(`/facts?path=${encodeURIComponent(f.latest.path)}`);
  const entries = (f: DriftFamily) => (f.family === 'facts.<interface>' ? `${f.members} interface${f.members === 1 ? '' : 's'}` : `${f.members} entr${f.members === 1 ? 'y' : 'ies'}`);
  const show = (el: HTMLElement, text: string) => {
    tipRef.current = el;
    setTip(text);
  };

  return (
    <div>
      <div className="fx-row" style={{ justifyContent: 'flex-end' }}>
        <Button variant="link" isInline onClick={() => setAsTable((t) => !t)}>{asTable ? 'View as list' : 'View as table'}</Button>
      </div>
      {asTable ? (
        <Table variant="compact" aria-label="Drift by fact family">
          <Thead>
            <Tr><Th>Fact family</Th><Th>Category</Th><Th>Hosts</Th><Th>Entries</Th><Th>Changes</Th><Th>Runs with drift</Th><Th>Pattern</Th><Th>Latest</Th></Tr>
          </Thead>
          <Tbody>
            {families.map((f) => (
              <Tr key={f.family}>
                <Td dataLabel="Fact family" className="fx-mono">{f.family}</Td>
                <Td dataLabel="Category">{CATEGORY_LABELS[f.category]}</Td>
                <Td dataLabel="Hosts" className="fx-num">{f.hosts} / {hostsInScope}</Td>
                <Td dataLabel="Entries" className="fx-num">{f.members || '—'}</Td>
                <Td dataLabel="Changes" className="fx-num">{num(f.changes)}</Td>
                <Td dataLabel="Runs with drift" className="fx-num">{f.commits} / {window.length}</Td>
                <Td dataLabel="Pattern">{pattern(f, window.length, hostsInScope).label}</Td>
                <Td dataLabel="Latest">{f.latest.host}, {relTime(f.latest.ts)}</Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      ) : (
        <ol className="fx-drift-list">
          {families.map((f) => {
            const p = pattern(f, window.length, hostsInScope);
            return (
              <li key={f.family} className="fx-drift-row">
                <div className="fx-row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                  <Link to={lens(f)} className="fx-mono fx-drift-name" title={`Open ${f.latest.path} in Fact Lens`}>{f.family}</Link>
                  <span className="fx-row" style={{ flexWrap: 'nowrap', flex: 'none' }}>
                    <Label isCompact variant="outline">{CATEGORY_LABELS[f.category]}</Label>
                    <Tooltip content={p.hint}>
                      <Label isCompact icon={<p.icon size={12} aria-hidden />} tabIndex={0}>{p.label}</Label>
                    </Tooltip>
                  </span>
                </div>
                <div className="fx-drift-stats">
                  <div
                    className="fx-drift-strip"
                    role="img"
                    aria-label={`Changed in ${f.commits} of the last ${window.length} runs; bar height is the share of hosts that changed`}
                    style={{ gridTemplateColumns: `repeat(${window.length}, minmax(0, 1fr))` }}
                  >
                    {f.activity.map((n, i) => (
                      <i
                        key={window[i].sha}
                        data-on={n > 0 || undefined}
                        style={{ blockSize: n > 0 ? `${30 + (70 * n) / Math.max(1, hostsInScope)}%` : undefined }}
                        onMouseEnter={(e) => show(e.currentTarget, `${runSummary(window[i].runId, window[i].ts)}\n${n ? `${n} host${n === 1 ? '' : 's'} changed` : 'No change'}`)}
                        onMouseLeave={() => setTip(null)}
                      />
                    ))}
                  </div>
                  <span className="fx-subtle fx-num">
                    <strong className="fx-drift-num">{f.hosts}</strong> of {hostsInScope} host{hostsInScope === 1 ? '' : 's'}
                    {f.members > 0 && <> · {entries(f)}</>} · {num(f.changes)} change{f.changes === 1 ? '' : 's'} · {f.commits} of {window.length} runs
                  </span>
                </div>
                <Latest f={f} />
              </li>
            );
          })}
        </ol>
      )}
      {tip && tipRef.current && (
        <Tooltip isVisible triggerRef={tipRef as React.RefObject<HTMLElement>} content={<div style={{ whiteSpace: 'pre-line' }}>{tip}</div>} />
      )}
    </div>
  );
}
