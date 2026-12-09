#!/usr/bin/env node
/**
 * Cut a release: bump workspace versions, prepend the changelog section, commit and tag.
 * Pushing the tag is what publishes the container image (.github/workflows/publish-image.yml).
 *
 *   npm run release -- 0.2.0             # bump, changelog, commit "chore(release): v0.2.0", tag v0.2.0
 *   npm run release -- 0.2.0 --dry-run   # show what would change, write nothing
 *   npm run release -- 0.1.0 --initial   # first release: allow the version already in package.json
 *
 * Never pushes. Finish with: git push --follow-tags origin main
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const WORKSPACES = ['packages/core', 'apps/server', 'apps/web'];
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/;

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const initial = args.includes('--initial');
const version = args.find((a) => !a.startsWith('--'))?.replace(/^v/, '');
const tag = `v${version}`;

const die = (msg) => {
  console.error(`release: ${msg}`);
  process.exit(1);
};
const run = (cmd, cmdArgs, opts = {}) => (execFileSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', ...opts }) ?? '').trim();
const git = (...a) => run('git', a);
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

/** -1 / 0 / 1. Prerelease sorts below its release; prerelease ids compare as strings. */
function compare(a, b) {
  const pa = SEMVER.exec(a);
  const pb = SEMVER.exec(b);
  for (let i = 1; i <= 3; i++) if (+pa[i] !== +pb[i]) return +pa[i] < +pb[i] ? -1 : 1;
  if (pa[4] === pb[4]) return 0;
  if (!pa[4]) return 1;
  if (!pb[4]) return -1;
  return pa[4] < pb[4] ? -1 : 1;
}

if (!version || !SEMVER.test(version)) die('usage: npm run release -- <X.Y.Z[-pre]> [--dry-run] [--initial]');

// ---- preconditions -------------------------------------------------------------------------
const current = readJson('packages/core/package.json').version;
for (const ws of WORKSPACES) {
  const v = readJson(`${ws}/package.json`).version;
  if (v !== current) die(`${ws}/package.json is at ${v}, expected ${current} like packages/core`);
}
const cmp = compare(version, current);
if (initial ? cmp < 0 : cmp <= 0) die(`${version} must be greater than the current ${current}${initial ? '' : ' (use --initial for the first release)'}`);
if (git('tag', '--list', tag)) die(`tag ${tag} already exists`);

// Repository state. A dry run reports these as warnings so you can preview before pushing.
const problems = [];
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') problems.push(`releases are cut from main (on ${branch})`);
if (git('status', '--porcelain')) problems.push('working tree is not clean');
try {
  git('fetch', '--quiet', 'origin', 'main');
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) problems.push('main is not in sync with origin/main (pull or push first)');
} catch {
  problems.push('could not fetch origin/main');
}
if (problems.length && !dryRun) die(problems.join('; '));

// ---- changelog section ---------------------------------------------------------------------
const section = run('npx', ['--no-install', 'git-cliff', '--unreleased', '--tag', tag, '--strip', 'header'], {
  stdio: ['ignore', 'pipe', 'ignore'],
});
if (!section.includes('### ')) die(`no releasable commits (feat/fix/perf/refactor/docs) since the last tag`);

console.log(`Release ${current} → ${version} (${tag})\n`);
for (const ws of WORKSPACES) console.log(`  ${ws}/package.json  version ${version}`);
console.log(`  apps/server/package.json  "@factotum/core": "${version}"`);
console.log(`  package-lock.json, CHANGELOG.md\n`);
console.log(section, '\n');
if (dryRun) {
  for (const p of problems) console.log(`warning: ${p}`);
  console.log('Dry run: nothing written.');
  process.exit(0);
}

// ---- write ---------------------------------------------------------------------------------
// Targeted text edits keep each package.json's hand formatting intact.
for (const ws of WORKSPACES) {
  const file = join(ROOT, ws, 'package.json');
  const text = readFileSync(file, 'utf8')
    .replace(/("version":\s*)"[^"]*"/, `$1"${version}"`)
    .replace(/("@factotum\/core":\s*)"[^"]*"/g, `$1"${version}"`);
  writeFileSync(file, text);
  if (readJson(`${ws}/package.json`).version !== version) die(`could not set the version in ${ws}/package.json`);
}
run('npm', ['install', '--package-lock-only', '--no-audit', '--no-fund', '--ignore-scripts'], { stdio: 'inherit' });

const changelogPath = join(ROOT, 'CHANGELOG.md');
const changelog = readFileSync(changelogPath, 'utf8');
const heading = '# Changelog\n';
const body = changelog.startsWith(heading) ? changelog.slice(heading.length).replace(/^\n+/, '') : changelog;
writeFileSync(changelogPath, `${heading}\n${section}\n\n${body}`);

git('add', 'package-lock.json', 'CHANGELOG.md', ...WORKSPACES.map((ws) => `${ws}/package.json`));
git('commit', '--quiet', '-m', `chore(release): ${tag}`);
git('tag', '--annotate', tag, '-m', `Release ${tag}`);

console.log(`Committed and tagged ${tag}. Review with \`git show ${tag}\`, then publish:\n\n  git push --follow-tags origin main\n`);
