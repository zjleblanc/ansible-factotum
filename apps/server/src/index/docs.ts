import {
  buildTree,
  diffDocs,
  excludeEnvelope,
  flatten,
  interfaceNames,
  type Change,
  type FactNode,
  type FlatFacts,
} from '@factotum/core';
import { parse } from 'yaml';
import type { Repo } from '../git/repo.js';

/** Tiny LRU on top of Map insertion order. */
export class Lru<K, V> {
  private map = new Map<K, V>();
  constructor(private readonly max: number) {}
  get(k: K): V | undefined {
    const v = this.map.get(k);
    if (v !== undefined) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k: K, v: V): void {
    this.map.delete(k);
    this.map.set(k, v);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as K);
  }
}

export interface ParsedDoc {
  blob: string;
  doc: Record<string, unknown>;
  flat: FlatFacts;
  ifaces: Set<string>;
}

/**
 * Content-addressed document cache. Because blobs are immutable, any value
 * derived from a blob oid (or pair of oids) can be cached forever.
 */
export class DocStore {
  private docs = new Lru<string, Promise<ParsedDoc | null>>(48);
  private trees = new Lru<string, FactNode>(12);
  private texts = new Lru<string, string>(32);

  constructor(private readonly repo: Repo) {}

  async text(blob: string): Promise<string | null> {
    const hit = this.texts.get(blob);
    if (hit !== undefined) return hit;
    const t = await this.repo.blobs.readText(blob);
    if (t !== null && t.length < 64 * 1024) this.texts.set(blob, t);
    return t;
  }

  load(blob: string | null): Promise<ParsedDoc | null> {
    if (!blob) return Promise.resolve(null);
    let p = this.docs.get(blob);
    if (!p) {
      p = (async () => {
        const text = await this.repo.blobs.readText(blob);
        if (text === null) return null;
        // PyYAML/Ansible emit YAML 1.1 (e.g. `day: 08` is a string, not an int).
        const doc = (parse(text, { version: '1.1', uniqueKeys: false, maxAliasCount: -1 }) ?? {}) as Record<string, unknown>;
        return { blob, doc, flat: flatten(doc, { exclude: excludeEnvelope }), ifaces: interfaceNames(doc) };
      })();
      p.catch(() => this.docs.set(blob, Promise.resolve(null)));
      this.docs.set(blob, p);
    }
    return p;
  }

  async diff(before: string | null, after: string | null): Promise<Change[]> {
    const [a, b] = await Promise.all([this.load(before), this.load(after)]);
    return diffDocs(a?.doc ?? null, b?.doc ?? null);
  }

  /** Merged tree of `at` against optional `compare` (both blob oids). */
  async tree(at: string | null, compare: string | null): Promise<{ root: FactNode; ifaces: Set<string> } | null> {
    const key = `${at ?? '-'}:${compare ?? '-'}`;
    const [a, c] = await Promise.all([this.load(at), this.load(compare)]);
    if (!a && !c) return null;
    const ifaces = new Set([...(a?.ifaces ?? []), ...(c?.ifaces ?? [])]);
    let root = this.trees.get(key);
    if (!root) {
      const after = a?.flat ?? new Map();
      root = compare === null ? buildTree(after) : buildTree(after, c?.flat ?? new Map());
      this.trees.set(key, root);
    }
    return { root, ifaces };
  }
}
