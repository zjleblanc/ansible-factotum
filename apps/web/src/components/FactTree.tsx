import { hostKey, type HostRef } from '@factotum/core';
import { parsePath, pathToString, type FactKind, type FactNodeView } from '@factotum/core';
import { Spinner, TreeView, type TreeViewDataItem } from '@patternfly/react-core';
import { useQueryClient } from '@tanstack/react-query';
import { Braces, List } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { loadTreeChildren, useTree, type Rev, type TreeArgs } from '../api/hooks';
import { formatValue } from '../lib/format';
import { OpBadges } from './OpIcon';

const LIMIT = 300;

function NodeName({ v, selected }: { v: FactNodeView; selected?: boolean }) {
  return (
    <span className="fx-tree-name" data-op={v.op} data-kind={v.kind} data-path={v.path} data-selected={selected || undefined}>
      <span className="fx-label">{v.label}</span>
      {v.kind === 'leaf' ? (
        <span className="fx-leaf-value">{formatValue(v.value ?? v.before)}</span>
      ) : (
        <span className="fx-subtle fx-num fx-tree-count" style={{ fontSize: 'var(--pf-t--global--font--size--xs)' }}>
          {v.childCount}
        </span>
      )}
    </span>
  );
}

export interface FactTreeProps {
  host: HostRef;
  kind: FactKind;
  at?: Rev;
  compare?: Rev;
  changedOnly?: boolean;
  selectedPath?: string;
  onSelect: (node: FactNodeView) => void;
  /** False while hidden (e.g. search results shown); scrolling waits until visible. */
  active?: boolean;
}

/**
 * Scroll `el` into view within its own scroll container only — never the page —
 * and only if it isn't already comfortably visible.
 */
function revealInContainer(el: Element, smooth: boolean) {
  const box = el.closest('.fx-tree-scroll');
  if (!box) return;
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  // The container may extend past the window; aim for the part actually on screen.
  const top = Math.max(b.top, 0);
  const bottom = Math.min(b.bottom, window.innerHeight);
  const margin = 24;
  if (r.top >= top + margin && r.bottom <= bottom - margin) return;
  const target = box.scrollTop + (r.top - top) - (Math.max(bottom - top, r.height) - r.height) / 2;
  box.scrollTo({ top: Math.max(0, target), behavior: smooth ? 'smooth' : 'instant' });
}

/**
 * Lazily loaded, merged before/after fact tree. Each branch fetches its children
 * on first expand; counts of added/removed/modified leaves roll up to every ancestor.
 */
/** PatternFly tree badge wrapper without its own pill (see .fx-badge-bare). */
const BARE_BADGE = { isRead: true, className: 'fx-badge-bare' };

