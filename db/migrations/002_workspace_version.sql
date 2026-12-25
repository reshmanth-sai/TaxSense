-- Finding 12 (B-07): optimistic concurrency for workspace saves.
-- Each save states the version it was based on; a stale save is refused (409).
-- A constant default is metadata-only in Postgres 11+, so this does not rewrite the table.
ALTER TABLE public.tax_workspaces ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
