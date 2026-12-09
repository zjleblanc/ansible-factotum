import { hostKey, parseHostKey, type FactKind } from '@factotum/core';
import {
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Content,
  Menu,
  MenuContent,
  MenuItem,
  MenuList,
  PageSection,
  Spinner,
  Switch,
  Title,
  ToggleGroup,
  ToggleGroupItem,
} from '@patternfly/react-core';
import { Server } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { useHosts } from '../api/hooks';
import { FactBrowser } from '../components/FactBrowser';
import { NodeDetail } from '../components/NodeDetail';
import { HostName } from '../components/HostName';
import { useScope } from '../lib/scope';

/**
 * Inventory explorer: inventory → host → static|dynamic → fact tree, with the latest
 * change (HEAD vs HEAD~1) badged on every branch, and a detail pane.
 */
export default function Explorer() {
  const [sp, setSp] = useSearchParams();
  const hosts = useHosts(useScope());
  // `host` is a host key (org/inventory/host): names are only unique within an inventory.
  const selected = sp.get('host') ? parseHostKey(sp.get('host')!) : null;
  const host = selected ?? hosts.data?.[0] ?? null;
  const hk = host ? hostKey(host) : '';
  const kind = (sp.get('kind') as FactKind) ?? 'static';
  const path = sp.get('path') ?? undefined;
  const changedOnly = sp.get('changed') === '1';
  const set = (patch: Record<string, string | undefined>) =>
    setSp((prev) => {
      const n = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) v === undefined ? n.delete(k) : n.set(k, v);
      return n;
    });

  return (
    <>
      <PageSection>
        <Title headingLevel="h1">Inventory Explorer</Title>
        <Content component="p" className="fx-subtle">
          Browse every collected fact. Badges show what changed in the latest run (+ added, − removed, ✎ modified) and roll up to every parent.
        </Content>
      </PageSection>
      <PageSection>
        <div className="fx-grid">
          <div className="fx-span-12" style={{ gridColumn: 'span 12' }}>
            <div className="fx-row">
              <ToggleGroup aria-label="Fact kind">
                <ToggleGroupItem text="Static (drift)" isSelected={kind === 'static'} onChange={() => set({ kind: 'static', path: undefined })} />
                <ToggleGroupItem text="Dynamic (state)" isSelected={kind === 'dynamic'} onChange={() => set({ kind: 'dynamic', path: undefined })} />
              </ToggleGroup>
              <Switch id="explorer-changed" label="Changed in latest run only" isChecked={changedOnly} onChange={(_e, v) => set({ changed: v ? '1' : undefined })} />
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 'var(--pf-t--global--spacer--md)', gridTemplateColumns: 'minmax(12rem, 16rem) minmax(0, 1fr)', marginBlockStart: '1rem' }}>
          <Card isCompact>
            <CardHeader><CardTitle>Inventory</CardTitle></CardHeader>
            <CardBody style={{ paddingInline: 0 }}>
              {hosts.isLoading ? (
                <Spinner size="md" aria-label="Loading hosts" />
              ) : (
                <Menu isPlain onSelect={(_e, id) => set({ host: String(id), path: undefined })} activeItemId={hk} selected={hk}>
                  <MenuContent>
                    <MenuList aria-label="Hosts">
                      {hosts.data?.map((h) => (
                        <MenuItem
                          key={hostKey(h)}
                          itemId={hostKey(h)}
                          isSelected={hostKey(h) === hk}
                          icon={<Server size={14} aria-hidden />}
                          description={h.latestStaticChanges ? `${h.latestStaticChanges} drifted facts` : h.os}
                        >
                          <span className="fx-mono"><HostName host={h} /></span>
                        </MenuItem>
                      ))}
                    </MenuList>
                  </MenuContent>
                </Menu>
              )}
            </CardBody>
          </Card>

          <div className="fx-split">
            <Card>
              <CardHeader>
                <CardTitle>{host && <span className="fx-mono"><HostName host={host} /></span>} · {kind}</CardTitle>
              </CardHeader>
              <CardBody>
                {host && (
                  <FactBrowser
                    host={host}
                    kind={kind}
                    changedOnly={changedOnly}
                    selectedPath={path}
                    // A search hit that's unchanged would be hidden by the changed-only filter.
                    onSelect={(p, op) => set({ path: p, ...(changedOnly && !op ? { changed: undefined } : {}) })}
                  />
                )}
              </CardBody>
            </Card>
            <div className="fx-sticky">{host && <NodeDetail host={host} kind={kind} at="HEAD" compare="prev" path={path} />}</div>
          </div>
        </div>
      </PageSection>
    </>
  );
}
