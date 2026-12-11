# Changelog

## [0.0.3](https://github.com/zjleblanc/ansible-factotum/releases/tag/v0.0.3) — 2026-12-09

### Fixes
- Clarify package and service change marks with +/- and AA-safe colors ([f1a752c](https://github.com/zjleblanc/ansible-factotum/commit/f1a752cde35aba878a071345eb2abe09c7bd00b2))

## [0.0.2](https://github.com/zjleblanc/ansible-factotum/releases/tag/v0.0.2) — 2026-12-09

### Features
- Add package and service comparison tables on host detail ([6fbf52e](https://github.com/zjleblanc/ansible-factotum/commit/6fbf52edecca3e61d903d9aae0471ac2cd4eeca6))

## [0.0.1](https://github.com/zjleblanc/ansible-factotum/releases/tag/v0.0.1) — 2026-12-09

### Features
- Introduce ansible-factotum UI and index for estate fact drift ([055a5cb](https://github.com/zjleblanc/ansible-factotum/commit/055a5cba548c5eb071ceb5e56b91fd304cf99881))
- Scope store by Organization and Inventory and add reference collector ([78f71d2](https://github.com/zjleblanc/ansible-factotum/commit/78f71d24a7d4645d79f1964d6568ec6a91209873))
- Rank dashboard drift by fact family and surface last-run notes on hosts ([30a9b13](https://github.com/zjleblanc/ansible-factotum/commit/30a9b13dd6559c93481410003082bed6f99b90f2))
- Make collector exclusions and static/dynamic split configurable per host ([889cc14](https://github.com/zjleblanc/ansible-factotum/commit/889cc14127e404347817eb76b34a1300b35e54cd))
- Publish multi-arch GHCR images and automate versioned releases ([313358c](https://github.com/zjleblanc/ansible-factotum/commit/313358cdb3fda9e1b2a111dfb69471e6b9fccbe4))

### Fixes
- Build core before running test and typecheck ([3029487](https://github.com/zjleblanc/ansible-factotum/commit/3029487399086b4be443adcd9c22e6a504acc9a0))

## 2026-12-11 — Redesign host Current / Previous revision pickers

### Added
- `GET /api/hosts/:org/:inventory/:host/commits` and `/resolve`: paged commit choices (and resolved SHAs) for the host page pickers, with difference counts against the chosen Current revision (fact diffs or package/service row counts)
- `--fx-current` / `--fx-previous` tokens and a CLAUDE.md rule: comparison-side UI (pickers, menus, chips, columns) uses teal for Current and purple for Previous; green/red +/- marks stay separate

### Changed
- Host detail: rename At / Compared to → Current / Previous; default Previous is last different state (`lastchange` / "Most recent drift"); changing Current resets Previous to that default
- Revision pickers: searchable commit menus with ±N differences from Current, optional "host changed" filter on Previous, and role-colored toggles/menus
- Diff API `from` accepts the same symbolic choices as host `compare` (`prev`, `lastchange`, `none`, or a revision); shared `resolveCompare` and `diffBlobs`
- Changes tab: static/dynamic toggle lives in the DiffList filter row; op badges are toggles (muted when hidden)
- Software tables: always send the compare value; label the baseline column "Baseline"

## 2026-12-09 — Clarify package and service change marks

### Changed
- Package and service tables: replace op icons with right-aligned +/− marks in the name cell; color current values green and previous values red using AA-safe `--fx-add-text` / `--fx-remove-text` tokens
- Update the Factotum logo (`factotum.png`)

## 2026-12-09 — Add package and service comparison tables on host detail

### Added
- Host detail Packages and Services tabs: searchable tables of current vs. previous versions and states, filterable to what changed, driven by the same At / Compared to pickers as Changes and Facts
- `GET /api/hosts/:org/:inventory/:host/software?type=packages|services&at&compare` and shared `@factotum/core` row builders (`packageRows` / `serviceRows`) with tests

### Changed
- Host detail: rename Fact tree → Facts; move History after Metrics; hide the static/dynamic toggle on package and service tabs (static facts only)
- Masthead: drop the tagline and size the brand column so the logo no longer overflows onto the scope filters
- Dashboard KPI: label “Hosts with Drift” and drop the oversized hero value

## 2026-12-09 — Build core before test and typecheck

### Changed
- Root `test` and `typecheck` scripts build `@factotum/core` first so server and web always consume a current `dist/`

## 2026-12-09 — Publish multi-arch images and automate releases

### Added
- GitHub Actions workflow that builds and publishes `ghcr.io/zjleblanc/ansible-factotum` for `linux/amd64` and `linux/arm64`, with SBOM and build provenance
- Image tags: semver (`X.Y.Z`, `X.Y`, `X` from 1.0.0), `latest`, `edge`, and `sha-<short>`; prereleases publish only their exact version
- `npm run release` (`scripts/release.mjs` + git-cliff/`cliff.toml`) to bump workspace versions, prepend `CHANGELOG.md`, commit, and tag — never pushes
- README section covering image tags, build triggers, cutting a release, and GHCR settings

### Changed
- Containerfile build stage uses `--platform=$BUILDPLATFORM` so multi-arch builds compile JS once
- MicroShift overlay default image is `ghcr.io/zjleblanc/ansible-factotum:latest`

## 2026-12-09 — Configurable collector exclusions and static/dynamic split

### Added
- Collector settings, all optional and read per host (extra vars, AAP inventory/group/host variables, `group_vars`/`host_vars`):
  - `factotum_exclude_facts`: paths that are never stored
  - `factotum_dynamic_facts_extra` / `factotum_static_facts`: add to or remove from the built-in dynamic list
  - `factotum_collect_packages` / `factotum_collect_services`: skip package or service collection
  - `factotum_package_manager`: the `package_facts` manager
- Exclusion paths can remove matching items from lists of strings (e.g. `interfaces.veth*`, `all_ipv6_addresses.fe80:*`)
- Collector README section "Configuring what is collected"

### Changed
- `mounts.*.inode_total` is now a dynamic fact: filesystems that allocate inodes on demand grow it with usage. Set `factotum_static_facts: [mounts.*.inode_total]` to keep it as drift
- `factotum_dynamic_facts`, `factotum_identity_keys` and `factotum_sort_lists` keep their meaning and extra-var overrides, but are no longer play vars, so inventory variables can set them too

## 2026-12-09 — Rank dashboard drift by fact family

### Changed
- Dashboard: "Most-Drifting Facts" groups leaf paths into fact families, with spread, an activity strip, a pattern tag and the latest change
- Run notes moved from the dashboard to the host page

## 2026-12-08 — Scope store and UI by Organization → Inventory

### Added
- Store layout `facts/<org>/<inventory>/…` and `runs/<org>/<inventory>/…` with a `_meta.yml` mapping the snake_cased directories back to the real AAP names and ids
- Collector: `factotum_organization` extra var (AAP does not inject it); inventory comes from `awx_inventory_name`/`awx_inventory_id`. An existing inventory directory is reused by AAP inventory id, so renames keep their history
- Global Organization → Inventory filter in the masthead, applied to every view and kept in the URL (`?org=&inv=`); inventory labels on hosts and runs when a view spans inventories
- `GET /api/scopes`; host and run endpoints addressed as `/:org/:inventory/…`
- Server request scoping in one module (`scope.ts`), designed as the hook for future RBAC; out-of-scope requests answer 404
- Server vitest suite covering path parsing, the flat → scoped migration and same-named hosts and run ids in different inventories

### Changed
- The indexer treats a same-blob file move between scopes as a move, not drift, so host history continues across the migration
- Per-inventory "last run" semantics: failures, drift totals and run notes use each inventory's latest run
- `INDEX_VERSION` 2; derived tables are dropped and rebuilt on version change

## 2026-12-08 — Add reference fact collector

### Added
- `collector/`: the factotum collector playbook (moved from ansible-autodotes) with its normalization filters, an example inventory and AAP credential setup docs
- `.ansible-lint` (moderate profile) scoped to the collector

### Changed
- Exclude `collector/` from container images (`.dockerignore` / `.containerignore`); the app only reads the store

## 2026-12-08 — Introduce ansible-factotum UI and index

### Added
- npm workspaces monorepo with `@factotum/core`, Hono API (`apps/server`), and React 19 + PatternFly 6 web UI (`apps/web`)
- Identity-aware fact normalization and diffing so list reorder does not produce false drift
- Tiered SQLite indexer over a blob-less partial clone of the ansible-factotum-store git repo
- Overview dashboard with KPIs, drift heatmap, category breakdowns, and current-state host table
- Estate explorer, host detail with revision compare, run history, and cross-host fact lens
- Live SSE updates for index progress and new HEAD commits
- Containerfile, Kustomize deploy overlays, and pre-commit/yamllint tooling
