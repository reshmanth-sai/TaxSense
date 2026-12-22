import React from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import type { MotionValue } from 'motion/react';

gsap.registerPlugin(ScrollTrigger, useGSAP);

interface JourneyPinProps {
  target: React.RefObject<HTMLDivElement | null>;
  progress: MotionValue<number>;
}

/**
 * Holds `target` in place while the page scrolls and reports 0..1 through
 * `progress`. Renders nothing; it is a separate component so that GSAP is only
 * downloaded where the pin is used, and unmounting it undoes the pin.
 */
const JourneyPin: React.FC<JourneyPinProps> = ({ target, progress }) => {
  useGSAP(() => {
    ScrollTrigger.create({
      trigger: target.current,
      // Clears the fixed deadline banner and navbar.
      start: 'top 120px',
      end: '+=1400',
      pin: true,
      invalidateOnRefresh: true,
      // Finish at 85% so the last step is readable before the section moves on.
      onUpdate: (self) => progress.set(Math.min(1, self.progress / 0.85)),
      onRefresh: (self) => progress.set(Math.min(1, self.progress / 0.85)),
    });
  });

  return null;
};

export default JourneyPin;
