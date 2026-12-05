"use client";

import * as React from "react";
import { BrandMark } from "@avenick/ui";
import { platformName } from "@avenick/utils/portal-config";

const ThreeBrandMarkScene = React.lazy(() => import("./three-brand-mark-scene"));

export function markScrollProgress(top: number, viewportHeight: number, elementHeight: number) {
  return Math.min(1, Math.max(0, 1 - top / (viewportHeight + elementHeight)));
}

export function markFrameLoop(
  reducedMotion: boolean,
  intersecting: boolean,
  documentVisible: boolean,
): "demand" | "always" {
  return reducedMotion || !intersecting || !documentVisible ? "demand" : "always";
}

export function markYaw(progress: number, pointerTilt: number) {
  return -0.35 + (0.35 - -0.35) * progress + pointerTilt;
}

export function shouldMountThreeBrandMark(hasIntersected: boolean, forcedColors: boolean) {
  return hasIntersected && !forcedColors;
}

/** A scroll-led rendering of the same Avenick entry mark used everywhere else. */
export function ThreeBrandMark() {
  const host = React.useRef<HTMLDivElement>(null);
  const [progress, setProgress] = React.useState(0);
  const [tilt, setTilt] = React.useState({ x: 0, y: 0 });
  const [reducedMotion, setReducedMotion] = React.useState(false);
  const [forcedColors, setForcedColors] = React.useState(false);
  const [intersecting, setIntersecting] = React.useState(false);
  const [hasIntersected, setHasIntersected] = React.useState(false);
  const [documentVisible, setDocumentVisible] = React.useState(
    () => typeof document !== "undefined" && document.visibilityState !== "hidden",
  );

  React.useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const colors = window.matchMedia("(forced-colors: active)");
    const sync = () => {
      setReducedMotion(motion.matches);
      setForcedColors(colors.matches);
    };
    sync();
    motion.addEventListener("change", sync);
    colors.addEventListener("change", sync);
    return () => {
      motion.removeEventListener("change", sync);
      colors.removeEventListener("change", sync);
    };
  }, []);

  React.useEffect(() => {
    const element = host.current;
    if (!element) return;
    if (!("IntersectionObserver" in window)) {
      setIntersecting(true);
      setHasIntersected(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        const visible = Boolean(entry?.isIntersecting);
        setIntersecting(visible);
        if (visible) setHasIntersected(true);
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    const sync = () => setDocumentVisible(document.visibilityState !== "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  React.useEffect(() => {
    if (reducedMotion) {
      setProgress(0.18);
      return;
    }
    if (!intersecting) return;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = host.current?.getBoundingClientRect();
        if (!rect) return;
        const next = markScrollProgress(rect.top, window.innerHeight, rect.height);
        setProgress(next);
      });
    };
    sync();
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, [intersecting, reducedMotion]);

  const mountWebGl = shouldMountThreeBrandMark(hasIntersected, forcedColors);

  return (
    <div
      ref={host}
      className="marketplace-three-mark"
      data-webgl-ready={mountWebGl ? "true" : "false"}
      aria-hidden="true"
      onPointerMove={(event) => {
        if (reducedMotion || !intersecting || !documentVisible) return;
        const rect = event.currentTarget.getBoundingClientRect();
        setTilt({
          x: ((event.clientY - rect.top) / rect.height - 0.5) * -0.28,
          y: ((event.clientX - rect.left) / rect.width - 0.5) * 0.38,
        });
      }}
      onPointerLeave={() => setTilt({ x: 0, y: 0 })}
    >
      <span className="marketplace-three-mark-fallback">
        <BrandMark name={platformName()} size={112} />
      </span>
      {mountWebGl && (
        <React.Suspense
          fallback={
            <span className="marketplace-three-mark-canvas-fallback">
              <BrandMark name={platformName()} size={112} />
            </span>
          }
        >
          <ThreeBrandMarkScene
            progress={progress}
            tilt={tilt}
            reducedMotion={reducedMotion}
            intersecting={intersecting}
            documentVisible={documentVisible}
          />
        </React.Suspense>
      )}
    </div>
  );
}
