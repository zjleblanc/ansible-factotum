import { CATEGORY_LABELS, type Category, type Change, type ChangeOp } from '@factotum/core';
import { EmptyState, EmptyStateBody, SearchInput, ToggleGroup, ToggleGroupItem } from '@patternfly/react-core';
import { CircleCheck } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { OP_LABEL, OpBadges, OpIcon } from './OpIcon';
import { ValueDiff } from './ValueDiff';

const PAGE = 400;

/**
 * Grouped, filterable list of normalized changes. Long lists stay cheap via
 * content-visibility on rows and a render cap per group.
 */
export function DiffList({ changes, pathHref }: { changes: Change[]; pathHref?: (c: Change) => string }) {
  const [ops, setOps] = useState<Set<ChangeOp>>(new Set(['add', 'remove', 'modify']));
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q.toLowerCase());
  const [limits, setLimits] = useState<Record<string, number>>({});

  const groups = useMemo(() => {
    const g = new Map<Category, Change[]>();
    for (const c of changes) {
      if (!ops.has(c.op)) continue;
      if (dq && !c.path.toLowerCase().includes(dq) && !JSON.stringify(c.new ?? c.old ?? '').toLowerCase().includes(dq)) continue;
      const arr = g.get(c.category) ?? [];
      arr.push(c);
      g.set(c.category, arr);
    }
    return [...g.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [changes, ops, dq]);

  if (!changes.length) {
    return (
      <EmptyState titleText="No changes" icon={() => <CircleCheck aria-hidden />} headingLevel="h3" variant="sm">
        <EmptyStateBody>These revisions are identical after normalization (list reorders are ignored).</EmptyStateBody>
      </EmptyState>
    );
  }

  return (
    <div>
      <div className="fx-row" style={{ marginBlockEnd: '.75rem' }}>
        <ToggleGroup aria-label="Filter by change type">
          {(['add', 'remove', 'modify'] as const).map((op) => (
            <ToggleGroupItem
              key={op}
              icon={<OpIcon op={op} size={12} />}
              text={`${OP_LABEL[op]} (${changes.filter((c) => c.op === op).length})`}
              isSelected={ops.has(op)}
              onChange={() =>
                setOps((s) => {
                  const n = new Set(s);
                  if (n.has(op)) n.delete(op);
                  else n.add(op);
                  return n;
                })
              }
            />
          ))}
        </ToggleGroup>
        <SearchInput
          aria-label="Filter changes by path or value"
          placeholder="Filter path or value"
          value={q}
          onChange={(_e, v) => setQ(v)}
          onClear={() => setQ('')}
          style={{ minInlineSize: '16rem' }}
        />
      </div>
      {groups.map(([cat, list]) => {
        const counts = { add: 0, remove: 0, modify: 0 };
        for (const c of list) counts[c.op]++;
        const limit = limits[cat] ?? PAGE;
        return (
          <details key={cat} className="fx-diff-group" open={groups.length <= 3 || list.length < 50}>
            <summary>
              {CATEGORY_LABELS[cat]} <span className="fx-subtle fx-num">({list.length})</span> <OpBadges counts={counts} />
            </summary>
            <div className="fx-diff" role="list">
              {list.slice(0, limit).map((c) => (
                <div key={c.path + c.op} className="fx-diff-row" data-op={c.op} role="listitem">
                  <OpIcon op={c.op} />
                  <div className="fx-diff-path">{pathHref ? <Link to={pathHref(c)}>{c.path}</Link> : c.path}</div>
                  <div className="fx-diff-vals">
                    <ValueDiff op={c.op} old={c.old} next={c.new} />
                  </div>
                </div>
              ))}
            </div>
            {list.length > limit && (
              <button
                type="button"
                className="pf-v6-c-button pf-m-link"
                onClick={() => setLimits((l) => ({ ...l, [cat]: limit + PAGE }))}
              >
                Show {Math.min(PAGE, list.length - limit)} more of {list.length - limit} remaining
              </button>
            )}
          </details>
        );
      })}
    </div>
  );
}
