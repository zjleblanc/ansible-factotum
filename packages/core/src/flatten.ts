import { chooseListStrategy } from './keys.js';
import { identityToken, indexToken, keyToken, setToken, type Token } from './path.js';

/** Leaf values. Empty containers are preserved as `{}` / `[]` so they show in the tree. */
export type Leaf = string | number | boolean | null | Record<string, never> | never[];

export interface FlatEntry {
  tokens: Token[];
  value: Leaf;
}

/** Map from rendered path string → entry. Insertion order follows the document. */
export type FlatFacts = Map<string, FlatEntry>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function render(tokens: Token[]): string {
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    out += t.startsWith('[') ? t : i === 0 ? t : `.${t}`;
  }
  return out;
}

/**
 * Flatten a fact document into canonical leaf paths. Lists are keyed by
 * identity where possible (see keys.ts) so reorders produce no changes.
 */
export function flatten(doc: unknown, opts: { exclude?: (schema: string[]) => boolean } = {}): FlatFacts {
  const out: FlatFacts = new Map();
  const tokens: Token[] = [];
  const schema: string[] = [];

  const visit = (node: unknown) => {
    if (opts.exclude && schema.length && opts.exclude(schema)) return;

    if (isRecord(node)) {
      const keys = Object.keys(node);
      if (keys.length === 0 && tokens.length) {
        out.set(render(tokens), { tokens: [...tokens], value: {} as Record<string, never> });
        return;
      }
      for (const k of keys) {
        tokens.push(keyToken(k));
        schema.push(k);
        visit(node[k]);
        tokens.pop();
        schema.pop();
      }
      return;
    }

    if (Array.isArray(node)) {
      if (node.length === 0) {
        out.set(render(tokens), { tokens: [...tokens], value: [] });
        return;
      }
      const strat = chooseListStrategy(schema, node);
      node.forEach((item, i) => {
        let tok: Token;
        if (strat.kind === 'identity') {
          const rec = item as Record<string, unknown>;
          tok = identityToken(strat.fields, strat.fields.map((f) => rec[f]));
        } else if (strat.kind === 'set') {
          tok = setToken(item);
        } else {
          tok = indexToken(i);
        }
        tokens.push(tok);
        schema.push('[]');
        if (strat.kind === 'set') {
          out.set(render(tokens), { tokens: [...tokens], value: item as Leaf });
        } else {
          visit(item);
        }
        tokens.pop();
        schema.pop();
      });
      return;
    }

    out.set(render(tokens), { tokens: [...tokens], value: node as Leaf });
  };

  visit(doc);
  return out;
}

/** Keys of a fact document that are envelope/metadata rather than facts. */
export const ENVELOPE_KEYS = new Set(['schema_version', 'inventory_hostname', 'run_id', 'collected_at']);

/** Default exclusion for diffing: ignore envelope keys that change every run. */
export function excludeEnvelope(schema: string[]): boolean {
  return schema.length === 1 && ENVELOPE_KEYS.has(schema[0]);
}

export function leafEquals(a: Leaf | undefined, b: Leaf | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return false;
}
