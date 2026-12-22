import { useEffect, useRef } from 'react';
import { SessionService } from '../services/SessionService';

const LAST_ACTIVE_KEY = 'taxsense_last_active';
const IDLE_LIMIT_MS = 30 * 60 * 1000; // the 30 minutes the site promises guests
const CHECK_EVERY_MS = 30_000;
const WRITE_EVERY_MS = 5_000;
const RENEW_EVERY_MS = 10 * 60 * 1000; // see GUEST_SESSION_TTL_SECONDS in services/security/session.ts
const RENEW_RETRY_MS = 60_000;
const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'];

/** Ends a guest session after 30 idle minutes, and keeps its server cookie alive while the guest is active. */
export function useGuestIdleTimeout(enabled: boolean, onExpire: () => void) {
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    if (!enabled) return;

    let expired = false;
    const expireIfIdle = () => {
      const lastActive = Number(sessionStorage.getItem(LAST_ACTIVE_KEY));
      if (!expired && lastActive && Date.now() - lastActive > IDLE_LIMIT_MS) {
        expired = true;
        sessionStorage.removeItem(LAST_ACTIVE_KEY);
        onExpireRef.current();
      }
      return expired;
    };
    if (expireIfIdle()) return;

    let lastWrite = Date.now();
    let nextRenewal = lastWrite + RENEW_EVERY_MS;
    sessionStorage.setItem(LAST_ACTIVE_KEY, String(lastWrite));

    const onActivity = () => {
      const now = Date.now();
      // Checked first: after the computer sleeps, activity can arrive before the interval does.
      if (now - lastWrite <= WRITE_EVERY_MS || expireIfIdle()) return;
      lastWrite = now;
      sessionStorage.setItem(LAST_ACTIVE_KEY, String(now));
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
