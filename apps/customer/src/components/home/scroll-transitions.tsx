"use client";

import * as React from "react";

/** Progressive enhancement: the server HTML is visible; only arriving blocks animate. */
export function ScrollTransitions({ children }: { children: React.ReactNode }) {
  const host = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!host.current || !window.IntersectionObserver || !Element.prototype.animate) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const elements = Array.from(host.current.querySelectorAll<HTMLElement>("[data-scroll-reveal]"));
    const animations = new Set<Animation>();
    let observer: IntersectionObserver | undefined;
    const reset = () => {
      observer?.disconnect();
      for (const animation of animations) animation.cancel();
      animations.clear();
      if (motion.matches) return;
      const waiting = new Set(elements.filter(element => element.getBoundingClientRect().top > window.innerHeight * .9));
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting || !waiting.has(entry.target as HTMLElement)) continue;
          const element = entry.target as HTMLElement;
          waiting.delete(element);
          observer?.unobserve(element);
          const animation = element.animate([
            { opacity: .2, transform: "translate3d(0, 44px, 0) scale(.985)" },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          ], { duration: 800, easing: "cubic-bezier(.16,1,.3,1)", delay: Math.min(Number(element.dataset.scrollReveal) || 0, 5) * 55 });
          animations.add(animation);
          animation.onfinish = () => animations.delete(animation);
        }
      }, { threshold: .05 });
      waiting.forEach(element => observer?.observe(element));
    };
    reset();
    motion.addEventListener("change", reset);
    return () => { observer?.disconnect(); animations.forEach(animation => animation.cancel()); motion.removeEventListener("change", reset); };
  }, []);
  return <div ref={host}>{children}</div>;
}
