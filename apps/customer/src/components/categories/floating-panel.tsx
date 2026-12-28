"use client";

import * as React from "react";
import { useLocale } from "next-intl";

export interface FloatingPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Unique panel key used for session-scoped placement. */
  panelKey: string;
  /** Set when the surface is a transient ad rather than core navigation. */
  kind?: "tool" | "promo";
  /** Shown in the drag handle. */
  label: string;
  /** Whether the ad window's content is playing. */
  playing?: boolean;
  /** Called by the ad play/pause control. */
  onTogglePlay?: () => void;
  /** Called by the ad close control. */
  onClose?: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

/** User-owned floating placement. Core tool by default; promo hides for the
 * session when closed. Keyboard drag uses pointer-capture-safe coordinates. */
export function FloatingPanel({
  panelKey,
  kind = "tool",
  label,
  playing = false,
  onTogglePlay,
  onClose,
  actions,
  children,
  className,
  style,
  ...props
}: FloatingPanelProps) {
  const ar = useLocale() === "ar";
  const copy = ar
    ? { pause: "إيقاف مؤقت", play: "تشغيل", close: "إغلاق", closePanel: "إغلاق اللوحة", show: "عرض المنتجات", move: "اضغط مفاتيح الأسهم لتحريك هذه اللوحة." }
    : { pause: "Pause", play: "Play", close: "Close", closePanel: "Close panel", show: "Show product promo", move: "Press arrow keys to move this panel." };
  const host = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(true);
  React.useEffect(() => {
    if (kind !== "promo") return;
    setOpen(sessionStorage.getItem(`avenick-float-${panelKey}`) !== "closed");
  }, [kind, panelKey]);
  React.useEffect(() => {
    const element = host.current;
    if (!element) return;
    const point = sessionStorage.getItem(`avenick-float-${panelKey}-point`);
    if (point) return;
    const right = window.innerWidth;

    const nextX = Math.max(12, Math.min(window.innerWidth - element.offsetWidth - 12, right - element.offsetWidth - 24));
    const nextY = Math.max(12, Math.min(window.innerHeight - element.offsetHeight - 12, window.innerHeight * .22));
    element.style.setProperty("--float-x", `${nextX}px`);
    element.style.setProperty("--float-y", `${nextY}px`);
    sessionStorage.setItem(`avenick-float-${panelKey}-point`, JSON.stringify({ x: nextX, y: nextY }));
  }, [panelKey]);
  React.useEffect(() => {
    if (kind !== "promo") return;
    if (open) sessionStorage.removeItem(`avenick-float-${panelKey}`);
    else sessionStorage.setItem(`avenick-float-${panelKey}`, "closed");
  }, [kind, open, panelKey]);

  React.useEffect(() => {
    const element = host.current;
    if (!element) return;
    const stored = sessionStorage.getItem(`avenick-float-${panelKey}-point`);
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as { x: number; y: number };
        if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
          element.style.setProperty("--float-x", `${parsed.x}px`);
          element.style.setProperty("--float-y", `${parsed.y}px`);
          element.dataset.repositioned = "true";
        }
      } catch {}
    }
  }, [panelKey]);

  const drag = React.useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  const apply = (x: number, y: number) => {
    if (!host.current) return;
    const nextX = Math.max(8, Math.min(window.innerWidth - host.current.offsetWidth - 8, x));
    const nextY = Math.max(8, Math.min(window.innerHeight - host.current.offsetHeight - 8, y));
    host.current.style.setProperty("--float-x", `${nextX}px`);
    host.current.style.setProperty("--float-y", `${nextY}px`);
    host.current.dataset.repositioned = "true";
    sessionStorage.setItem(`avenick-float-${panelKey}-point`, JSON.stringify({ x: nextX, y: nextY }));
  };
  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!host.current || event.button !== 0 || (event.target as HTMLElement).closest("a,button")) return;
    const point = sessionStorage.getItem(`avenick-float-${panelKey}-point`);
    const parsed = point ? (JSON.parse(point) as { x: number; y: number }) : null;
    drag.current = {
      startX: event.clientX,
      startY: event.clientY,
      baseX: parsed?.x ?? host.current.getBoundingClientRect().left,
      baseY: parsed?.y ?? host.current.getBoundingClientRect().top,
    };
    host.current.setPointerCapture(event.pointerId);
  };
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !host.current) return;
    apply(drag.current.baseX + event.clientX - drag.current.startX, drag.current.baseY + event.clientY - drag.current.startY);
  };
  const end = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !host.current) return;
    host.current.releasePointerCapture(event.pointerId);
    drag.current = null;
  };
  const keyboardMove = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!host.current) return;
    const point = sessionStorage.getItem(`avenick-float-${panelKey}-point`);
    const parsed = point ? (JSON.parse(point) as { x: number; y: number }) : null;
    let baseX = parsed?.x ?? 0;
    let baseY = parsed?.y ?? 0;
    if (event.key === "ArrowLeft") baseX -= event.shiftKey ? 24 : 12;
    else if (event.key === "ArrowRight") baseX += event.shiftKey ? 24 : 12;
    else if (event.key === "ArrowUp") baseY -= event.shiftKey ? 24 : 12;
    else if (event.key === "ArrowDown") baseY += event.shiftKey ? 24 : 12;
    else return;
    event.preventDefault();
    apply(baseX, baseY);
  };

  if (kind === "promo" && !open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="floating-panel-reopen u-focus"
        aria-haspopup="dialog"
      >
        {copy.show}
      </button>
    );
  }

  return (
    <div
      ref={host}
      data-floating-panel={panelKey} data-floating-panel-promo={kind === "promo" ? "true" : undefined}
      data-kind={kind}
      data-open={String(open)}
      className={`floating-panel ${className ?? ""}`}
      style={style}
      {...props}
    >
      <div className="floating-panel-handle" onPointerDown={start} onPointerMove={move} onPointerUp={end}>
        <span className="u-focus" onKeyDown={keyboardMove} tabIndex={0} role="button" aria-label={`${label}. ${copy.move}`}>{label}</span>
        <div className="floating-panel-actions">
          {onTogglePlay && (
            <button type="button" onClick={() => onTogglePlay()} aria-pressed={playing}>{playing ? copy.pause : copy.play}</button>
          )}
          {actions}
          {onClose && (
            <button type="button" onClick={() => setOpen(false)} aria-label={copy.closePanel}>{copy.close}</button>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}
