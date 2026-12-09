import type { HostRef } from '@factotum/core';
import type { ChangeOp, FactKind } from '@factotum/core';
import { Button, SearchInput, Spinner } from '@patternfly/react-core';
import { ArrowLeft } from 'lucide-react';
import { useDeferredValue, useEffect, useState } from 'react';
import { useHostSearch, type Rev } from '../api/hooks';
import { formatValue } from '../lib/format';
import { FactTree } from './FactTree';
import { OpIcon } from './OpIcon';

/**
 * Search box + fact tree. Picking a search hit keeps the query, switches to the
 * tree with that fact expanded and scrolled into view, and offers a way back to
 * the results. The tree stays mounted so its expansion state survives.
 */
export function FactBrowser({
  host,
  kind,
  at,
  compare,
  changedOnly,
  selectedPath,
  onSelect,
}: {
  host: HostRef;
  kind: FactKind;
  at?: Rev;
  compare?: Rev;
  changedOnly?: boolean;
  selectedPath?: string;
  /** `op` is the change on the picked fact (undefined = unchanged at this comparison). */
  onSelect: (path: string, op?: ChangeOp) => void;
}) {
  const [q, setQ] = useState('');
  const [showTree, setShowTree] = useState(false);
  const dq = useDeferredValue(q);
  const searching = dq.trim().length >= 2;
  const search = useHostSearch(host, kind, dq, at);
  const showResults = searching && !showTree;

  // Typing a new query returns to the result list.
  useEffect(() => setShowTree(false), [q]);

  return (
    <div style={{ display: 'grid', gap: 'var(--pf-t--global--spacer--sm)' }}>
      <SearchInput
        placeholder="Search keys and values (e.g. openssl, selinux, 10.0.)"
        value={q}
        onChange={(_e, v) => setQ(v)}
        onClear={() => setQ('')}
        aria-label="Search facts"
        resultsCount={searching && search.data ? search.data.hits.length : undefined}
      />
      {searching && showTree && (
        <div>
          <Button variant="link" isInline icon={<ArrowLeft size={14} aria-hidden />} onClick={() => setShowTree(false)}>
            Back to results for “{dq.trim()}”
          </Button>
        </div>
      )}
      {showResults &&
        (search.isLoading ? (
          <Spinner size="md" aria-label="Searching" />
        ) : (
          <div className={`fx-diff fx-tree-scroll${search.isPlaceholderData ? ' fx-refetching' : ''}`} role="list" aria-label="Search results">
            {search.data?.hits.map((h) => (
              <button
                key={h.path}
                type="button"
                role="listitem"
                className="fx-diff-row fx-search-hit"
                data-op={h.op}
                data-selected={h.path === selectedPath || undefined}
                onClick={() => {
                  setShowTree(true);
                  onSelect(h.path, h.op);
                }}
              >
                {h.op ? <OpIcon op={h.op} /> : <span />}
                <span className="fx-diff-path">{h.path}</span>
                <span className="fx-subtle fx-ellipsis">{formatValue(h.value)}</span>
              </button>
            ))}
            {search.data && !search.data.hits.length && <p className="fx-subtle">No matches.</p>}
          </div>
        ))}
      <div hidden={showResults}>
        <FactTree
          host={host}
          kind={kind}
          at={at}
          compare={compare}
          changedOnly={changedOnly}
          selectedPath={selectedPath}
          active={!showResults}
          onSelect={(n) => onSelect(n.path, n.op)}
        />
      </div>
    </div>
  );
}
