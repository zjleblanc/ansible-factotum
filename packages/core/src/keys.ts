/**
 * List identity rules: how to match items of a list between two revisions so
 * that reordering is not reported as drift.
 *
 * Rules are matched against the *schema path* of the list (keys only, `*`
 * matches any single key). Each rule offers candidate key-field combinations
 * in priority order; the first combination that is present in every item and
 * unique across the list wins. If none qualify we fall back to generic
 * candidates, then to set semantics (scalar lists) or positional indices.
 */

export interface ListRule {
  pattern: string[];
  candidates: string[][];
}

export const LIST_RULES: ListRule[] = [
  { pattern: ['facts', 'mounts'], candidates: [['mount'], ['mount', 'device']] },
  {
    pattern: ['packages', '*'],
    candidates: [['arch'], ['arch', 'version'], ['version', 'release'], ['arch', 'version', 'release']],
  },
  { pattern: ['facts', '*', 'ipv6'], candidates: [['address']] },
  { pattern: ['facts', '*', 'ipv4_secondaries'], candidates: [['address']] },
];

export const GENERIC_CANDIDATES: string[][] = [
  ['name'],
  ['id'],
  ['mount'],
  ['device'],
  ['path'],
  ['address'],
  ['key'],
];

function matches(pattern: string[], schema: string[]): boolean {
  if (pattern.length !== schema.length) return false;
  return pattern.every((p, i) => p === '*' || p === schema[i]);
}

export type ListStrategy =
  | { kind: 'identity'; fields: string[] }
  | { kind: 'set' }
  | { kind: 'index' };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function uniqueOn(items: Record<string, unknown>[], fields: string[]): boolean {
  const seen = new Set<string>();
  for (const it of items) {
    if (!fields.every((f) => f in it)) return false;
    const k = JSON.stringify(fields.map((f) => it[f]));
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

export function chooseListStrategy(schema: string[], list: unknown[]): ListStrategy {
  if (list.length === 0) return { kind: 'index' };

  if (list.every(isRecord)) {
    const items = list as Record<string, unknown>[];
    const rule = LIST_RULES.find((r) => matches(r.pattern, schema));
    const candidates = [...(rule?.candidates ?? []), ...GENERIC_CANDIDATES];
    for (const fields of candidates) {
      if (uniqueOn(items, fields)) return { kind: 'identity', fields };
    }
    return { kind: 'index' };
  }

  if (list.every((v) => v === null || typeof v !== 'object')) {
    const uniq = new Set(list.map((v) => JSON.stringify(v)));
    if (uniq.size === list.length) return { kind: 'set' };
  }
  return { kind: 'index' };
}
