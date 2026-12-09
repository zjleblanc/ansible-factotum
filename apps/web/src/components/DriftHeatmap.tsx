import { hostKey, type Overview } from '@factotum/core';
import { Button, Tooltip } from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { dayLabel, fullDateTime, num, runSummary } from '../lib/format';
import { useLinks } from '../lib/scope';
import { HostName, useHostText } from './HostName';

/** Log-ish magnitude buckets → sequential teal ramp step 1..5. */
export function level(n: number): number {
  if (n <= 0) return 0;
  if (n <= 5) return 1;
  if (n <= 20) return 2;
  if (n <= 100) return 3;
  if (n <= 500) return 4;
  return 5;
}

type Cell = Overview['heatmap']['cells'][number];

function describe(c: Cell): string {
  if (c.status === 'new') return 'First collection (new host)';
  if (c.status === 'removed') return 'Host facts removed';
  if (c.changes === -1) return 'Changed — not indexed yet';
  if (c.changes === 0 && c.status) return 'File rewritten, no semantic drift (reorder only)';
  if (c.changes === 0) return 'No drift';
  return `${num(c.changes)} static fact change${c.changes === 1 ? '' : 's'}`;
}

/**
 * Hosts × recent commits. Color = static drift magnitude (sequential teal);
 * dashed = new host; striped = not yet indexed; triangle = collection failed.
 */
export function DriftHeatmap({ heatmap }: { heatmap: Overview['heatmap'] }) {
  const nav = useNavigate();
  const links = useLinks();
  const hostText = useHostText();
  const [tip, setTip] = useState<Cell | null>(null);
  const tipRef = useRef<HTMLButtonElement | null>(null);
  const [asTable, setAsTable] = useState(false);
  const { shas, hosts, cells } = heatmap;
  const byKey = new Map(cells.map((c) => [`${hostKey(c)}@${c.sha}`, c]));
  if (!shas.length) return <p className="fx-subtle">No runs yet.</p>;

  const open = (c: Cell) => nav(links.host(c, { tab: 'changes', at: c.sha }), { viewTransition: true });
  const show = (e: React.SyntheticEvent<HTMLButtonElement>, cell: Cell) => {
    tipRef.current = e.currentTarget;
    setTip(cell);
  };

  return (
    <div>
      <div className="fx-row" style={{ justifyContent: 'space-between', marginBlockEnd: '.5rem' }}>
        <div className="fx-legend" aria-label="Legend">
          <span className="fx-legend-ramp" aria-hidden>
            <i style={{ background: 'var(--fx-seq-1)' }} />
            <i style={{ background: 'var(--fx-seq-2)' }} />
            <i style={{ background: 'var(--fx-seq-3)' }} />
            <i style={{ background: 'var(--fx-seq-4)' }} />
            <i style={{ background: 'var(--fx-seq-5)' }} />
          </span>
          <span>1 → 500+ static changes</span>
          <span><span className="fx-swatch" style={{ background: 'var(--fx-accent-subtle)', outline: '1px dashed var(--fx-accent)' }} /> new host</span>
          <span><span className="fx-swatch" style={{ background: 'repeating-linear-gradient(45deg, var(--fx-seq-2) 0 3px, transparent 3px 6px)' }} /> not indexed</span>
          <span className="fx-icon-inline"><TriangleAlert size={12} aria-hidden /> collection failed</span>
        </div>
        <Button variant="link" isInline onClick={() => setAsTable((t) => !t)}>
          {asTable ? 'View as chart' : 'View as table'}
        </Button>
      </div>

      {asTable ? (
        <Table aria-label="Drift by host and run" variant="compact">
          <Thead>
            <Tr>
              <Th>Host</Th>
              {shas.map((s) => (
                <Th key={s.sha} className="fx-num">{runSummary(s.runId, s.ts)}</Th>
              ))}
            </Tr>
          </Thead>
          <Tbody>
            {hosts.map((h) => (
              <Tr key={hostKey(h)}>
                <Td dataLabel="Host"><HostName host={h} /></Td>
                {shas.map((s) => {
                  const c = byKey.get(`${hostKey(h)}@${s.sha}`)!;
                  return (
                    <Td key={s.sha} className="fx-num" dataLabel={runSummary(s.runId, s.ts)}>
                      {c.status === 'new' ? 'new' : c.changes === -1 ? '?' : c.changes}
                      {c.failed ? ' (failed)' : ''}
                    </Td>
                  );
                })}
              </Tr>
            ))}
          </Tbody>
        </Table>
      ) : (
        <div onPointerLeave={() => setTip(null)}>
          <div
            className="fx-heat"
            role="grid"
            aria-label="Static drift by host (rows) and commit (columns), oldest to newest"
            style={{ gridTemplateColumns: `minmax(6rem, max-content) repeat(${shas.length}, minmax(14px, 40px))` }}
          >
            {hosts.map((h) => (
              <div key={hostKey(h)} role="row" style={{ display: 'contents' }}>
                <div className="fx-heat-host" role="rowheader" title={hostText(h)}><HostName host={h} /></div>
                {shas.map((s) => {
                  const c = byKey.get(`${hostKey(h)}@${s.sha}`)!;
                  const status =
                    c.status === 'new' ? 'new' : c.changes === -1 ? 'unknown' : c.changes === 0 && c.status ? 'zero' : undefined;
                  return (
                    <button
                      key={s.sha}
                      type="button"
                      role="gridcell"
                      className="fx-heat-cell"
                      data-level={status ? undefined : level(c.changes)}
                      data-status={status}
                      aria-label={`${hostText(h)}, ${runSummary(s.runId, s.ts)}: ${describe(c)}${c.failed ? ', collection failed' : ''}`}
                      onPointerEnter={(e) => show(e, c)}
                      onFocus={(e) => show(e, c)}
                      onBlur={() => setTip(null)}
                      onClick={() => open(c)}
                    >
                      {c.failed && <TriangleAlert aria-hidden />}
                    </button>
                  );
                })}
              </div>
            ))}
            <div />
            {shas.map((s, i) => (
              <div key={s.sha} className="fx-heat-axis" aria-hidden title={fullDateTime(s.ts)}>
                {/* Label a column only where the calendar day changes. */}
                {i === 0 || dayLabel(s.ts) !== dayLabel(shas[i - 1].ts) ? dayLabel(s.ts) : ''}
              </div>
            ))}
          </div>
          <Tooltip
            triggerRef={() => tipRef.current as HTMLElement}
            isVisible={!!tip}
            trigger="manual"
            content={
              tip && (
                <div>
                  <strong>{describe(tip)}</strong>
                  <div>{hostText(tip)}</div>
                  <div>{runSummary(tip.runId, shas.find((s) => s.sha === tip.sha)?.ts)}</div>
                  {tip.failed && <div>Collection failed</div>}
                </div>
              )
            }
          />
        </div>
      )}
    </div>
  );
}
