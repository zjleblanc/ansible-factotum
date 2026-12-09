-- Derived index over the facts store. Safe to delete; rebuilt from git.
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- First-parent commits touching facts/ or runs/. seq is monotonically
-- increasing in history order (oldest = 1) so "state as of seq N" queries are
-- simple range scans.
CREATE TABLE IF NOT EXISTS commits (
  seq      INTEGER PRIMARY KEY,
  sha      TEXT NOT NULL UNIQUE,
  parent   TEXT,
  ts       TEXT NOT NULL,
  message  TEXT NOT NULL,
  run_id   TEXT,
  indexed  INTEGER NOT NULL DEFAULT 0
);

-- One row per Organization/Inventory directory pair in the store (slugs from the path).
-- Display names and AAP ids come from facts/<org>/<inventory>/_meta.yml.
-- ('_', '_') holds legacy flat-layout files until a rename moves them into a real scope.
-- Every host/run row carries scope_id: scoping (and future RBAC) is a `scope_id IN (...)` filter.
CREATE TABLE IF NOT EXISTS scopes (
  id             INTEGER PRIMARY KEY,
  org            TEXT NOT NULL,
  inventory      TEXT NOT NULL,
  org_name       TEXT,
  inventory_name TEXT,
  org_id         TEXT,
  inventory_id   TEXT,
  UNIQUE (org, inventory)
);

CREATE TABLE IF NOT EXISTS runs (
  scope_id      INTEGER NOT NULL,
  run_id        TEXT NOT NULL,
  seq           INTEGER NOT NULL,
  sha           TEXT NOT NULL,
  ts            TEXT NOT NULL,
  job_id        TEXT,
  attempted     INTEGER NOT NULL DEFAULT 0,
  successful    INTEGER NOT NULL DEFAULT 0,
  failed        INTEGER NOT NULL DEFAULT 0,
  changed       INTEGER NOT NULL DEFAULT 0,
  changed_hosts TEXT NOT NULL DEFAULT '[]',
  failed_hosts  TEXT NOT NULL DEFAULT '{}',
  new_hosts     TEXT NOT NULL DEFAULT '[]',
  notes         TEXT NOT NULL DEFAULT '{}',
  message       TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (scope_id, run_id)
);
CREATE INDEX IF NOT EXISTS runs_seq ON runs(seq);

-- One row each time a host's fact file changes. blob NULL = file deleted.
-- The blob in effect at seq N is the row with the greatest seq <= N.
CREATE TABLE IF NOT EXISTS host_revs (
  scope_id  INTEGER NOT NULL,
  host      TEXT NOT NULL,
  kind      TEXT NOT NULL,
  seq       INTEGER NOT NULL,
  blob      TEXT,
  prev_blob TEXT,
  PRIMARY KEY (scope_id, host, kind, seq)
);
CREATE INDEX IF NOT EXISTS host_revs_seq ON host_revs(seq);

-- Normalized, identity-keyed fact changes (filled by the background indexer).
CREATE TABLE IF NOT EXISTS changes (
  seq      INTEGER NOT NULL,
  scope_id INTEGER NOT NULL,
  host     TEXT NOT NULL,
  kind     TEXT NOT NULL,
  path     TEXT NOT NULL,
  category TEXT NOT NULL,
  op       TEXT NOT NULL,
  old      TEXT,
  new      TEXT
);
CREATE INDEX IF NOT EXISTS changes_host ON changes(scope_id, host, kind, seq);
CREATE INDEX IF NOT EXISTS changes_path ON changes(path, scope_id, host);
CREATE INDEX IF NOT EXISTS changes_seq ON changes(seq, kind);

CREATE TABLE IF NOT EXISTS change_summary (
  seq        INTEGER NOT NULL,
  scope_id   INTEGER NOT NULL,
  host       TEXT NOT NULL,
  kind       TEXT NOT NULL,
  status     TEXT NOT NULL, -- new | changed | removed
  total      INTEGER NOT NULL,
  adds       INTEGER NOT NULL,
  removes    INTEGER NOT NULL,
  modifies   INTEGER NOT NULL,
  categories TEXT NOT NULL,
  PRIMARY KEY (seq, scope_id, host, kind)
);

-- Time series extracted from dynamic facts.
CREATE TABLE IF NOT EXISTS metrics (
  seq   INTEGER NOT NULL,
  scope_id INTEGER NOT NULL,
  host  TEXT NOT NULL,
  key   TEXT NOT NULL,
  ts    TEXT NOT NULL,
  value REAL NOT NULL,
  PRIMARY KEY (scope_id, host, key, seq)
);

-- Arbitrary-compare cache keyed by content addresses (immutable).
CREATE TABLE IF NOT EXISTS diff_cache (
  blob_a TEXT NOT NULL,
  blob_b TEXT NOT NULL,
  body   TEXT NOT NULL,
  PRIMARY KEY (blob_a, blob_b)
);
