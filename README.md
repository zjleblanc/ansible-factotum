<p align="center">
  <img src="apps/web/public/factotum.png" alt="Factotum icon" width="96" height="96" />
</p>

# ansible-factotum

A lightweight web UI for the inventory facts that Ansible commits to an
[`ansible-factotum-store`](https://github.com/zjleblanc/ansible-factotum-store) git repo.
It shows the current state of every host, drift in static facts, and an accurate,
commit-backed history. You can explore it down to any individual fact.

![Factotum dashboard: KPIs, drift heatmap of hosts × commits, and drift by category](.attachments/readme_cover_photo.png)

- **Overview dashboard.** KPIs, a drift heatmap (hosts × commits), drift by category, hosts changed per run, the most-drifting facts, run notes, and a current-state host table.
- **Inventory explorer.** An inventory → host → static/dynamic → fact tree that loads lazily. Change badges (+ added, − removed, ✎ modified) roll up to every ancestor. Includes search and a detail pane.
- **Host detail.** Tabs for Changes (a diff between any two revisions), Facts (the fact tree), Packages and Services (searchable tables of current vs. previous versions and states, filterable to what changed), Metrics (sparklines of dynamic metrics) and History. The At / Compared to pickers apply to the first four.
- **Runs & history.** Paginated run history, with per-host static and dynamic diffs for each run.
- **Fact lens.** One fact path across every host. It flags hosts that differ from the majority and shows when each host changed.

The stack is React 19, PatternFly 6 (including PatternFly charts), lucide icons and Red Hat brand typography. Teal is the primary color. Dark mode is the default; you can switch to light or match the system.

## The store format

Data is scoped by AAP **Organization → Inventory**. In AAP a job template belongs to one
organization and uses one inventory, so each run writes to exactly one scope. The directory names are snake_cased real names:

```
facts/<org>/<inventory>/_meta.yml          # real Organization/Inventory names + AAP ids
facts/<org>/<inventory>/<host>.static.yml  # hardware/OS/network/packages/services — changes here = drift
facts/<org>/<inventory>/<host>.dynamic.yml # load, memory, mount usage, uptime — current state, changes every run
runs/<org>/<inventory>/<run_id>.json       # run summary: attempted/successful/changed/failed hosts, notes
```

Each collection run is one commit. A host is identified by `(org, inventory, host)`, because the same hostname can
appear in several inventories. Run ids are also unique only within their inventory.

The path is the source of truth for scope; fact documents don't repeat it. When a file moves between scopes and
its content doesn't change (same blob), the indexer treats it as a **move**, not drift, and keeps the history. That's
how the original flat layout (`facts/<host>.*.yml`) migrated into `autodotes/autodotes_lab` without losing history.
It also means you can fix a scope by `git mv`-ing its directory. Flat files that were never moved appear under an
"Unscoped (legacy)" placeholder scope (`_`/`_`).

### Scopes and access control

Every view has a two-level filter (masthead: Organization, then Inventory), carried in the URL as `?org=&inv=`.
On the server, every query over host or run data goes through one resolver (`apps/server/src/scope.ts`):

- `allowedScopes()` returns the scopes the caller may see. Today that is all of them.
- List endpoints intersect that with the `org`/`inventory` filter.
- Host and run endpoints are addressed as `/:org/:inventory/...` and answer **404** for scopes outside it.

No endpoint takes a raw blob or file path. To add RBAC later, make `allowedScopes()` consult the authenticated
principal. Because each scope owns its `facts/<org>/<inventory>/` and `runs/<org>/<inventory>/` prefixes, the store
can also be split per org (separate repos, sparse checkouts) without changing the format.

## Collecting facts

[`collector/`](collector/README.md) holds the reference collector: an Ansible playbook that gathers
facts, normalizes them into the static/dynamic split above, writes the run log and pushes one (optionally
GPG-signed) commit per run. It is what feeds the demo store, and the starting point for deploying factotum
against your own inventory, from the CLI or as an AAP job template. The app only reads git, so any
collector that writes this layout works.

What it stores is configurable per run, group or host: exclusions, which facts count as drift (static) or
state (dynamic), and whether package and service facts are collected. See
[Configuring what is collected](collector/README.md#configuring-what-is-collected). The defaults reproduce the
reference behaviour.

## Normalized data model

The UI never diffs YAML line by line. `packages/core` turns each fact document into canonical leaf paths:

```
facts.mounts[mount="/boot"].size_total
packages.openssl[arch="amd64"].version
services["sshd.service"].state
facts.all_ipv4_addresses[="10.0.0.5"]
```

List items are keyed by **identity** (mount path, package arch, IPv6 address, and so on) using rules in
`packages/core/src/keys.ts`. When a key isn't unique, it falls back to composite keys. Lists of scalars are treated as sets.
So reordered lists produce **no** false drift. For example, line-based git diff of store commit `d6a3d53` shows
dozens of changed lines in `m-ocp`'s mounts, but normalized it is exactly 9 real `inode_total` changes.
`npm test` checks this.

Every change is categorized as hardware, network, storage, OS, packages, services, security, runtime or other.

## Architecture & load strategy

```
browser ── /api (JSON, gzip, SSE) ──► Node (Hono) ──► SQLite index (derived, rebuildable)
                                              └──► git CLI ──► bare, blob-less partial clone of the store
```

The design goals are a fast first paint, a simple deployment, and deep history only when someone asks for it.

| Tier | When | What | Cost |
|---|---|---|---|
| **0 — graph** | boot / every fetch | `git log --raw` → `commits`, `host_revs` (which blob each host file had at each commit) and `runs` | No fact blobs are read. The commit graph comes from a `--filter=blob:none` clone. Drift *events* (a static blob changed) are known for **all** history immediately. |
| **1 — latest** | right after each sync | Diffs HEAD against HEAD~1 for every host file that changed | The dashboard and host pages open warm. |
| **2 — history** | in the background, newest → oldest | Normalized diffs into `changes`, `change_summary` and `metrics` | Only files whose blob changed are diffed, and blobs are batch-prefetched per 25 commits. `FACTOTUM_INDEX_DEPTH` caps this (default `30` commits; also `90d` or `all`). |
| **on demand** | user asks | Any compare (`/api/diff?from&to`), *Search full history* on a fact, older pages | Results are cached by blob pair, which is content-addressed, so the cache never goes stale. |

Other details:
- The client fetches small payloads. The overview is about 10 KB (about 2 KB gzipped). Fact trees load **one level at a time**, so a 3,000-entry `packages` map is only sent if someone expands it.
- Anything pinned to a full sha is served with `Cache-Control: immutable`. HEAD-relative views revalidate. TanStack Query caches responses on the client.
- **Live updates.** `/api/events` (SSE) pushes index progress, plus a `head` event when new commits land, which tells the UI to refetch.
- The index (`data/index.db`) is purely derived. Delete it and it rebuilds from git.

## Development

Requires Node ≥ 24 (for the built-in `node:sqlite`) and git.

```sh
npm install
cp .env.example .env        # points at ../ansible-factotum-store by default
npm run dev                 # server :8080 (watch) + Vite :5173 (proxying /api)
npm test                    # core normalization/diff tests
npm run build && npm start  # production build: one process serves API + SPA on :8080
```

Without `FACTOTUM_REPO_PATH`, the server manages its own partial clone of `FACTOTUM_REPO_URL` under `FACTOTUM_DATA_DIR`.

| Variable | Default | Purpose |
|---|---|---|
| `FACTOTUM_REPO_URL` | `zjleblanc/ansible-factotum-store` | Remote to clone (managed mode) |
| `FACTOTUM_REPO_BRANCH` | `main` (`HEAD` with a local path) | Ref to track |
| `FACTOTUM_REPO_PATH` | — | Use an existing local clone, without cloning or fetching (dev) |
| `FACTOTUM_DATA_DIR` | `./data` | Clone + SQLite index |
| `FACTOTUM_FETCH_INTERVAL` | `6` | Hours between fetches (fractions allowed; `0` = only `POST /api/refresh`, e.g. as a webhook from the collection job) |
| `FACTOTUM_INDEX_DEPTH` | `30` | Commits indexed eagerly in the background (or `90d`; `all` = everything). Older history is indexed on demand |
| `GIT_TOKEN` | — | Token for private stores (required for the default store), sent as a per-command auth header and never persisted |
| `PORT` | `8080` | HTTP port |

## API

`GET /api/scopes` (Organization → Inventory tree) · `/api/overview` · `/api/hosts` · `/api/runs?cursor` · `/api/facts/compare?path`
(each of these accepts `org` and `inventory` filters) ·
`/api/hosts/:org/:inventory/:host/history?kind&cursor&drift` ·
`/api/hosts/:org/:inventory/:host/tree?kind&at&compare&path&changedOnly&values` · `/api/hosts/:org/:inventory/:host/search?q` ·
`/api/hosts/:org/:inventory/:host/metrics` · `/api/hosts/:org/:inventory/:host/software?type=packages|services&at&compare` · `/api/runs/:org/:inventory/:runId` ·
`/api/diff?org&inventory&host&kind&from&to` · `/api/facts/path-history?org&inventory&host&path&deep` · `/api/index/status` ·
`POST /api/refresh` (use it as a webhook from the collection job) · `GET /api/events` (SSE) · `/healthz` · `/readyz`.

Revisions accept `HEAD`, `HEAD~N`, a full sha, or a sha prefix. For `compare`, you can also use `prev`, `lastchange` or `none`.

## Container image & releases

Published images live at **`ghcr.io/zjleblanc/ansible-factotum`**. Each one is a multi-arch manifest for
`linux/amd64` and `linux/arm64`, with SBOM and build provenance attached.

| Tag | Points at |
|---|---|
| `X.Y.Z` | One release. Pin this in deployments |
| `X.Y` | Latest patch of a minor release |
| `X` | Latest release of a major version (published from `1.0.0` on) |
| `latest` | Newest non-prerelease release |
| `edge` | Tip of `main` |
| `sha-<short>` | A specific `main` commit |

Prereleases (`vX.Y.Z-rc.N`) publish only their exact version and never move `latest`.

Verify an image was built by this repo's workflow:

```sh
gh attestation verify oci://ghcr.io/zjleblanc/ansible-factotum:X.Y.Z --owner zjleblanc
```

### What triggers a build

The [Publish image](.github/workflows/publish-image.yml) workflow runs typecheck and tests, then builds:

- **Push to `main`** that changes an image input: `apps/`, `packages/`, the root `package*.json`,
  `tsconfig.base.json`, `Containerfile`, the ignore files, or the workflow itself. Publishes `edge` and `sha-<short>`.
  Changes to `collector/`, `deploy/` or docs don't build.
- **Tag `vX.Y.Z`**: always builds, publishes the semver tags, and creates a GitHub Release whose notes come from the commits.
  The run fails if the tag doesn't match the version in the workspace `package.json` files.
- **Pull request** that touches an image input: builds for amd64 only, to catch breakage. Nothing is pushed.
- **Manual** run from the Actions tab (`workflow_dispatch`).

### Cutting a release

Versions follow [semver](https://semver.org), and commits follow [Conventional Commits](https://www.conventionalcommits.org)
(enforced by the commit-msg hook in `.pre-commit-config.yaml`). Choose the bump from the commits since the last tag:

- **Major**: a breaking change (`feat!:` or a `BREAKING CHANGE:` footer). While on `0.x`, bump the minor instead.
- **Minor**: `feat:`.
- **Patch**: only `fix:`, `perf:` and the like.

```sh
npm run release -- 0.2.0 --dry-run   # preview the version bump and changelog section
npm run release -- 0.2.0             # bump versions, prepend CHANGELOG.md, commit, tag v0.2.0
git push --follow-tags origin main   # the tag push publishes the image and the GitHub Release
```

`scripts/release.mjs` checks that you're on `main`, in sync with `origin/main`, with a clean tree, and that the version
goes up. It refuses if there's nothing to release. It never pushes. The changelog section comes from
[git-cliff](https://git-cliff.org) (`cliff.toml`); entries dated before versioning stay below it as history.
The first release uses `npm run release -- 0.1.0 --initial`, because `0.1.0` is already the version in `package.json`.

### GitHub secrets and settings

**No repository secrets are required.** The workflow uses the built-in `GITHUB_TOKEN` and sets
explicit `permissions` on each job:

- `packages: write`: push to GHCR.
- `id-token: write` and `attestations: write`: provenance.
- `contents: write`: only in the release job, to create the GitHub Release.

The repository's default workflow permission can stay at *read*. One-time settings:

- **Package visibility:** GHCR creates the package as private on the first publish. Under *Your profile → Packages →
  ansible-factotum → Package settings*, set visibility to **Public**, so clusters can pull without a pull secret.
  Otherwise, create a pull secret with a `read:packages` token.
- **Pre-existing package:** if `ghcr.io/zjleblanc/ansible-factotum` existed before this workflow, give this repository
  **Write** access under that package's *Manage Actions access*.
- **Tag protection:** if you later protect `v*` tags with a ruleset, allow your account to create them.

### Moving to release-please later

The manual-tag flow is designed to be swapped for [release-please](https://github.com/googleapis/release-please),
which keeps an open release PR and tags when you merge it:

1. Add `release-please-config.json` and `.release-please-manifest.json`, with the `node-workspace` plugin for the
   three packages, plus a workflow running `googleapis/release-please-action`.
2. Retire `scripts/release.mjs` and `cliff.toml`. release-please writes the version bumps and `CHANGELOG.md` itself.
3. Keep `publish-image.yml`. It already builds on `v*` tags, with one catch: tags created with the default
   `GITHUB_TOKEN` don't trigger other workflows. Either give release-please a GitHub App token or a fine-grained
   PAT (`contents` and `pull-requests` write), stored as a secret such as `RELEASE_PLEASE_TOKEN`, or call this
   workflow from the release workflow with `workflow_call`.

## Deploying to MicroShift

```sh
# set the image tag (pin a release, e.g. 0.2.0) and route host in deploy/overlays/microshift/kustomization.yaml
oc apply -k deploy/overlays/microshift
# or build your own image: podman build -f Containerfile -t <registry>/factotum:<tag> .
# private store:
oc -n factotum create secret generic factotum-git --from-literal=GIT_TOKEN=...
```

The image is a UBI9 Node 24 minimal image with `git-core`. It runs as an arbitrary non-root UID with a read-only root filesystem. State lives on one RWO PVC (TopoLVM on MicroShift), so the Deployment runs a single replica with the `Recreate` strategy. The first boot performs the blob-less clone, which the startup probe allows time for.

## Design notes

- **Brand.** `apps/web/src/theme/brand.css` maps PatternFly's brand and link tokens to Red Hat teal (PatternFly ships the exact scale as `--pf-t--color--teal--*`). Red Hat Display, Text and Mono come bundled with PatternFly.
- **Secondary accent: Red Hat purple.** It complements teal, it's the other cool secondary in Red Hat's expressive palette, and PatternFly already uses it for "info". Teal marks current state and primary actions. Purple (`--fx-accent`: purple-50 on light at 7.1:1, purple-30 on dark at 6.7:1) marks the **comparison baseline and history**:
  - the "Compared to" revision picker and baseline revision chips (`RevChip`, beside the teal "viewing" chip),
  - "Before" panes,
  - secondary buttons such as *Load older* and *Search full history*,
  - info labels such as *new host*, the new-host heatmap marker, and the history-indexing progress bar.

  Status colors stay reserved: green for success, red/danger for failures and removals, yellow for caution and modifications.
- **Color scheme.** `<meta name="color-scheme">` is the source of truth. CSS maps it back with `:has()` so `light-dark()` follows it. An inline script prevents a flash of the wrong theme, and changes sync across tabs. The default is dark; you can choose Light or Match system.
- **Data visualization.** Charts use `@patternfly/react-charts` (Victory). `patternfly-charts.css` supplies the chart tokens, so axes, grids and tooltips follow light and dark mode. The heatmap is a PatternFly-styled CSS grid with PatternFly tooltips, because PatternFly charts has no heatmap. One teal series uses teal-60 in light mode (5.3:1 contrast) and teal-40 in dark mode (7.5:1). Drift magnitude uses a sequential teal ramp: teal 40→80 on light, teal 60→20 on dark. Both ramps pass the ordinal checks: monotone lightness, step gaps of at least 0.06, and a light end of at least 2:1 against the surface. Change types reuse PatternFly status colors and always come with an icon and label. Every chart has a hover tooltip and a "View as table" alternative, since Victory charts are not keyboard-navigable.
- **Modern web.** The UI uses view transitions for routes and theme changes, `content-visibility` for long diff lists and trees, container-query-ready cards, `:focus-visible`, `prefers-reduced-motion`, `forced-colors`, and `toSorted`/`toReversed`. `npx modern-web-guidance legacy-scan apps/web/src` reports 0 findings.
