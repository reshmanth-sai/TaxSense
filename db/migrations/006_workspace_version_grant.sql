-- 006: let taxsense_app bump tax_workspaces.version.
--
-- 003 grants UPDATE on tax_workspaces column by column (workspace_data,
-- updated_at). Every save also increments the version column from
-- 002_workspace_version.sql, so without this grant each save fails with 42501
-- (T11 in tests/integration/repository.test.ts).
--
-- user_id and assessment_year stay immutable to the app.

SET LOCAL ROLE taxsense_owner;
GRANT UPDATE (version) ON public.tax_workspaces TO taxsense_app;
RESET ROLE;
