import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../config.js';
import { CatFile } from './catfile.js';
import { git, type GitOptions } from './exec.js';
import { LOG_FORMAT, parseLog, type LogEntry } from './log.js';

/**
 * Access to the facts store.
 *
 * Managed mode: a *bare, blob-less partial clone* in `<dataDir>/store.git`.
 * The full commit graph is available immediately (cheap), while fact blobs are
 * fetched lazily / in batches only when the indexer or a request needs them.
 *
 * Dev mode (`FACTOTUM_REPO_PATH`): read an existing working clone in place.
 */
export class Repo {
  readonly dir: string;
  readonly managed: boolean;
  readonly ref: string;
  private readonly authConfig: Record<string, string>;
  readonly blobs: CatFile;

  constructor(private readonly cfg: Config) {
    this.managed = !cfg.repoPath;
    this.dir = cfg.repoPath ?? join(cfg.dataDir, 'store.git');
    this.ref = this.managed ? `refs/heads/${cfg.repoBranch}` : cfg.repoBranch;
    this.authConfig = cfg.gitToken
      ? {
          'http.extraHeader': `Authorization: Basic ${Buffer.from(`x-access-token:${cfg.gitToken}`).toString('base64')}`,
        }
      : {};
    this.blobs = new CatFile(this.dir, this.authConfig);
  }

  private opts(extra: Partial<GitOptions> = {}): GitOptions {
    return { cwd: this.dir, config: this.authConfig, ...extra };
  }

  async ensure(): Promise<void> {
    if (!this.managed) {
      if (!existsSync(this.dir)) throw new Error(`FACTOTUM_REPO_PATH does not exist: ${this.dir}`);
      return;
    }
    if (existsSync(join(this.dir, 'HEAD'))) return;
    mkdirSync(this.cfg.dataDir, { recursive: true });
    await git(
      { cwd: this.cfg.dataDir, config: this.authConfig },
      'clone',
      '--bare',
      '--filter=blob:none',
      '--single-branch',
      '--branch',
      this.cfg.repoBranch,
      this.cfg.repoUrl,
      this.dir,
    );
  }

  /** Fetch new commits (no blobs). No-op in dev mode. */
  async fetch(): Promise<void> {
    if (!this.managed) return;
    await git(
      this.opts(),
      'fetch',
      '--filter=blob:none',
      '--no-tags',
      '--prune',
      'origin',
      `+refs/heads/${this.cfg.repoBranch}:refs/heads/${this.cfg.repoBranch}`,
    );
  }

  async head(): Promise<string | null> {
    try {
      return (await git(this.opts(), 'rev-parse', '--verify', `${this.ref}^{commit}`)).trim();
    } catch {
      return null;
    }
  }

  async isAncestor(a: string, b: string): Promise<boolean> {
    try {
      await git(this.opts(), 'merge-base', '--is-ancestor', a, b);
      return true;
    } catch {
      return false;
    }
  }

  /** Commits touching facts/ or runs/ in `range` (e.g. `HEAD` or `a..b`), newest first. */
  async log(range: string): Promise<LogEntry[]> {
    const out = await git(
      this.opts(),
      'log',
      '--first-parent',
      '--diff-merges=first-parent',
      '--raw',
      '--no-abbrev',
      '--no-renames',
      `--format=${LOG_FORMAT}`,
      range,
      '--',
      'facts',
      'runs',
    );
    return parseLog(out);
  }

  /** Resolve the blob for a path at a commit, or null if absent. */
  async blobAt(sha: string, path: string): Promise<string | null> {
    try {
      return (await git(this.opts(), 'rev-parse', '--verify', '--quiet', `${sha}:${path}`)).trim() || null;
    } catch {
      return null;
    }
  }

  /**
   * Batch-fetch blobs missing from a partial clone in one round trip instead
   * of letting cat-file lazily fetch them one at a time. Best-effort.
   */
  async prefetch(oids: string[]): Promise<void> {
    if (!this.managed || oids.length === 0) return;
    let missing = oids;
    try {
      const check = await git(
        this.opts({ input: oids.join('\n') + '\n', env: { GIT_NO_LAZY_FETCH: '1' } }),
        'cat-file',
        '--batch-check',
      );
      missing = check
        .split('\n')
        .filter((l) => l.endsWith(' missing'))
        .map((l) => l.split(' ')[0]);
    } catch {
      /* older git: fall through and fetch all requested */
    }
    if (missing.length === 0) return;
    try {
      await git(
        this.opts({ input: missing.join('\n') + '\n' }),
        '-c',
        'fetch.negotiationAlgorithm=noop',
        'fetch',
        '--no-tags',
        '--no-write-fetch-head',
        '--recurse-submodules=no',
        '--filter=blob:none',
        '--stdin',
        'origin',
      );
    } catch {
      /* cat-file will lazy-fetch individually */
    }
  }
}
