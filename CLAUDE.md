# CLAUDE.md

npm workspaces monorepo. Node ≥ 24 (uses built-in `node:sqlite`).

- `packages/core`: pure TypeScript, shared by the server and the browser. It covers path tokens (`path.ts`), list identity rules (`keys.ts`), flattening, diffing, the merged tree and the API types (`types.ts`). It must not use Node-only imports. Run `npm run build -w @factotum/core` after changing it, because the server and web consume `dist/`.
- `apps/server`: Hono API. `git/` wraps the git CLI (partial clone, `cat-file --batch`). `index/` holds the derived SQLite index and the tiered indexer. `routes/` holds the HTTP handlers. The SQL schema is in `index/schema.sql`. Bump `INDEX_VERSION` in `index/db.ts` whenever normalization or the schema changes, which forces a rebuild.
- `collector/`: the reference Ansible collector playbook that writes the store (`facts/<org>/<inventory>/<host>.{static,dynamic}.yml`, `facts/<org>/<inventory>/_meta.yml`, `runs/<org>/<inventory>/*.json`). Its static/dynamic split and normalization filters (`filter_plugins/factotum.py`) define the format the app reads, so keep the two in sync. Not shipped in the image.
- `apps/web`: React 19 + PatternFly 6 + lucide-react + TanStack Query + react-router 7. Pages are lazily loaded. Charts use `@patternfly/react-charts/victory` (wrappers in `components/charts.tsx`; requires `victory@^37`). The heatmap (`DriftHeatmap.tsx`) is a CSS grid with PatternFly tooltips. Data marks use the validated `--fx-series` token, and every chart offers a table view.
- Colors: teal (`--fx-series`, PF brand) means current state and primary actions. Purple (`--fx-accent`) means baseline/comparison, history, info and secondary buttons. Status colors are reserved for status.
- Revision roles (rule): anything that represents one side of a comparison (a commit or a set of changes: revision pickers and their menus/buttons/filters, sha chips (`RevChip`), table columns) uses `--fx-current` (teal) for Current and `--fx-previous` (purple) for Previous, never the other side's color. Green/red +/- change marks (`--fx-add-*` / `--fx-remove-*`) are separate and stay as they are.
- Theme tokens live in `apps/web/src/theme/brand.css`. Use `--fx-*` app tokens and PatternFly `--pf-t--*` tokens; never hardcode colors in components.

Commands: `npm run dev`, `npm test` (core + server vitest), `npm run typecheck`, `npm run build`, `npm start`.
Releases: `npm run release -- X.Y.Z` bumps the workspace versions, prepends `CHANGELOG.md` (git-cliff, `cliff.toml`) and tags `vX.Y.Z`. Pushing the tag publishes `ghcr.io/zjleblanc/ansible-factotum` (`.github/workflows/publish-image.yml`). Commits must be Conventional Commits, because they drive the changelog.
Copy `.env.example` to `.env` to point dev at `../ansible-factotum-store`.

Conventions:
- Scope = Organization → Inventory (directory slugs). Hosts are `(org, inventory, host)` and runs are `(org, inventory, run_id)`; never key on a bare hostname or run id (use `hostKey()` from core). Every server query over host/run data must filter through `apps/server/src/scope.ts` (`resolveScope`/`resolveHost`/`resolveRunScope`), which is the single hook for future RBAC. Path parsing lives only in `apps/server/src/git/log.ts`. Web links go through `useLinks()` (`apps/web/src/lib/scope.ts`) so the `?org=&inv=` filter is kept.
- Static facts mean drift; dynamic facts are state. Keep that distinction in UI copy.
- New list-valued facts: add an identity rule in `core/src/keys.ts` and a test in `core/test/diff.test.ts`.
- Anything derived from blob oids is immutable, so cache it freely.
