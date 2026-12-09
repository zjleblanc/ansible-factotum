import { schemaPath, type Token } from './path.js';

export const CATEGORIES = [
  'hardware',
  'network',
  'storage',
  'os',
  'packages',
  'services',
  'security',
  'runtime',
  'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  hardware: 'Hardware',
  network: 'Network',
  storage: 'Storage',
  os: 'OS & kernel',
  packages: 'Packages',
  services: 'Services',
  security: 'Security',
  runtime: 'Runtime',
  other: 'Other',
};

const FACT_PREFIX_RULES: [RegExp, Category][] = [
  [/^(bios_|board_|chassis_|product_|system_vendor|form_factor|processor|memtotal_mb|memory_mb|swaptotal_mb|devices$|device_links$|fibre_channel_wwn|hostnqn|iscsi_iqn)/, 'hardware'],
  [/^(mounts$|lvm$)/, 'storage'],
  [/^(selinux|apparmor|fips|ssh_host_key|system_capabilities)/, 'security'],
  [/^(all_ipv[46]_addresses|default_ipv[46]|interfaces$|dns$|domain$|fqdn$|hostname$|nodename$|locally_reachable_ips|lo$)/, 'network'],
  [/^(kernel|distribution|os_family|lsb$|cmdline$|proc_cmdline$|machine|architecture$|userspace_|pkg_mgr$|service_mgr$|python|discovered_interpreter_python|virtualization_|is_chroot|systemd$)/, 'os'],
  [/^(date_time|env$|loadavg|memfree_mb|swapfree_mb|uptime_seconds|user_|effective_|real_)/, 'runtime'],
];

/**
 * Network interfaces are emitted by setup as top-level fact keys named after
 * the interface (e.g. `ens18`, `vmbr0`, `0b19cf6a3fd5990`). Recognise them by
 * shape: they contain `device`/`macaddress`/`active` children.
 */
export function categorize(tokens: readonly Token[], interfaces?: ReadonlySet<string>): Category {
  const schema = schemaPath(tokens);
  const root = schema[0];
  if (root === 'packages') return 'packages';
  if (root === 'services') return 'services';
  if (root === 'collection_errors') return 'runtime';
  if (root !== 'facts' || schema.length < 2) return 'other';
  const key = schema[1];
  if (interfaces?.has(key)) return 'network';
  for (const [re, cat] of FACT_PREFIX_RULES) if (re.test(key)) return cat;
  return 'other';
}

/** Collect interface names from a facts doc (`facts.interfaces` list). */
export function interfaceNames(doc: unknown): Set<string> {
  const names = new Set<string>();
  const facts = (doc as { facts?: { interfaces?: unknown } } | null)?.facts;
  if (facts && Array.isArray(facts.interfaces)) {
    for (const i of facts.interfaces) if (typeof i === 'string') names.add(i.replace(/[-.:]/g, '_'));
  }
  return names;
}
