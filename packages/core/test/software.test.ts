import { describe, expect, it } from 'vitest';
import { countStatuses, packageRows, serviceRows } from '../src/software.js';

describe('packageRows', () => {
  const before = {
    openssl: [{ version: '3.0.7', release: '24.el9', arch: 'x86_64', source: 'rpm' }],
    kernel: [{ version: '5.14.0', release: '427.el9', arch: 'x86_64' }],
    telnet: [{ version: '0.17', arch: 'x86_64' }],
  };
  const after = {
    openssl: [{ version: '3.0.7', release: '27.el9', arch: 'x86_64', source: 'rpm' }],
    // multi-version entries compare as a set, independent of order
    kernel: [{ version: '5.14.0', release: '503.el9', arch: 'x86_64' }, { version: '5.14.0', release: '427.el9', arch: 'x86_64' }],
    jq: [{ version: '1.6', epoch: '1', arch: 'x86_64' }],
  };

  it('classifies added, removed and changed packages', () => {
    const rows = packageRows(after, before);
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ['jq', 'added'],
      ['kernel', 'changed'],
      ['openssl', 'changed'],
      ['telnet', 'removed'],
    ]);
    expect(rows.find((r) => r.name === 'openssl')).toMatchObject({
      current: [{ version: '3.0.7-27.el9', arch: 'x86_64' }],
      previous: [{ version: '3.0.7-24.el9', arch: 'x86_64' }],
      source: 'rpm',
    });
    expect(rows.find((r) => r.name === 'jq')?.current[0].version).toBe('1:1.6');
    expect(countStatuses(rows)).toEqual({ added: 1, removed: 1, changed: 2, unchanged: 0 });
  });

  it('treats reordered versions as unchanged', () => {
    const a = { k: [{ version: '1', arch: 'x' }, { version: '2', arch: 'x' }] };
    const b = { k: [{ version: '2', arch: 'x' }, { version: '1', arch: 'x' }] };
    expect(packageRows(a, b)[0].status).toBe('unchanged');
  });

  it('lists the current revision only when not comparing', () => {
    const rows = packageRows(after, null);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.status === 'unchanged' && r.previous.length === 0)).toBe(true);
  });
});

describe('serviceRows', () => {
  it('compares state and status', () => {
    const rows = serviceRows(
      { sshd: { state: 'running', status: 'enabled', source: 'systemd' }, cups: { state: 'stopped', status: 'disabled' } },
      { sshd: { state: 'running', status: 'enabled' }, cups: { state: 'running', status: 'enabled' }, old: { state: 'running' } },
    );
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ['cups', 'changed'],
      ['old', 'removed'],
      ['sshd', 'unchanged'],
    ]);
    expect(rows[0]).toMatchObject({ current: { state: 'stopped', status: 'disabled' }, previous: { state: 'running', status: 'enabled' } });
  });
});
