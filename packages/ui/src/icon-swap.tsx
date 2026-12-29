import * as React from "react";
import { cn } from "@avenick/utils";

export interface IconSwapProps {
  /** False shows `from`, true shows `to`. */
  swapped: boolean;
  from: React.ReactNode;
  to: React.ReactNode;
  /** `from` leaves at once, for a digit (DESIGN_SYSTEM §8: digits never animate). */
  fromInstant?: boolean;
  className?: string;
}

const LAYER =
  "col-start-1 row-start-1 grid place-items-center transition-[opacity,transform] duration-panel ease-out";
const SHOWN = "scale-100 opacity-100";
const HIDDEN = "scale-50 opacity-0";

/**
 * Two glyphs in one cell, crossfading and scaling between them.
 *
 * Both stay mounted, because an element that has just been inserted has nothing
 * to transition from. Decorative by construction: the state it draws is said by
 * the control or the list item around it (aria-pressed, a status line), never by
 * this. duration-panel carries --motion-scale, so reduced motion swaps at once.
 */
export function IconSwap({ swapped, from, to, fromInstant, className }: IconSwapProps) {
  return (
    <span
      aria-hidden="true"
      data-state={swapped ? "on" : "off"}
      className={cn("inline-grid place-items-center", className)}
    >
      <span className={cn(LAYER, swapped ? HIDDEN : SHOWN, fromInstant && "transition-none")}>{from}</span>
      <span className={cn(LAYER, swapped ? SHOWN : HIDDEN)}>{to}</span>
    </span>
  );
}
