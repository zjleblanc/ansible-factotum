import { describe, expect, it } from 'vitest';
import { factFile, metaFile, runFile } from '../src/git/log.js';

describe('store path parsing', () => {
  it('parses scoped fact files', () => {
    expect(factFile('facts/autodotes/autodotes_lab/m-ocp.static.yml')).toEqual({
      org: 'autodotes',
      inventory: 'autodotes_lab',
      host: 'm-ocp',
      kind: 'static',
    });
    expect(factFile('facts/a/b/h.dynamic.yaml')?.kind).toBe('dynamic');
  });
  it('maps legacy flat files to the placeholder scope', () => {
    expect(factFile('facts/atx.static.yml')).toEqual({ org: '_', inventory: '_', host: 'atx', kind: 'static' });
    expect(runFile('runs/20261208T222909Z-job19378.json')).toEqual({ org: '_', inventory: '_', runId: '20261208T222909Z-job19378' });
  });
  it('parses scoped runs and meta files', () => {
    expect(runFile('runs/acme/prod/r1.json')).toEqual({ org: 'acme', inventory: 'prod', runId: 'r1' });
    expect(metaFile('facts/acme/prod/_meta.yml')).toEqual({ org: 'acme', inventory: 'prod' });
    expect(factFile('facts/acme/prod/_meta.yml')).toBeNull();
  });
  it('ignores other depths', () => {
    expect(factFile('facts/acme/h.static.yml')).toBeNull();
    expect(factFile('facts/a/b/c/h.static.yml')).toBeNull();
    expect(runFile('runs/a/r1.json')).toBeNull();
    expect(metaFile('facts/_meta.yml')).toBeNull();
  });
});
