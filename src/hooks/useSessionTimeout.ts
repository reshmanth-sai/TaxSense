import { useEffect, useState, useRef } from 'react';
import { useTaxStore } from '../store/useTaxStore';
import { SessionService } from '../services/SessionService';

export function useSessionTimeout(
  timeoutMs: number = 30 * 60 * 1000,
  enabled: boolean = true
) {
  const [isExpired, setIsExpired] = useState(false);
  const purgeSession = useTaxStore((state) => state.purgeSession);
  const timerRef = useRef<NodeJS.Timeout | undefined>(undefined);

  useEffect(() => {
    if (typeof window === 'undefined' || !enabled) return;

    let lastActive = parseInt(sessionStorage.getItem('taxsense_last_active') || '0', 10);
    if (!lastActive) {
      lastActive = Date.now();
      sessionStorage.setItem('taxsense_last_active', lastActive.toString());
    }

    let lastWrite = 0;
    const resetTimer = () => {
      const now = Date.now();
      if (now - lastWrite > 5000) {
        sessionStorage.setItem('taxsense_last_active', now.toString());
        lastWrite = now;
      }
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((event) => {
      window.addEventListener(event, resetTimer, { passive: true });
    });

    timerRef.current = setInterval(() => {
      const activeTime = parseInt(sessionStorage.getItem('taxsense_last_active') || '0', 10);
      if (Date.now() - activeTime > timeoutMs) {
        setIsExpired(true);
        SessionService.logoutSession().catch(() => {});
        purgeSession();
        if (timerRef.current) clearInterval(timerRef.current);
      }
    }, 10000);

    return () => {
      events.forEach((event) => {
        window.removeEventListener(event, resetTimer);
      });
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [timeoutMs, enabled, purgeSession]);

  return { isExpired, resetExpired: () => setIsExpired(false) };
}
