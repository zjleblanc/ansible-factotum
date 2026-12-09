import { execFile, spawn } from 'node:child_process';

export interface GitOptions {
  cwd: string;
  /** Extra `-c key=value` config applied to this invocation only (e.g. auth header). */
  config?: Record<string, string>;
  input?: string;
  env?: NodeJS.ProcessEnv;
}

function args(opts: GitOptions, rest: string[]): string[] {
  const c = Object.entries(opts.config ?? {}).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
  return [...c, ...rest];
}

const baseEnv = (extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C',
  ...extra,
});

/** Run git and return stdout. Rejects with stderr on non-zero exit. */
export function git(opts: GitOptions, ...rest: string[]): Promise<string> {
  if (opts.input !== undefined) return gitWithInput(opts, rest);
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args(opts, rest),
      { cwd: opts.cwd, env: baseEnv(opts.env), maxBuffer: 512 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`git ${rest[0]} failed: ${stderr.trim() || err.message}`));
        else resolve(stdout);
      },
    );
  });
}

function gitWithInput(opts: GitOptions, rest: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn('git', args(opts, rest), { cwd: opts.cwd, env: baseEnv(opts.env) });
    let out = '';
    let err = '';
    p.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    p.stderr.setEncoding('utf8').on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`git ${rest[0]} failed: ${err.trim()}`))));
    p.stdin.end(opts.input);
  });
}
