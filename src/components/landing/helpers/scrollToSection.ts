let stopPrevious: (() => void) | undefined;

const USER_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Smooth-scrolls to a landing page section and stays aimed at it.
 *
 * Sections above the target mount as the scroll passes them and grow the page,
 * which moves the target after the browser has picked its destination. So every
 * time the page changes height, aim again, until the scroll has settled or the
 * user takes over.
 *
 * `containerId` is for a target inside a section that may not have mounted yet:
 * the scroll heads for the container, then for the target once it exists.
 */
export function scrollToSection(id: string, containerId = id) {
  const find = () => document.getElementById(id) ?? document.getElementById(containerId);
  if (!find()) return;
  stopPrevious?.();

  const aim = () => find()?.scrollIntoView({ behavior: 'smooth' });
  const observer = new ResizeObserver(aim);
  let settled: ReturnType<typeof setTimeout>;

  const stop = () => {
    clearTimeout(settled);
    observer.disconnect();
    window.removeEventListener('scroll', waitToSettle);
    USER_INPUT.forEach((type) => window.removeEventListener(type, stop));
    stopPrevious = undefined;
  };
  // A second after the last movement, so a section still downloading can land.
  const waitToSettle = () => {
    clearTimeout(settled);
    settled = setTimeout(() => {
      // Safari can end a smooth scroll early when the page grows on the way. Moving here waits again.
      const before = window.scrollY;
      find()?.scrollIntoView({ behavior: 'instant' });
      if (Math.abs(window.scrollY - before) < 2) stop();
      else waitToSettle();
    }, 1000);
  };

  stopPrevious = stop;
  window.addEventListener('scroll', waitToSettle, { passive: true });
  USER_INPUT.forEach((type) => window.addEventListener(type, stop, { passive: true }));
  waitToSettle();
  aim();
  observer.observe(document.body);
}
