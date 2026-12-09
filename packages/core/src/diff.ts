import { categorize, interfaceNames, type Category } from './categories.js';
import { excludeEnvelope, flatten, leafEquals, type FlatFacts, type Leaf } from './flatten.js';
import type { Token } from './path.js';

export type ChangeOp = 'add' | 'remove' | 'modify';

export interface Change {
  path: string;
  tokens: Token[];
  op: ChangeOp;
  old?: Leaf;
  new?: Leaf;
  category: Category;
}

export interface OpCounts {
  add: number;
  remove: number;
  modify: number;
}

export interface DiffSummary {
  total: number;
  ops: OpCounts;
  categories: Partial<Record<Category, number>>;
}

export const emptyCounts = (): OpCounts => ({ add: 0, remove: 0, modify: 0 });

/** Diff two flattened docs. `before` may be empty (new host). */
export function diffFlat(before: FlatFacts, after: FlatFacts, ifaces?: ReadonlySet<string>): Change[] {
  const changes: Change[] = [];
  for (const [path, a] of after) {
    const b = before.get(path);
    if (!b) {
      changes.push({ path, tokens: a.tokens, op: 'add', new: a.value, category: categorize(a.tokens, ifaces) });
    } else if (!leafEquals(b.value, a.value)) {
      changes.push({ path, tokens: a.tokens, op: 'modify', old: b.value, new: a.value, category: categorize(a.tokens, ifaces) });
    }
  }
  for (const [path, b] of before) {
    if (!after.has(path)) {
      changes.push({ path, tokens: b.tokens, op: 'remove', old: b.value, category: categorize(b.tokens, ifaces) });
    }
  }
  return changes;
}

/** Convenience: flatten (excluding envelope keys) and diff two parsed docs. */
export function diffDocs(before: unknown, after: unknown): Change[] {
  const ifaces = new Set([...interfaceNames(before), ...interfaceNames(after)]);
  const fb = before == null ? new Map() : flatten(before, { exclude: excludeEnvelope });
  const fa = after == null ? new Map() : flatten(after, { exclude: excludeEnvelope });
  return diffFlat(fb, fa, ifaces);
}

export function summarize(changes: readonly Change[]): DiffSummary {
  const ops = emptyCounts();
  const categories: Partial<Record<Category, number>> = {};
  for (const c of changes) {
    ops[c.op]++;
    categories[c.category] = (categories[c.category] ?? 0) + 1;
  }
  return { total: changes.length, ops, categories };
}
