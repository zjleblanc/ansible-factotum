# Changelog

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
