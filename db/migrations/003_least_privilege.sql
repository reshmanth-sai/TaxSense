-- 003: least-privilege runtime role. Runs as neondb_owner, in one transaction.
-- 003 to 008 ship together with the app code that connects as taxsense_app.
--
-- Roles:
--   taxsense_owner  NOLOGIN. Owns tables and functions. Never used to connect.
--   taxsense_app    Runtime role. Column-limited DML, no DDL, no TEMP, no
--                   BYPASSRLS, owns nothing, member of nothing.
--
-- Create both roles with SQL ONLY. Roles made through the Neon console, CLI or
-- API join neon_superuser and get BYPASSRLS, which turns RLS into a no-op.
-- taxsense_app is created NOLOGIN here. Its login password is set separately, so
-- it never appears in a migration.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'taxsense_owner') THEN
    CREATE ROLE taxsense_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'taxsense_app') THEN
    CREATE ROLE taxsense_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;

-- The IF NOT EXISTS guard would silently keep a pre-existing role with the
-- wrong attributes, so assert them explicitly.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles
             WHERE rolname IN ('taxsense_app', 'taxsense_owner')
               AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) THEN
    RAISE EXCEPTION 'taxsense roles have forbidden attributes';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'taxsense_owner' AND rolcanlogin) THEN
    RAISE EXCEPTION 'taxsense_owner must be NOLOGIN';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member = 'taxsense_app'::regrole) THEN
    RAISE EXCEPTION 'taxsense_app must not be a member of any role';
  END IF;
END
$$;

ALTER ROLE taxsense_app NOINHERIT;

-- PG16+: neondb_owner needs SET on taxsense_owner to transfer ownership and to
-- run future DDL as the owner. INHERIT FALSE: it never silently acts as owner.
GRANT taxsense_owner TO neondb_owner WITH INHERIT FALSE, SET TRUE;

-- The new owner must hold CREATE on the schema (OWNER TO prerequisite) and
-- USAGE (definer functions read public.*). taxsense_owner is NOLOGIN.
GRANT USAGE, CREATE ON SCHEMA public TO taxsense_owner;

-- Integrity guards: blank identifiers could merge accounts or sessions.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'users_google_sub_nonblank') THEN
    ALTER TABLE public.users ADD CONSTRAINT users_google_sub_nonblank CHECK (pg_catalog.btrim(google_sub) <> '');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'users_email_nonblank') THEN
    ALTER TABLE public.users ADD CONSTRAINT users_email_nonblank CHECK (pg_catalog.btrim(email) <> '');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'user_sessions_token_hash_nonblank') THEN
    ALTER TABLE public.user_sessions ADD CONSTRAINT user_sessions_token_hash_nonblank CHECK (pg_catalog.btrim(token_hash) <> '');
  END IF;
END
$$;

-- Constraints are added above, while neondb_owner still owns the tables.
-- Conditional so a re-run (when neondb_owner no longer owns them) is a no-op.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users', 'user_sessions', 'tax_workspaces'] LOOP
    IF (SELECT c.relowner::regrole::text FROM pg_catalog.pg_class c
        WHERE c.oid = pg_catalog.format('public.%I', t)::regclass) <> 'taxsense_owner' THEN
      EXECUTE pg_catalog.format('ALTER TABLE public.%I OWNER TO taxsense_owner', t);
    END IF;
  END LOOP;
END
$$;

-- No object creation in public for anyone but explicit grantees (the PG15+
-- default, stated so the intent is reviewable). No temp tables for PUBLIC:
-- the app's unqualified SQL would otherwise resolve to a pg_temp shadow table
-- first on a reused backend.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DO $$
BEGIN
  EXECUTE pg_catalog.format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', pg_catalog.current_database());
  EXECUTE pg_catalog.format('ALTER ROLE taxsense_app IN DATABASE %I SET search_path = public, pg_temp', pg_catalog.current_database());
END
$$;

-- Everything below needs owner rights. neondb_owner has SET (not INHERIT) on
-- taxsense_owner, so it acts as the owner explicitly and only here.
SET LOCAL ROLE taxsense_owner;

-- Functions created by the owner are closed to PUBLIC by default.
ALTER DEFAULT PRIVILEGES FOR ROLE taxsense_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Runtime grants: explicit, column-limited, and no ALTER DEFAULT PRIVILEGES for
-- tables, so a future table stays closed until a migration grants it.
GRANT USAGE ON SCHEMA public TO taxsense_app;
REVOKE ALL ON public.users, public.user_sessions, public.tax_workspaces FROM taxsense_app;

-- users: no direct access at all. Login and session lookup go through the
-- SECURITY DEFINER functions in 004 and 005.

-- user_sessions: no token_hash reads; expires_at, user_id and token_hash are
-- immutable to the app; no DELETE (revocation sets revoked_at).
GRANT SELECT (id, user_id, expires_at, revoked_at, created_at, last_seen_at) ON public.user_sessions TO taxsense_app;
GRANT INSERT (user_id, token_hash, expires_at, user_agent_hash)             ON public.user_sessions TO taxsense_app;
GRANT UPDATE (revoked_at, last_seen_at)                                     ON public.user_sessions TO taxsense_app;

-- tax_workspaces: user_id and assessment_year are immutable to the app.
GRANT SELECT, INSERT, DELETE                ON public.tax_workspaces TO taxsense_app;
GRANT UPDATE (workspace_data, updated_at)   ON public.tax_workspaces TO taxsense_app;

RESET ROLE;

-- Not granted on purpose: TRUNCATE (bypasses RLS), REFERENCES, TRIGGER, and
-- anything on schema_migrations or _taxsense_branch_identity.
