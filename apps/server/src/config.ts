import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  /** Remote store URL (managed bare clone). Ignored when repoPath is set. */
  repoUrl: string;
  /** Branch to track. For local repoPath, defaults to HEAD. */
  repoBranch: string;
  /** Use an existing local clone instead of managing one (dev mode). */
  repoPath?: string;
  dataDir: string;
  /** Hours between `git fetch` polls (fractions allowed, 0 disables). Default 6. */
  fetchIntervalHours: number;
  /** Cap on background history indexing: a commit count or a duration (e.g. 90d). Default 30 commits; `all` disables. */
  indexDepth?: { commits: number } | { days: number };
  gitToken?: string;
  port: number;
  host: string;
  staticDir: string;
  heatmapRuns: number;
}

const DEFAULT_INDEX_DEPTH = 30;

function parseDepth(v: string | undefined): Config['indexDepth'] {
  if (v === undefined || v.trim() === '') return { commits: DEFAULT_INDEX_DEPTH };
  if (/^(all|0)$/i.test(v.trim())) return undefined;
  const m = /^(\d+)\s*d$/i.exec(v.trim());
  if (m) return { days: Number(m[1]) };
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? { commits: n } : undefined;
}

const here = fileURLToPath(new URL('.', import.meta.url));

export function loadConfig(env = process.env): Config {
  // Relative paths resolve from where `npm` was invoked (repo root in dev), else cwd.
  const base = env.INIT_CWD ?? process.cwd();
  const repoPath = env.FACTOTUM_REPO_PATH ? resolve(base, env.FACTOTUM_REPO_PATH) : undefined;
  return {
    repoUrl: env.FACTOTUM_REPO_URL ?? 'https://github.com/zjleblanc/ansible-factotum-store.git',
    repoBranch: env.FACTOTUM_REPO_BRANCH ?? (repoPath ? 'HEAD' : 'main'),
    repoPath,
    dataDir: resolve(base, env.FACTOTUM_DATA_DIR ?? 'data'),
    fetchIntervalHours: Number(env.FACTOTUM_FETCH_INTERVAL ?? 6),
    indexDepth: parseDepth(env.FACTOTUM_INDEX_DEPTH),
    gitToken: env.GIT_TOKEN || undefined,
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? '0.0.0.0',
    staticDir: resolve(env.FACTOTUM_STATIC_DIR ?? resolve(here, '../../web/dist')),
    heatmapRuns: Number(env.FACTOTUM_HEATMAP_RUNS ?? 20),
  };
}
