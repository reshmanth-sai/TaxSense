import { useEffect, useRef } from 'react';
import { SessionService } from '../services/SessionService';

const LAST_ACTIVE_KEY = 'taxsense_last_active';
// All tabs share one sign-in, so work in any of them counts. Holds only a time.
const SHARED_ACTIVE_KEY = 'taxsense_last_active_any_tab';
const IDLE_LIMIT_MS = 30 * 60 * 1000;
const CHECK_EVERY_MS = 30_000;
const WRITE_EVERY_MS = 5_000;
const RENEW_EVERY_MS = 10 * 60 * 1000; // see GUEST_SESSION_TTL_SECONDS in services/security/session.ts and db/migrations/008
const RENEW_RETRY_MS = 60_000;
const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'];

function lastActiveInAnyTab(): number {
  try {
    return Number(localStorage.getItem(SHARED_ACTIVE_KEY));
  } catch {
    return 0; // storage blocked: this tab's own time still counts
  }
}

function recordActivity(now: number) {
  sessionStorage.setItem(LAST_ACTIVE_KEY, String(now));
  try {
    localStorage.setItem(SHARED_ACTIVE_KEY, String(now));
  } catch {
    // As above.
  }
}

/**
 * Ends a session after 30 idle minutes, and keeps it alive on the server while the user is active.
 * canExpire false (unsaved work) only postpones the end; activity is still tracked.
 */
export function useIdleTimeout(enabled: boolean, canExpire: boolean, onExpire: () => void) {
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const canExpireRef = useRef(canExpire);
  canExpireRef.current = canExpire;

  useEffect(() => {
    if (!enabled) return;

    let expired = false;
    const expireIfIdle = () => {
      const own = Number(sessionStorage.getItem(LAST_ACTIVE_KEY));
      const idleFor = Date.now() - Math.max(own, lastActiveInAnyTab());
      if (!expired && canExpireRef.current && own && idleFor > IDLE_LIMIT_MS) {
        expired = true;
        sessionStorage.removeItem(LAST_ACTIVE_KEY);
        onExpireRef.current();
      }
      return expired;
    };
    if (expireIfIdle()) return;

    let lastWrite = Date.now();
    let nextRenewal = lastWrite + RENEW_EVERY_MS;
    recordActivity(lastWrite);

    const onActivity = () => {
      const now = Date.now();
      // Checked first: after the computer sleeps, activity can arrive before the interval does.
      if (now - lastWrite <= WRITE_EVERY_MS || expireIfIdle()) return;
      lastWrite = now;
      recordActivity(now);
      if (now >= nextRenewal) {
        nextRenewal = now + RENEW_EVERY_MS;
        SessionService.fetchSession().catch(() => {
          nextRenewal = Date.now() + RENEW_RETRY_MS;
        });
      }
    };

    const interval = setInterval(expireIfIdle, CHECK_EVERY_MS);
    // Capture: scrolling happens inside panels, and scroll events do not bubble.
    const options = { passive: true, capture: true };
    ACTIVITY_EVENTS.forEach((event) => window.addEventListener(event, onActivity, options));
    return () => {
      clearInterval(interval);
      ACTIVITY_EVENTS.forEach((event) => window.removeEventListener(event, onActivity, options));
    };
  }, [enabled]);
}
