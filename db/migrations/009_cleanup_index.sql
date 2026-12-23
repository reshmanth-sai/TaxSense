-- 009: taxsense_cleanup (007) runs on every sign-in and read the whole users
-- table to find accounts to delete. Only accounts that were sent a warning can
-- match, so the index holds just those.

SET LOCAL ROLE taxsense_owner;

CREATE INDEX IF NOT EXISTS idx_users_cleanup ON public.users (last_login_at)
  WHERE deletion_warned_at IS NOT NULL;

RESET ROLE;
