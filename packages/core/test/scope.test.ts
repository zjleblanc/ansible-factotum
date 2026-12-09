import { describe, expect, it } from 'vitest';
import { hostKey, parseHostKey, sameHost, scopeKey } from '../src/scope.js';

describe('scope keys', () => {
  it('round-trips host keys', () => {
    const ref = { org: 'autodotes', inventory: 'autodotes_lab', host: 'm-ocp' };
    expect(hostKey(ref)).toBe('autodotes/autodotes_lab/m-ocp');
    expect(parseHostKey(hostKey(ref))).toEqual(ref);
    expect(scopeKey(ref)).toBe('autodotes/autodotes_lab');
  });
  it('round-trips the legacy placeholder scope', () => {
    const ref = { org: '_', inventory: '_', host: 'atx' };
    expect(parseHostKey(hostKey(ref))).toEqual(ref);
  });
  it('rejects malformed keys', () => {
    expect(parseHostKey('atx')).toBeNull();
    expect(parseHostKey('a/b/')).toBeNull();
    expect(parseHostKey('a/b/c/d')).toBeNull();
  });
  it('distinguishes same host name in different inventories', () => {
    expect(sameHost({ org: 'a', inventory: 'x', host: 'h' }, { org: 'a', inventory: 'y', host: 'h' })).toBe(false);
  });
});
