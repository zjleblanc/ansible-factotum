# CLAUDE.md

npm workspaces monorepo. Node ≥ 24 (uses built-in `node:sqlite`).

- `packages/core`: pure TypeScript, shared by the server and the browser. It covers path tokens (`path.ts`), list identity rules (`keys.ts`), flattening, diffing, the merged tree and the API types (`types.ts`). It must not use Node-only imports. Run `npm run build -w @factotum/core` after changing it, because the server and web consume `dist/`.
- `apps/server`: Hono API. `git/` wraps the git CLI (partial clone, `cat-file --batch`). `index/` holds the derived SQLite index and the tiered indexer. `routes/` holds the HTTP handlers. The SQL schema is in `index/schema.sql`. Bump `INDEX_VERSION` in `index/db.ts` whenever normalization or the schema changes, which forces a rebuild.
- `apps/web`: React 19 + PatternFly 6 + lucide-react + TanStack Query + react-router 7. Pages are lazily loaded. Charts use `@patternfly/react-charts/victory` (wrappers in `components/charts.tsx`; requires `victory@^37`). The heatmap (`DriftHeatmap.tsx`) is a CSS grid with PatternFly tooltips. Data marks use the validated `--fx-series` token, and every chart offers a table view.
- Colors: teal (`--fx-series`, PF brand) means current state and primary actions. Purple (`--fx-accent`) means baseline/comparison, history, info and secondary buttons. Status colors are reserved for status.
- Theme tokens live in `apps/web/src/theme/brand.css`. Use `--fx-*` app tokens and PatternFly `--pf-t--*` tokens; never hardcode colors in components.

Commands: `npm run dev`, `npm test`, `npm run typecheck`, `npm run build`, `npm start`.
Copy `.env.example` to `.env` to point dev at `../ansible-factotum-store`.

Conventions:
- Static facts mean drift; dynamic facts are state. Keep that distinction in UI copy.
- New list-valued facts: add an identity rule in `core/src/keys.ts` and a test in `core/test/diff.test.ts`.
- Anything derived from blob oids is immutable, so cache it freely.
