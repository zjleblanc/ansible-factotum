import type { ScopeRef } from '@factotum/core';
import { BreadcrumbItem } from '@patternfly/react-core';
import { Link } from 'react-router';
import { useScopeNames, withScope } from '../lib/scope';

/**
 * Breadcrumb items `Organization › Inventory` for a host or run. Each links to
 * `section` (e.g. /hosts) filtered to that level. Returned as an array because
 * PatternFly's Breadcrumb needs its items as direct children.
 */
export function useScopeCrumbs(ref: ScopeRef | undefined, section: string) {
  const { orgName, inventoryName } = useScopeNames();
  if (!ref) return [];
  return [
    <BreadcrumbItem key="org">
      <Link to={withScope(section, { org: ref.org })}>{orgName(ref.org)}</Link>
    </BreadcrumbItem>,
    <BreadcrumbItem key="inv">
      <Link to={withScope(section, ref)}>{inventoryName(ref.org, ref.inventory)}</Link>
    </BreadcrumbItem>,
  ];
}
