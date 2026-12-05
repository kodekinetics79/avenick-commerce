"use client";

import * as React from "react";
import { ArrowDown, Boxes, Layers3, ScanLine } from "lucide-react";
import { CategoryScene } from "./category-scene";
import "./category-scroll-story.css";

export interface CategoryScrollStoryProps {
  eyebrow: string;
  title: string;
  description: string;
  steps: Array<{ title: string; body: string }>;
}

/** A native-scroll story: text stays in the document and usable without animation. */
export function CategoryScrollStory({ eyebrow, title, description, steps }: CategoryScrollStoryProps) {
  const root = React.useRef<HTMLElement>(null);
  const headingId = React.useId();

  React.useEffect(() => {
    const host = root.current;
    if (!host) return;
    const desktop = window.matchMedia("(min-width: 900px)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let listening = false;

    const paint = () => {
      frame = 0;
      const panels = Array.from(host.querySelectorAll<HTMLElement>(".category-scroll-step"));
      if (!panels.length) return;
      const viewport = window.innerHeight;
      const first = panels[0]!.getBoundingClientRect();
      const last = panels[panels.length - 1]!.getBoundingClientRect();
      const distance = Math.max(1, last.top - first.top);
      const progress = Math.max(0, Math.min(1, (viewport * 0.5 - first.top - first.height * 0.5) / distance));
      const current = Math.round(progress * (panels.length - 1));
      host.style.setProperty("--story-progress", String(progress));
      panels.forEach((panel, index) => { panel.dataset.current = String(index === current); });
      host.querySelectorAll<HTMLElement>(".category-scroll-dot").forEach((dot, index) => {
        dot.dataset.current = String(index === current);
      });
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(paint);
    };
    const stop = () => {
      window.cancelAnimationFrame(frame);
      frame = 0;
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      listening = false;
      delete host.dataset.scrollStory;
      host.style.removeProperty("--story-progress");
    };
    const sync = () => {
      if (!desktop.matches || reduced.matches) { stop(); return; }
      host.dataset.scrollStory = "active";
      if (!listening) {
        window.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("resize", schedule);
        listening = true;
      }
      schedule();
    };
    desktop.addEventListener("change", sync);
    reduced.addEventListener("change", sync);
    sync();
    return () => {
      stop();
      desktop.removeEventListener("change", sync);
      reduced.removeEventListener("change", sync);
    };
  }, [steps.length]);

  const icons = [Layers3, ScanLine, Boxes];
  return (
    <section ref={root} className="category-scroll-story" aria-labelledby={headingId}>
      <header className="category-scroll-heading">
        <p className="category-scroll-eyebrow">{eyebrow}</p>
        <h2 id={headingId}>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      <div className="category-scroll-track">
        <div className="category-scroll-stage" aria-hidden="true">
          <div className="category-scroll-stage-inner">
            <div className="category-scroll-halo" />
            <div className="category-scroll-orbit" />
            <div className="category-scroll-model"><CategoryScene /></div>
            <div className="category-scroll-meter">
              <span className="category-scroll-meter-line"><span /></span>
              <div className="category-scroll-dots">{steps.map((_, index) => <span className="category-scroll-dot" key={index}>{String(index + 1).padStart(2, "0")}</span>)}</div>
            </div>
            <ArrowDown className="category-scroll-arrow" size={20} />
          </div>
        </div>
        <div className="category-scroll-copy">
          {steps.map((step, index) => {
            const Icon = icons[index % icons.length]!;
            return <article key={`${index}-${step.title}`} className="category-scroll-step">
              <div className="category-scroll-step-inner">
                <span className="category-scroll-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <Icon aria-hidden="true" className="category-scroll-icon" />
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </div>
            </article>;
          })}
        </div>
      </div>
    </section>
  );
}
