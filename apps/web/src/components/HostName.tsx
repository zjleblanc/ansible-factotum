import type { HostRef } from '@factotum/core';
import { Label, Tooltip } from '@patternfly/react-core';
import { useScopeNames, useShowScope } from '../lib/scope';

/** Inventory chip for a host or run; hidden when the filter (or store) has a single inventory. */
export function ScopeLabel({ org, inventory, force }: { org: string; inventory: string; force?: boolean }) {
  const show = useShowScope();
  const { orgName, inventoryName } = useScopeNames();
  if (!show && !force) return null;
  return (
    <Tooltip content={`${orgName(org)} › ${inventoryName(org, inventory)}`}>
      <Label isCompact variant="outline" className="fx-scope-label">
        {inventoryName(org, inventory)}
      </Label>
    </Tooltip>
  );
}

/** A host name plus, when the view spans inventories, which inventory it belongs to. */
export function HostName({ host }: { host: HostRef }) {
  return (
    <span className="fx-host-name">
      <span>{host.host}</span>
      <ScopeLabel org={host.org} inventory={host.inventory} />
    </span>
  );
}

/** Plain-text label for aria/tooltip use. */
export function useHostText() {
  const show = useShowScope();
  const { inventoryName } = useScopeNames();
  return (h: HostRef) => (show ? `${h.host} (${inventoryName(h.org, h.inventory)})` : h.host);
}
