import type { FactKind, HostRef } from '@factotum/core';
import { CATEGORY_LABELS } from '@factotum/core';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  ClipboardCopy,
  EmptyState,
  EmptyStateBody,
  Label,
  Spinner,
  Tab,
  Tabs,
  TabTitleText,
} from '@patternfly/react-core';
import { History, MousePointerClick, ScanSearch } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { stringify } from 'yaml';
import { usePathHistory, useTree } from '../api/hooks';
import { useLinks } from '../lib/scope';
import { dateTime, formatValue, fullDateTime, runLabel, shortDateTime, shortSha } from '../lib/format';
import { OP_LABEL, OpBadges, OpIcon } from './OpIcon';
import { RevChip } from './RevChip';
import { ValueDiff } from './ValueDiff';

const toYaml = (v: unknown) => (v === undefined ? '' : typeof v === 'object' && v !== null ? stringify(v, { lineWidth: 0 }) : formatValue(v));

/** Detail pane for a selected fact node: value, before/after, path history, cross-host lens. */
export function NodeDetail({ host, kind, at, compare, path }: { host: HostRef; kind: FactKind; at: string; compare: string; path?: string }) {
  const links = useLinks();
  const [tab, setTab] = useState<'value' | 'history'>('value');
  const [deep, setDeep] = useState(false);
  const node = useTree({ host, kind, at, compare, path, values: true }, !!path);
  const history = usePathHistory(tab === 'history' ? host : undefined, path, kind, deep);

  if (!path) {
    return (
      <Card>
        <CardBody>
          <EmptyState titleText="Select a fact" headingLevel="h3" icon={() => <MousePointerClick aria-hidden />} variant="sm">
            <EmptyStateBody>Pick any node in the tree to inspect its value, what changed, and its history.</EmptyStateBody>
          </EmptyState>
        </CardBody>
      </Card>
    );
  }
  if (node.isLoading) return <Card><CardBody><Spinner aria-label="Loading fact" /></CardBody></Card>;
  if (!node.data) return <Card><CardBody className="fx-subtle">{(node.error as Error | null)?.message ?? 'Not found'}</CardBody></Card>;
  const n = node.data.node;
  const isLeaf = n.kind === 'leaf';

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <span className="fx-row">
            {n.op && <OpIcon op={n.op} />}
            <span className="fx-mono" style={{ overflowWrap: 'anywhere' }}>{n.label || 'root'}</span>
            <Label isCompact>{CATEGORY_LABELS[n.category]}</Label>
            {n.op && <Label isCompact>{OP_LABEL[n.op]}</Label>}
            {!isLeaf && <OpBadges counts={n.counts} />}
          </span>
        </CardTitle>
        <ClipboardCopy isReadOnly hoverTip="Copy path" clickTip="Copied" variant="inline-compact" style={{ marginBlockStart: '.5rem' }}>
          {n.path}
        </ClipboardCopy>
      </CardHeader>
      <CardBody>
        <Tabs activeKey={tab} onSelect={(_e, k) => setTab(k as 'value' | 'history')} isBox={false} aria-label="Fact detail views">
          <Tab eventKey="value" title={<TabTitleText>Value</TabTitleText>}>
            <div style={{ marginBlockStart: '.75rem', display: 'grid', gap: '.75rem' }}>
              {isLeaf && n.op === 'modify' ? (
                <div className="fx-diff-vals fx-mono"><ValueDiff op="modify" old={n.before} next={n.value} /></div>
              ) : node.data.beforeValue !== undefined && n.op ? (
                <>
                  <div>
                    <div className="fx-row" style={{ fontSize: 'var(--pf-t--global--font--size--xs)', marginBlockEnd: '.25rem' }}>Before <RevChip role="base" sha={node.data.compare} /></div>
                    <pre className="fx-pre">{toYaml(node.data.beforeValue) || '∅'}</pre>
                  </div>
                  <div>
                    <div className="fx-row" style={{ fontSize: 'var(--pf-t--global--font--size--xs)', marginBlockEnd: '.25rem' }}>After <RevChip role="at" sha={node.data.at} /></div>
                    <pre className="fx-pre">{toYaml(node.data.value) || '∅'}</pre>
                  </div>
                </>
              ) : (
                <pre className="fx-pre">{toYaml(node.data.value)}</pre>
              )}
              <div>
                <Link to={links.to(`/facts?path=${encodeURIComponent(n.path)}&kind=${kind}`)} className="fx-icon-inline">
                  <ScanSearch size={14} aria-hidden /> Compare this fact across hosts
                </Link>
              </div>
            </div>
          </Tab>
          <Tab eventKey="history" title={<TabTitleText>History</TabTitleText>}>
            <div style={{ marginBlockStart: '.75rem' }}>
              {history.isLoading ? (
                <Spinner size="md" aria-label="Loading history" />
              ) : history.data?.entries.length ? (
                <ol className="fx-diff" style={{ listStyle: 'none', padding: 0 }}>
                  {history.data.entries.map((e, i) => (
                    <li key={i} className="fx-diff-row" data-op={e.op} style={{ gridTemplateColumns: '1.5rem 9rem minmax(0,1fr)' }}>
                      <OpIcon op={e.op} />
                      <span>
                        <Link to={links.host(host, { tab: 'changes', kind, at: e.sha })}>{shortSha(e.sha)}</Link>
                        <div className="fx-subtle" style={{ fontSize: 'var(--pf-t--global--font--size--xs)' }}><span title={fullDateTime(e.ts)}>{shortDateTime(e.ts)}</span> · {runLabel(e.runId)}</div>
                      </span>
                      <span className="fx-diff-vals">
                        {e.path !== n.path && <span className="fx-subtle">{e.path.slice(n.path.length)}</span>}
                        <ValueDiff op={e.op} old={e.old} next={e.new} />
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="fx-subtle">No recorded changes to this fact in indexed history (first collection excluded).</p>
              )}
              {history.data && !history.data.complete && !deep && (
                <Button variant="secondary" size="sm" icon={<History size={14} aria-hidden />} style={{ marginBlockStart: '.5rem' }} onClick={() => setDeep(true)} isLoading={deep && history.isFetching}>
                  Search full history (indexes older commits on demand)
                </Button>
              )}
            </div>
          </Tab>
        </Tabs>
      </CardBody>
    </Card>
  );
}
