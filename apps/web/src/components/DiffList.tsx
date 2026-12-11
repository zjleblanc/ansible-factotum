import { CATEGORY_LABELS, type Category, type Change, type ChangeOp } from '@factotum/core';
import { EmptyState, EmptyStateBody, SearchInput } from '@patternfly/react-core';
import { CircleCheck } from 'lucide-react';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { OpBadges, OpIcon } from './OpIcon';
import { ValueDiff } from './ValueDiff';

const PAGE = 400;

/**
 * Grouped, filterable list of normalized changes. Long lists stay cheap via
 * content-visibility on rows and a render cap per group.
 */
export function DiffList({
  changes,
  pathHref,
  leading,
}: {
  changes: Change[];
  pathHref?: (c: Change) => string;
  /** Controls at the start of the filter row (e.g. the static / dynamic toggle). */
  leading?: ReactNode;
}) {
  const [ops, setOps] = useState<Set<ChangeOp>>(new Set(['add', 'remove', 'modify']));
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q.toLowerCase());
  const [limits, setLimits] = useState<Record<string, number>>({});

  const totals = useMemo(() => {
    const t = { add: 0, remove: 0, modify: 0 };
    for (const c of changes) t[c.op]++;
    return t;
  }, [changes]);
  const toggleOp = (op: ChangeOp) =>
    setOps((s) => {
      const n = new Set(s);
      if (n.has(op)) n.delete(op);
      else n.add(op);
      return n;
    });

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

  return (
    <div>
      <div className="fx-row" style={{ marginBlockEnd: '.75rem', gap: 'var(--pf-t--global--spacer--lg)' }}>
        {leading}
        <OpBadges counts={totals} active={ops} onToggle={toggleOp} />
        <SearchInput
          aria-label="Filter changes by path or value"
          placeholder="path or value"
          value={q}
          onChange={(_e, v) => setQ(v)}
          onClear={() => setQ('')}
          // Same row as the kind toggle and change-type badges: grow into the remaining space, wrap only when narrow.
          style={{ flex: '1 1 16rem', inlineSize: 'auto', minInlineSize: '12rem', maxInlineSize: '32rem' }}
        />
      </div>
      {changes.length > 0 && groups.length === 0 && (
        <p className="fx-subtle">No changes match. Click a muted badge to show that change type again{q ? ', or clear the filter' : ''}.</p>
      )}
      {!changes.length && (
        <EmptyState titleText="No changes" icon={() => <CircleCheck aria-hidden />} headingLevel="h3" variant="sm">
          <EmptyStateBody>These revisions are identical after normalization (list reorders are ignored).</EmptyStateBody>
        </EmptyState>
      )}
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
