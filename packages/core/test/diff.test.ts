import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildTree,
  childViews,
  diffDocs,
  findNode,
  flatten,
  nodeValue,
  parsePath,
  pathToString,
  searchTree,
  summarize,
  tokenLabel,
} from '../src/index.js';

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as unknown;

describe('path round-trip', () => {
  it('parses what it renders', () => {
    const paths = [
      'facts.mounts[mount="/boot"].size_total',
      'services["NetworkManager.service"].state',
      'packages.openssl[arch="amd64",version="3.0"].version',
      'facts.all_ipv4_addresses[="192.168.0.1"]',
      'facts.cmdline[3]',
      'facts["weird]key"].x',
    ];
    for (const p of paths) expect(pathToString(parsePath(p))).toBe(p);
  });

  it('labels tokens for humans', () => {
    expect(tokenLabel('["NetworkManager.service"]')).toBe('NetworkManager.service');
    expect(tokenLabel('[mount="/boot"]')).toBe('/boot');
    expect(tokenLabel('[arch="amd64",version="1.2"]')).toBe('amd64 · 1.2');
    expect(tokenLabel('[="10.0.0.1"]')).toBe('10.0.0.1');
  });
});

describe('identity-keyed list diffing', () => {
  it('ignores mount reordering in m-ocp drift commit d6a3d53, reporting only real changes', () => {
    const changes = diffDocs(fixture('m-ocp-mounts-before.json'), fixture('m-ocp-mounts-after.json'));
    expect(changes).toHaveLength(9);
    expect(changes.every((c) => c.op === 'modify' && c.path.endsWith('.inode_total'))).toBe(true);
    expect(changes.every((c) => c.category === 'storage')).toBe(true);
    const root = changes.find((c) => c.path === 'facts.mounts[mount="/"].inode_total');
    expect(root).toMatchObject({ old: 37695928, new: 37661232 });
  });

  it('reports package version bumps as modify', () => {
    const before = { packages: { openssl: [{ name: 'openssl', arch: 'amd64', version: '3.0.1' }] } };
    const after = { packages: { openssl: [{ name: 'openssl', arch: 'amd64', version: '3.0.2' }] } };
    const changes = diffDocs(before, after);
    expect(changes).toEqual([
      expect.objectContaining({ op: 'modify', path: 'packages.openssl[arch="amd64"].version', category: 'packages' }),
    ]);
  });

  it('falls back to composite keys when arch is not unique (gpg-pubkey)', () => {
    const doc = {
      packages: {
        'gpg-pubkey': [
          { name: 'gpg-pubkey', arch: null, version: 'fd431d51', release: '4ae0493b' },
          { name: 'gpg-pubkey', arch: null, version: '5a6340b3', release: '6229229e' },
        ],
      },
    };
    const keys = [...flatten(doc).keys()];
    expect(keys[0]).toBe('packages.gpg-pubkey[arch="null",version="fd431d51"].name');
  });

  it('treats scalar lists as sets', () => {
    const changes = diffDocs(
      { facts: { all_ipv4_addresses: ['10.0.0.1', '10.0.0.2'] } },
      { facts: { all_ipv4_addresses: ['10.0.0.3', '10.0.0.1'] } },
    );
    expect(changes.map((c) => [c.op, c.path]).sort()).toEqual([
      ['add', 'facts.all_ipv4_addresses[="10.0.0.3"]'],
      ['remove', 'facts.all_ipv4_addresses[="10.0.0.2"]'],
    ]);
  });

  it('handles new and removed host files', () => {
    const doc = { facts: { kernel: '6.1', hostname: 'x' }, run_id: 'r1' };
    expect(summarize(diffDocs(null, doc)).ops).toEqual({ add: 2, remove: 0, modify: 0 });
    expect(summarize(diffDocs(doc, null)).ops).toEqual({ add: 0, remove: 2, modify: 0 });
  });

  it('ignores envelope keys that change every run', () => {
    expect(diffDocs({ run_id: 'a', collected_at: 't1', facts: {} }, { run_id: 'b', collected_at: 't2', facts: {} })).toEqual([]);
  });
});

describe('merged tree', () => {
  const before = flatten({ facts: { kernel: '6.1', mounts: [{ mount: '/', size: 1 }, { mount: '/boot', size: 2 }] } });
  const after = flatten({ facts: { kernel: '6.2', mounts: [{ mount: '/boot', size: 2 }, { mount: '/data', size: 9 }] } });
  const root = buildTree(after, before);

  it('rolls change counts up to ancestors', () => {
    const facts = findNode(root, ['facts'])!;
    expect(facts.counts).toEqual({ add: 2, remove: 2, modify: 1 });
    const mounts = childViews(findNode(root, ['facts', 'mounts'])!);
    expect(mounts.map((m) => [m.label, m.op])).toEqual([
      ['/boot', undefined],
      ['/data', 'add'],
      ['/', 'remove'],
    ]);
  });

  it('filters to changed children', () => {
    const kids = childViews(findNode(root, ['facts', 'mounts'])!, { changedOnly: true });
    expect(kids).toHaveLength(2);
  });

  it('reconstructs before/after values for a subtree', () => {
    const mounts = findNode(root, ['facts', 'mounts'])!;
    expect(nodeValue(mounts, 'after')).toEqual([{ mount: '/boot', size: 2 }, { mount: '/data', size: 9 }]);
    expect(nodeValue(mounts, 'before')).toEqual([{ mount: '/boot', size: 2 }, { mount: '/', size: 1 }]);
  });

  it('searches labels and values', () => {
    expect(searchTree(root, '6.2').map((h) => h.path)).toEqual(['facts.kernel']);
  });
});
