# Changelog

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
