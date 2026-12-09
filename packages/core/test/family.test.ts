import { describe, expect, it } from 'vitest';
import { factFamily } from '../src/family.js';

describe('factFamily', () => {
  it('folds list items into a wildcard and keeps the changed attribute', () => {
    expect(factFamily('facts.mounts[mount="/var/lib/kubelet/pods/x"].inode_total', 'storage')).toEqual({
      key: 'facts.mounts[*].inode_total',
      member: '/var/lib/kubelet/pods/x',
    });
  });
  it('folds set members', () => {
    expect(factFamily('facts.all_ipv6_addresses[="fe80::1"]', 'network')).toEqual({ key: 'facts.all_ipv6_addresses[*]', member: 'fe80::1' });
  });
  it('folds every field of an interface into one family', () => {
    expect(factFamily('facts.f40a8fb2bc291d8.features.esp_hw_offload', 'network')).toEqual({ key: 'facts.<interface>', member: 'f40a8fb2bc291d8' });
    expect(factFamily('facts["9f039711aeb4e7f"].ipv6[address="fe80::1"].scope', 'network').key).toBe('facts.<interface>');
  });
  it('keeps known network facts as themselves', () => {
    expect(factFamily('facts.default_ipv4.address', 'network').key).toBe('facts.default_ipv4.address');
  });
  it('groups packages and services by name', () => {
    expect(factFamily('packages.openssl.version', 'packages').key).toBe('packages.openssl');
    expect(factFamily('services["sshd.service"].state', 'services').key).toBe('services["sshd.service"]');
  });
  it('caps plain nesting depth', () => {
    expect(factFamily('facts.lvm.lvs.root.size_g', 'storage').key).toBe('facts.lvm.lvs');
    expect(factFamily('facts.kernel', 'os').key).toBe('facts.kernel');
  });
});
