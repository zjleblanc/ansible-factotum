import { Divider, MenuToggle, Select, SelectList, SelectOption } from '@patternfly/react-core';
import { Building2, Boxes } from 'lucide-react';
import { useState } from 'react';
import { useScope, useScopeNames, useSetScope } from '../lib/scope';

const ALL = '__all';

/**
 * Global Organization → Inventory filter (masthead). Choosing an organization
 * narrows the inventory list; "All" clears that level.
 */
export function ScopePicker() {
  const scope = useScope();
  const setScope = useSetScope();
  const { data, orgName, inventoryName } = useScopeNames();
  const [orgOpen, setOrgOpen] = useState(false);
  const [invOpen, setInvOpen] = useState(false);
  if (!data?.length) return null;

  const orgs = data;
  const inventories = scope.org
    ? (orgs.find((o) => o.org === scope.org)?.inventories ?? []).map((i) => ({ ...i, org: scope.org! }))
    : orgs.flatMap((o) => o.inventories.map((i) => ({ ...i, org: o.org })));
  const invLabel = scope.inventory
    ? scope.org
      ? inventoryName(scope.org, scope.inventory)
      : (inventories.find((i) => i.inventory === scope.inventory)?.name ?? scope.inventory)
    : 'All inventories';

  return (
    <div className="fx-scope-picker" role="group" aria-label="Scope">
      <Select
        isOpen={orgOpen}
        selected={scope.org ?? ALL}
        onOpenChange={setOrgOpen}
        onSelect={(_e, v) => {
          const org = v === ALL ? undefined : String(v);
          // Keep the inventory only if the new organization has it.
          const keep = org && scope.inventory && orgs.find((o) => o.org === org)?.inventories.some((i) => i.inventory === scope.inventory);
          setScope({ org, inventory: keep ? scope.inventory : undefined });
          setOrgOpen(false);
        }}
        toggle={(ref) => (
          <MenuToggle
            ref={ref}
            onClick={() => setOrgOpen((o) => !o)}
            isExpanded={orgOpen}
            icon={<Building2 size={16} aria-hidden />}
            aria-label={`Organization: ${scope.org ? orgName(scope.org) : 'All organizations'}`}
          >
            <span className="fx-subtle">Organization:</span> {scope.org ? orgName(scope.org) : 'All'}
          </MenuToggle>
        )}
      >
        <SelectList aria-label="Organization">
          <SelectOption value={ALL}>All organizations</SelectOption>
          <Divider component="li" />
          {orgs.map((o) => (
            <SelectOption
              key={o.org}
              value={o.org}
              description={`${o.inventories.length} inventor${o.inventories.length === 1 ? 'y' : 'ies'} · ${o.inventories.reduce((n, i) => n + i.hosts, 0)} hosts`}
            >
              {o.orgName}
            </SelectOption>
          ))}
        </SelectList>
      </Select>
      <Select
        isOpen={invOpen}
        selected={scope.inventory ? `${scope.org ?? ''}/${scope.inventory}` : ALL}
        onOpenChange={setInvOpen}
        onSelect={(_e, v) => {
          if (v === ALL) setScope({ org: scope.org, inventory: undefined });
          else {
            const [org, inventory] = String(v).split('/');
            setScope({ org, inventory });
          }
          setInvOpen(false);
        }}
        isScrollable
        toggle={(ref) => (
          <MenuToggle
            ref={ref}
            onClick={() => setInvOpen((o) => !o)}
            isExpanded={invOpen}
            icon={<Boxes size={16} aria-hidden />}
            aria-label={`Inventory: ${invLabel}`}
          >
            <span className="fx-subtle">Inventory:</span> {scope.inventory ? invLabel : 'All'}
          </MenuToggle>
        )}
      >
        <SelectList aria-label="Inventory">
          <SelectOption value={ALL}>{scope.org ? `All inventories in ${orgName(scope.org)}` : 'All inventories'}</SelectOption>
          <Divider component="li" />
          {inventories.map((i) => (
            <SelectOption
              key={`${i.org}/${i.inventory}`}
              value={`${i.org}/${i.inventory}`}
              description={`${scope.org ? '' : `${orgName(i.org)} · `}${i.hosts} host${i.hosts === 1 ? '' : 's'}`}
            >
              {i.name}
            </SelectOption>
          ))}
        </SelectList>
      </Select>
    </div>
  );
}
