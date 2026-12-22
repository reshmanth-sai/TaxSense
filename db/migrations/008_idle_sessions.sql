-- 008: a sign-in ends when it has not been used for 45 minutes.
--
-- The browser signs out after 30 idle minutes (src/hooks/useIdleTimeout.ts) and,
-- while the user is active, contacts the server every 10 minutes. This is the
-- limit for a browser that was closed, or a copied cookie: 30 + 10 minutes, plus
-- the 5-minute steps in which last_seen_at is updated. The 7-day maximum stays.
--
-- Same function as 004 with one added condition. CREATE OR REPLACE keeps its
-- owner and grants.

SET LOCAL ROLE taxsense_owner;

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
      AND x.last_seen_at > pg_catalog.now() - interval '45 minutes'
    LIMIT 1
  ), touched AS (
    UPDATE public.user_sessions y
    SET last_seen_at = pg_catalog.now()
    FROM s
    WHERE y.id = s.id
      AND y.last_seen_at < pg_catalog.now() - interval '5 minutes'
    RETURNING y.id
  )
  SELECT s.id, s.user_id, s.expires_at, s.last_seen_at,
         u.google_sub, u.email, u.display_name, u.avatar_url
  FROM s
  JOIN public.users u ON u.id = s.user_id
$$;

RESET ROLE;