export function FactTree({ host, kind, at, compare, changedOnly, selectedPath, onSelect, active = true }: FactTreeProps) {
  const qc = useQueryClient();
  const base: Omit<TreeArgs, 'path'> = { host, kind, at, compare, changedOnly };
  const root = useTree({ ...base, path: '' });
  const [loaded, setLoaded] = useState<Map<string, FactNodeView[]>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [limits, setLimits] = useState<Map<string, number>>(new Map());
  const argsKey = `${hostKey(host)}|${kind}|${at}|${compare}|${changedOnly}`;

  // Reset lazily-loaded levels when the comparison changes.
  useEffect(() => {
    setLoaded(new Map());
    setLimits(new Map());
  }, [argsKey]);

  const load = async (path: string) => {
    if (loaded.has(path)) return;
    const res = await loadTreeChildren(qc, { ...base, path });
    setLoaded((m) => new Map(m).set(path, res.children));
  };

  // Deep link: expand ancestors of the selected path.
  useEffect(() => {
    if (!selectedPath || !root.data || !active) return;
    let cancelled = false;
    (async () => {
      const tokens = parsePath(selectedPath);
      const ancestors = tokens.slice(0, -1).map((_, i) => pathToString(tokens.slice(0, i + 1)));
      for (const [i, p] of ancestors.entries()) {
        if (cancelled) return;
        try {
          const res = await loadTreeChildren(qc, { ...base, path: p });
          setLoaded((m) => (m.has(p) ? m : new Map(m).set(p, res.children)));
          // Make sure the next step toward the target is within the rendered slice.
          const next = ancestors[i + 1] ?? selectedPath;
          const idx = res.children.findIndex((k) => k.path === next);
          if (idx >= LIMIT) setLimits((m) => ((m.get(p) ?? LIMIT) > idx ? m : new Map(m).set(p, idx + 50)));
        } catch {
          return;
        }
      }
      if (cancelled) return;
      setExpanded((s) => new Set([...s, ...ancestors]));
      // Bring the deep-linked node into view once rendered.
      // Lazy levels render over a few frames; retry briefly until the node exists.
      let tries = 0;
      const tryScroll = () => {
        const el = document.querySelector(`[data-path="${CSS.escape(selectedPath)}"]`);
        if (el) {
          // Jump instantly (rows use content-visibility:auto, so estimated heights may
          // shift once real rows render), then one late correction if it drifted out.
          revealInContainer(el, false);
          setTimeout(() => !cancelled && revealInContainer(el, true), 250);
        } else if (!cancelled && tries++ < 30) setTimeout(tryScroll, 50);
      };
      requestAnimationFrame(tryScroll);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPath, root.data, argsKey, active]);

  const views = useMemo(() => new Map<string, FactNodeView>(), [argsKey]);

  const data = useMemo(() => {
    const build = (v: FactNodeView): TreeViewDataItem => {
      views.set(v.path, v);
      const item: TreeViewDataItem = {
        id: v.path,
        name: <NodeName v={v} selected={v.path === selectedPath} />,
        icon: v.kind === 'branch' ? v.container === 'list' ? <List size={14} aria-hidden /> : <Braces size={14} aria-hidden /> : undefined,
        hasBadge: v.op !== undefined && v.kind === 'branch',
        customBadgeContent: v.kind === 'branch' ? <OpBadges counts={v.counts} /> : undefined,
        // The op badges carry their own pills; drop PatternFly's badge pill around the group.
        badgeProps: BARE_BADGE,
        defaultExpanded: expanded.has(v.path),
      };
      if (v.kind === 'branch') {
        const kids = loaded.get(v.path);
        if (!kids) item.children = [{ id: `${v.path}#loading`, name: <Spinner size="sm" aria-label="Loading" /> }];
        else {
          const limit = limits.get(v.path) ?? LIMIT;
          item.children = kids.slice(0, limit).map(build);
          if (kids.length > limit) {
            item.children.push({
              id: `${v.path}#more`,
              name: <span className="pf-v6-c-button pf-m-link pf-m-inline">Show {Math.min(LIMIT * 3, kids.length - limit)} more of {kids.length - limit}</span>,
            });
          }
          if (!kids.length) item.children = [{ id: `${v.path}#empty`, name: <span className="fx-subtle">No matching children</span> }];
        }
      }
      return item;
    };
    return (root.data?.children ?? []).map(build);
  }, [root.data, loaded, expanded, limits, views, selectedPath]);

  if (root.isLoading) return <Spinner aria-label="Loading facts" />;
  if (root.error) return <p className="fx-subtle">{(root.error as Error).message}</p>;
  if (!data.length) return <p className="fx-subtle">{changedOnly ? 'No changes between these revisions.' : 'No facts.'}</p>;

  const activeItems = selectedPath ? [{ id: selectedPath, name: "" }] : [];

  return (
    <div className={`fx-tree-scroll${root.isPlaceholderData ? ' fx-refetching' : ''}`}>
      <TreeView
        aria-label={`${kind} facts for ${host.host}`}
        data={data}
        hasBadges
        hasGuides
        variant="compactNoBackground"
        activeItems={activeItems}
        compareItems={(a, b) => a.id === b.id}
        onExpand={(_e, item) => {
          const id = String(item.id);
          setExpanded((s) => new Set(s).add(id));
          void load(id);
        }}
        onCollapse={(_e, item) =>
          setExpanded((s) => {
            const n = new Set(s);
            n.delete(String(item.id));
            return n;
          })
        }
        onSelect={(_e, item) => {
          const id = String(item.id);
          if (id.endsWith('#more')) {
            const parent = id.slice(0, -5);
            setLimits((m) => new Map(m).set(parent, (m.get(parent) ?? LIMIT) + LIMIT * 3));
            return;
          }
          const v = views.get(id);
          if (v) onSelect(v);
        }}
      />
    </div>
  );
}
