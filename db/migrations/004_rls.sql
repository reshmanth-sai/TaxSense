-- 004: row-level security as DEFENCE IN DEPTH. Requires 003. Runs as
-- neondb_owner, in one transaction.
-- 003 to 008 ship together with the app code that connects as taxsense_app.
--
-- WHAT THIS DOES AND DOES NOT GUARANTEE
--   The tenant context is the custom setting app.user_id, set by the
--   application with set_config(..., true) as the first statement of each
--   transaction. It is a USERSET placeholder: any taxsense_app session can set
--   it to any value within its own transaction. It CANNOT plant a role-level
--   default (ALTER ROLE taxsense_app SET app.user_id is denied; proof T9).
--   Neon's HTTP path does NOT reset session state between requests (proof
--   T10c: 13/200 and 4/200 later requests saw a session-level setting), so the
--   application must never use session-level settings, SET, or temp objects;
--   TEMP is revoked in 003 and a static test bans set_config(..., false).
--   RLS therefore does NOT protect against a compromised application or
--   dependency, a leaked taxsense_app credential, SQL injection that reaches
--   set_config, or anyone holding the owner or Neon-admin credential. UUIDs are
--   identifiers, not secrets. RLS also does not hide unique-key or foreign-key
--   existence oracles.
--   It DOES catch application bugs: a query that forgets WHERE user_id, a code
--   path that passes the wrong id, a new endpoint without an ownership check.
--   It fails closed (zero rows on read, policy violation on write) when the
--   context is unset, empty or malformed. Together with 003 it removes DDL,
--   TRUNCATE, TEMP and BYPASSRLS from the runtime role.
--   The primary tenant control remains the server-derived session.userId plus
--   parameterised queries.
--
-- OWNER AND FORCE: RLS is ENABLED, not FORCED. Tables belong to the NOLOGIN
-- taxsense_owner, which is reachable only through the static SECURITY DEFINER
-- functions below and by an administrator via SET ROLE (documented bypass).
-- Forcing RLS would hide every row from the pre-auth definer functions.

-- All DDL here runs as the owner, so every object created is owned by
-- taxsense_owner from the start (no ALTER ... OWNER TO needed).
SET LOCAL ROLE taxsense_owner;

ALTER TABLE public.users          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_workspaces ENABLE ROW LEVEL SECURITY;

-- Context accessor. Unset -> NULL, '' -> NULL, malformed -> NULL (fails closed
-- with zero rows instead of raising 22P02, which the app would surface as a
-- 503). Invoker rights: it reads only the caller's own setting.
CREATE OR REPLACE FUNCTION public.taxsense_current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN pg_catalog.pg_input_is_valid(ctx.v, 'uuid') THEN ctx.v::uuid END
  FROM (SELECT NULLIF(pg_catalog.current_setting('app.user_id', true), '') AS v) AS ctx
$$;

-- users: no policy for taxsense_app and no grant (003), so default-deny.
DROP POLICY IF EXISTS users_self ON public.users;

DROP POLICY IF EXISTS user_sessions_owner ON public.user_sessions;
CREATE POLICY user_sessions_owner ON public.user_sessions
  FOR ALL TO taxsense_app
  USING      (user_id = (SELECT public.taxsense_current_user_id()))
  WITH CHECK (user_id = (SELECT public.taxsense_current_user_id()));

DROP POLICY IF EXISTS tax_workspaces_owner ON public.tax_workspaces;
CREATE POLICY tax_workspaces_owner ON public.tax_workspaces
  FOR ALL TO taxsense_app
  USING      (user_id = (SELECT public.taxsense_current_user_id()))
  WITH CHECK (user_id = (SELECT public.taxsense_current_user_id()));

-- Pre-auth path 1: session lookup plus throttled last_seen_at touch, in one
-- round trip. Rules for both definer functions:
--   * owned by taxsense_owner (NOLOGIN, no superuser, no BYPASSRLS needed: it
--     owns the tables and RLS is not forced);
--   * search_path = pg_catalog, pg_temp with pg_temp LAST, every relation
--     schema-qualified, now() qualified;
--   * EXECUTE revoked from PUBLIC, granted only to taxsense_app;
--   * static SQL, bind parameters only, no dynamic SQL.
DROP FUNCTION IF EXISTS public.taxsense_find_active_session(text);
CREATE OR REPLACE FUNCTION public.taxsense_find_and_touch_session(p_token_hash text)
RETURNS TABLE (
  session_id   uuid,
  user_id      uuid,
  expires_at   timestamptz,
  last_seen_at timestamptz,
  google_sub   text,
  email        text,
  display_name text,
  avatar_url   text
)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH s AS (
    SELECT x.id, x.user_id, x.expires_at, x.last_seen_at
    FROM public.user_sessions x
    WHERE x.token_hash = p_token_hash
      AND x.revoked_at IS NULL
      AND x.expires_at > pg_catalog.now()
    LIMIT 1
  ), touched AS (
    UPDATE public.user_sessions y
    SET last_seen_at = pg_catalog.now()
    FROM s
    WHERE y.id = s.id
      AND (y.last_seen_at IS NULL OR y.last_seen_at < pg_catalog.now() - interval '5 minutes')
    RETURNING y.id
  )
  SELECT s.id, s.user_id, s.expires_at, s.last_seen_at,
         u.google_sub, u.email, u.display_name, u.avatar_url
  FROM s
  JOIN public.users u ON u.id = s.user_id
$$;

-- Pre-auth path 2: Google sign-in upsert. google_sub comes from a verified
-- Google ID token (api/auth/google.ts). Anyone able to call this can pass any
-- google_sub; that equals the pre-RLS baseline, where the app had full DML on
-- users. Blank values are rejected by the 003 CHECK constraints.
-- 005 replaces this function with taxsense_login.
CREATE OR REPLACE FUNCTION public.taxsense_upsert_google_user(
  p_google_sub text, p_email text, p_display_name text, p_avatar_url text
)
RETURNS TABLE (id uuid, google_sub text, email text, display_name text, avatar_url text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  INSERT INTO public.users AS u (google_sub, email, display_name, avatar_url, last_login_at, updated_at)
  VALUES (p_google_sub, p_email, p_display_name, p_avatar_url, pg_catalog.now(), pg_catalog.now())
  ON CONFLICT (google_sub) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        avatar_url = EXCLUDED.avatar_url,
        last_login_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
  RETURNING u.id, u.google_sub, u.email, u.display_name, u.avatar_url
$$;

REVOKE ALL ON FUNCTION public.taxsense_current_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.taxsense_find_and_touch_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.taxsense_upsert_google_user(text, text, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.taxsense_current_user_id() TO taxsense_app;
GRANT EXECUTE ON FUNCTION public.taxsense_find_and_touch_session(text) TO taxsense_app;
GRANT EXECUTE ON FUNCTION public.taxsense_upsert_google_user(text, text, text, text) TO taxsense_app;

RESET ROLE;
