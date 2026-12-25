-- 007: account deletion and automatic clean-up.
--
-- taxsense_app has no DELETE on users or user_sessions (003), so both jobs are
-- SECURITY DEFINER functions, under the same rules as 004 and 005: owned by
-- taxsense_owner, pinned search_path, static SQL, EXECUTE only for taxsense_app.
--
-- taxsense_delete_account needs a live session AND the user it belongs to, so a
-- wrong or stale id deletes nothing. Sessions and workspaces go with the user
-- (ON DELETE CASCADE, 001).
--
-- taxsense_cleanup takes no input, so a caller cannot choose what it deletes.
-- An account goes only when it has been unused for 24 months AND a warning was
-- sent at least 30 days ago and after the last sign-in. Nothing sets
-- deletion_warned_at until warning emails exist, so until then no account is
-- deleted automatically; only expired sessions are.

SET LOCAL ROLE taxsense_owner;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deletion_warned_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON public.user_sessions (expires_at);

CREATE OR REPLACE FUNCTION public.taxsense_delete_account(p_session_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH gone AS (
    DELETE FROM public.users u
    USING public.user_sessions s
    WHERE s.id = p_session_id
      AND s.user_id = p_user_id
      AND s.revoked_at IS NULL
      AND s.expires_at > pg_catalog.now()
      AND u.id = s.user_id
    RETURNING u.id
  )
  SELECT EXISTS (SELECT 1 FROM gone)
$$;

CREATE OR REPLACE FUNCTION public.taxsense_cleanup()
RETURNS TABLE (sessions bigint, accounts bigint)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH old_sessions AS (
    DELETE FROM public.user_sessions WHERE expires_at < pg_catalog.now() RETURNING 1
  ), old_accounts AS (
    DELETE FROM public.users
    WHERE last_login_at < pg_catalog.now() - interval '24 months'
      AND deletion_warned_at > last_login_at
      AND deletion_warned_at < pg_catalog.now() - interval '30 days'
    RETURNING 1
  )
  SELECT (SELECT pg_catalog.count(*) FROM old_sessions), (SELECT pg_catalog.count(*) FROM old_accounts)
$$;

REVOKE ALL ON FUNCTION public.taxsense_delete_account(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.taxsense_cleanup() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.taxsense_delete_account(uuid, uuid) TO taxsense_app;
GRANT EXECUTE ON FUNCTION public.taxsense_cleanup() TO taxsense_app;

RESET ROLE;
