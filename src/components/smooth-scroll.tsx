"use client";

import { useEffect } from "react";

const ease = 0.095;

export function SmoothScroll() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let target = scrollY;
    let current = scrollY;
    let frame = 0;
    let animating = false;

    const maximum = () =>
      Math.max(0, document.documentElement.scrollHeight - innerHeight);

    const tick = () => {
      current += (target - current) * ease;
      if (Math.abs(target - current) < 0.5) {
        current = target;
        document.documentElement.scrollTop = current;
        animating = false;
        frame = 0;
        return;
      }
      document.documentElement.scrollTop = current;
      frame = requestAnimationFrame(tick);
    };

    const canScrollNested = (start: EventTarget | null, delta: number) => {
      let element = start instanceof Element ? start : null;
      while (element && element !== document.documentElement) {
        const style = getComputedStyle(element);
        const scrollable = /(auto|scroll)/.test(style.overflowY);
        if (
          scrollable &&
          element.scrollHeight > element.clientHeight &&
          ((delta < 0 && element.scrollTop > 0) ||
            (delta > 0 &&
              element.scrollTop + element.clientHeight <
                element.scrollHeight - 1))
        ) {
          return true;
        }
        element = element.parentElement;
      }
      return false;
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || canScrollNested(event.target, event.deltaY)) return;
      event.preventDefault();
      current = scrollY;
      if (!animating) target = current;
      target = Math.min(maximum(), Math.max(0, target + event.deltaY));
      if (!animating) {
        animating = true;
        frame = requestAnimationFrame(tick);
      }
    };

    addEventListener("wheel", onWheel, { passive: false });
    return () => {
      removeEventListener("wheel", onWheel);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return null;
}
