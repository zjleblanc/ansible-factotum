import { categorize, type Category } from './categories.js';
import type { ChangeOp, OpCounts } from './diff.js';
import { emptyCounts } from './diff.js';
import { leafEquals, type FlatFacts, type Leaf } from './flatten.js';
import { pathToString, tokenKind, tokenLabel, type Token } from './path.js';

/**
 * A merged before/after tree. Every node carries rolled-up change counts so the
 * UI can badge ancestors of changed leaves.
 */
export interface FactNode {
  token: Token;
  tokens: Token[];
  children: Map<Token, FactNode> | null;
  value?: Leaf;
  before?: Leaf;
  op?: ChangeOp;
  counts: OpCounts;
  leafCount: number;
}

const newNode = (token: Token, tokens: Token[]): FactNode => ({
  token,
  tokens,
  children: null,
  counts: emptyCounts(),
  leafCount: 0,
});

/** Build a merged tree. Pass the same map for both sides to get a plain tree. */
export function buildTree(after: FlatFacts, before?: FlatFacts): FactNode {
  const root = newNode('', []);
  const place = (tokens: Token[]): FactNode => {
    let node = root;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      node.children ??= new Map();
      let child = node.children.get(t);
      if (!child) {
        child = newNode(t, tokens.slice(0, i + 1));
        node.children.set(t, child);
      }
      node = child;
    }
    return node;
  };

  for (const [path, a] of after) {
    const leaf = place(a.tokens);
    leaf.value = a.value;
    if (before) {
      const b = before.get(path);
      if (!b) leaf.op = 'add';
      else if (!leafEquals(b.value, a.value)) {
        leaf.op = 'modify';
        leaf.before = b.value;
      }
    }
  }
  if (before) {
    for (const [path, b] of before) {
      if (after.has(path)) continue;
      const leaf = place(b.tokens);
      leaf.before = b.value;
      leaf.op = 'remove';
    }
  }
  rollup(root);
  return root;
}

function rollup(node: FactNode): void {
  if (!node.children) {
    node.leafCount = 1;
    if (node.op) node.counts[node.op] = 1;
    return;
  }
  for (const child of node.children.values()) {
    rollup(child);
    node.leafCount += child.leafCount;
    node.counts.add += child.counts.add;
    node.counts.remove += child.counts.remove;
    node.counts.modify += child.counts.modify;
  }
  // A branch whose every leaf was added/removed is itself added/removed.
  if (node.tokens.length) {
    if (node.counts.add === node.leafCount) node.op = 'add';
    else if (node.counts.remove === node.leafCount) node.op = 'remove';
    else if (node.counts.add || node.counts.remove || node.counts.modify) node.op = 'modify';
  }
}

export function findNode(root: FactNode, tokens: readonly Token[]): FactNode | undefined {
  let node: FactNode | undefined = root;
  for (const t of tokens) {
    node = node?.children?.get(t);
    if (!node) return undefined;
  }
  return node;
}

/** Serializable view of a node, as returned by the tree API. */
export interface FactNodeView {
  token: Token;
  label: string;
  path: string;
  kind: 'branch' | 'leaf';
  container?: 'object' | 'list';
  childCount: number;
  leafCount: number;
  value?: Leaf;
  before?: Leaf;
  op?: ChangeOp;
  counts: OpCounts;
  category: Category;
}

export function viewNode(node: FactNode, ifaces?: ReadonlySet<string>): FactNodeView {
  const first = node.children?.keys().next().value as Token | undefined;
  const kindOfFirst = first ? tokenKind(first) : undefined;
  return {
    token: node.token,
    label: tokenLabel(node.token),
    path: pathToString(node.tokens),
    kind: node.children ? 'branch' : 'leaf',
    container: node.children ? (kindOfFirst === 'key' ? 'object' : 'list') : undefined,
    childCount: node.children?.size ?? 0,
    leafCount: node.leafCount,
    value: node.children ? undefined : node.value,
    before: node.children ? undefined : node.before,
    op: node.op,
    counts: node.counts,
    category: categorize(node.tokens, ifaces),
  };
}

export interface ChildQuery {
  changedOnly?: boolean;
}

export function childViews(node: FactNode, q: ChildQuery = {}, ifaces?: ReadonlySet<string>): FactNodeView[] {
  if (!node.children) return [];
  const out: FactNodeView[] = [];
  for (const child of node.children.values()) {
    if (q.changedOnly && !child.op) continue;
    out.push(viewNode(child, ifaces));
  }
  return out;
}

/** Rebuild a plain JSON value for a subtree (for the detail pane). */
export function nodeValue(node: FactNode, side: 'after' | 'before' = 'after'): unknown {
  if (side === 'after' && node.op === 'remove') return undefined;
  if (side === 'before' && node.op === 'add') return undefined;
  if (!node.children) {
    if (side === 'after') return node.op === 'remove' ? undefined : node.value;
    if (node.op === 'add') return undefined;
    return node.op === 'modify' || node.op === 'remove' ? node.before : node.value;
  }
  const isObject = tokenKind(node.children.keys().next().value as Token) === 'key';
  if (isObject) {
    const obj: Record<string, unknown> = {};
    for (const c of node.children.values()) {
      const v = nodeValue(c, side);
      if (v !== undefined) obj[tokenLabel(c.token)] = v;
    }
    return obj;
  }
  const arr: unknown[] = [];
  for (const c of node.children.values()) {
    const v = nodeValue(c, side);
    if (v !== undefined) arr.push(v);
  }
  return arr;
}

export interface SearchHit {
  path: string;
  label: string;
  value?: Leaf;
  op?: ChangeOp;
}

/** Depth-first search over labels and leaf values. */
export function searchTree(root: FactNode, query: string, limit = 200): SearchHit[] {
  const q = query.toLowerCase();
  const hits: SearchHit[] = [];
  const walk = (node: FactNode) => {
    if (hits.length >= limit) return;
    if (node.tokens.length) {
      const label = tokenLabel(node.token);
      const valueStr = node.children ? '' : String(JSON.stringify(node.value ?? node.before ?? ''));
      if (label.toLowerCase().includes(q) || valueStr.toLowerCase().includes(q)) {
        hits.push({ path: pathToString(node.tokens), label, value: node.children ? undefined : node.value, op: node.op });
      }
    }
    if (node.children) for (const c of node.children.values()) walk(c);
  };
  walk(root);
  return hits;
}
