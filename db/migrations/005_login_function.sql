-- 005: login and session creation in one function. Requires 003 and 004. Runs as
-- neondb_owner, in one transaction.
-- 003 to 008 ship together with the app code that connects as taxsense_app.
--
-- WHAT CHANGES
--   One SECURITY DEFINER function, taxsense_login, upserts the Google user and
--   creates the session in a single call. The runtime role taxsense_app loses
--   INSERT on user_sessions and EXECUTE on the separate upsert function, which
--   is dropped. A session can now be created only through this function.
--
-- WHAT THIS GAINS (and what it does not)
--   Under 004 alone, a taxsense_app caller (bug, leaked credential, SQL
--   injection) could set app.user_id to any user's UUID and insert a session
--   row with a token hash of its choosing. Here that path is gone: creating a
--   session requires the user's Google subject (google_sub), the function
--   validates the token hash shape, and the DATABASE sets the expiry to exactly
--   168 hours (the caller cannot choose it). It does NOT stop a caller who knows
--   a victim's google_sub, and a forged session row is still useless without
--   SESSION_SECRET (session cookies are HMAC-signed by the server). It is a
--   narrowing, not a guarantee.
--
-- Function rules (same as 004): owned by taxsense_owner; search_path =
-- pg_catalog, pg_temp; every relation schema-qualified; EXECUTE revoked from
-- PUBLIC and granted only to taxsense_app; static SQL, no dynamic SQL.
-- (PostgreSQL never searches pg_temp for functions or operators, and 003
-- revokes TEMP, so unqualified built-in operators cannot be shadowed.)

SET LOCAL ROLE taxsense_owner;
SET LOCAL search_path = pg_catalog, public;

CREATE OR REPLACE FUNCTION public.taxsense_login(
  p_google_sub      text,
  p_email           text,
  p_display_name    text,
  p_avatar_url      text,
  p_token_hash      text,
  p_user_agent_hash text
)
RETURNS TABLE (
  user_id      uuid,
  google_sub   text,
  email        text,
  display_name text,
  avatar_url   text,
  session_id   uuid,
  expires_at   timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_user    public.users%ROWTYPE;
  v_session public.user_sessions%ROWTYPE;
BEGIN
  -- Input checks, one error code (22023) for every bad input. Blank values are
  -- also rejected by the 003 CHECK constraints.
  -- google_sub: 1-255 characters, no whitespace or control characters (so
  -- ' 123 ' can never become a second user next to '123').
  IF p_google_sub IS NULL OR p_google_sub !~ '^[^[:space:][:cntrl:]]{1,255}$' THEN
    RAISE EXCEPTION 'taxsense_login: invalid google_sub' USING ERRCODE = '22023';
  END IF;
  -- email: at most 320 characters, one '@' with text on both sides, no
  -- whitespace or control characters.
  IF p_email IS NULL OR pg_catalog.length(p_email) > 320
     OR p_email !~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+$' THEN
    RAISE EXCEPTION 'taxsense_login: invalid email' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.length(p_display_name) > 256 OR p_display_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'taxsense_login: invalid display name' USING ERRCODE = '22023';
  END IF;
  -- avatar_url: null, or an https URL of at most 2048 characters.
  IF p_avatar_url IS NOT NULL
     AND (pg_catalog.length(p_avatar_url) > 2048 OR p_avatar_url !~ '^https://[^[:space:][:cntrl:]]+$') THEN
    RAISE EXCEPTION 'taxsense_login: invalid avatar url' USING ERRCODE = '22023';
  END IF;
  -- api/auth/google.ts stores sha256(token) as 64 lowercase hex characters.
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'taxsense_login: invalid token hash' USING ERRCODE = '22023';
  END IF;
  -- The user-agent hash is the first 32 hex characters of a sha256, or null.
  IF p_user_agent_hash IS NOT NULL AND p_user_agent_hash !~ '^[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'taxsense_login: invalid user agent hash' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.users AS u (google_sub, email, display_name, avatar_url, last_login_at, updated_at)
  VALUES (p_google_sub, p_email, p_display_name, p_avatar_url, pg_catalog.now(), pg_catalog.now())
  ON CONFLICT (google_sub) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        avatar_url = EXCLUDED.avatar_url,
        last_login_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
  RETURNING u.* INTO v_user;

  INSERT INTO public.user_sessions AS s (user_id, token_hash, expires_at, user_agent_hash)
  -- Sessions last 7 days (USER_SESSION_TTL_SECONDS = 604800). Fixed elapsed
  -- time, independent of the caller's TimeZone setting and of the app's clock.
  VALUES (v_user.id, p_token_hash, pg_catalog.now() + interval '168 hours', p_user_agent_hash)
  RETURNING s.* INTO v_session;

  RETURN QUERY SELECT v_user.id, v_user.google_sub, v_user.email, v_user.display_name,
                      v_user.avatar_url, v_session.id, v_session.expires_at;
END
$$;

REVOKE ALL ON FUNCTION public.taxsense_login(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.taxsense_login(text, text, text, text, text, text) TO taxsense_app;

-- The app can no longer create sessions directly. A table-level REVOKE also
-- removes the column-level INSERT grant made in 003.
REVOKE INSERT ON public.user_sessions FROM taxsense_app;

-- The separate upsert is superseded by taxsense_login.
DROP FUNCTION IF EXISTS public.taxsense_upsert_google_user(text, text, text, text);

RESET ROLE;
