# Changelog

## 2026-12-08 — Introduce ansible-factotum UI and index

### Added
- npm workspaces monorepo with `@factotum/core`, Hono API (`apps/server`), and React 19 + PatternFly 6 web UI (`apps/web`)
- Identity-aware fact normalization and diffing so list reorder does not produce false drift
- Tiered SQLite indexer over a blob-less partial clone of the ansible-factotum-store git repo
- Overview dashboard with KPIs, drift heatmap, category breakdowns, and current-state host table
- Estate explorer, host detail with revision compare, run history, and cross-host fact lens
- Live SSE updates for index progress and new HEAD commits
- Containerfile, Kustomize deploy overlays, and pre-commit/yamllint tooling
