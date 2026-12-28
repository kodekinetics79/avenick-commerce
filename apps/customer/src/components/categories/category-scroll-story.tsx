"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useLocale } from "next-intl";
import { ArrowDown, Boxes, Layers3, ScanLine } from "lucide-react";
import { CategoryScene } from "./category-scene";
import { FloatingPanel } from "./floating-panel";
import "./category-scroll-story.css";

export interface CategoryScrollAdItem {
  id: string;
  slug: string;
  name: string;
  detail: string | null;
  imageUrl: string | null;
  label: string;
}

export interface CategoryScrollStoryProps {
  eyebrow: string;
  title: string;
  description: string;
  steps: Array<{ title: string; body: string }>;
  adItems?: CategoryScrollAdItem[];
}

/** A native-scroll story: text stays in the document and usable without animation. */
export function CategoryScrollStory({ eyebrow, title, description, steps, adItems = [] }: CategoryScrollStoryProps) {
  const ar = useLocale() === "ar";
  const adItemsSafe = adItems.slice(0, 6);
  const root = React.useRef<HTMLElement>(null);
  const headingId = React.useId();
  const [adPlaying, setAdPlaying] = React.useState(true);
  const [adOpen, setAdOpen] = React.useState(true);
  const [adIndex, setAdIndex] = React.useState(0);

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
      if (reduced.matches) setAdPlaying(false);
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

  React.useEffect(() => {
    if (!adPlaying || adItemsSafe.length < 2) return;
    const timer = window.setInterval(() => {
      setAdIndex((current) => (current + 1) % adItemsSafe.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [adPlaying, adItemsSafe.length]);
  const icons = [Layers3, ScanLine, Boxes];
  return (
    <section ref={root} className="category-scroll-story" aria-labelledby={headingId}>
      <header className="category-scroll-heading">
        <p className="category-scroll-eyebrow">{eyebrow}</p>
        <h2 id={headingId}>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      <div className="category-scroll-track">
        <div className="category-scroll-stage">
          <div className="category-scroll-stage-inner">
            <div className="category-scroll-halo" />
            <div className="category-scroll-orbit" />
            <div className="category-scroll-model"><CategoryScene /></div>
            {adItemsSafe.length > 0 && adOpen && (
              <div className="panel-promo-host">
              <FloatingPanel panelKey="product-promo" kind="promo" label={ar ? "منتجات من الكتالوج" : "Catalogue products"} playing={adOpen && adPlaying} onTogglePlay={() => setAdPlaying(c => !c)} onClose={() => setAdOpen(false)}>
                <div className="category-scroll-ad">
                <div className="category-scroll-ad-window" aria-hidden="true">
                  {adItemsSafe.map((item, index) => (
                    <div className="category-scroll-ad-slide" data-active={String(index === adIndex)} key={item.id}>
                      <span className="category-scroll-ad-image">
                        {item.imageUrl ? (
                          <Image src={item.imageUrl} alt="" fill sizes="(max-width: 899px) 60vw, 16rem" />
                        ) : (<CategoryScene />)}
                      </span>
                    </div>
                  ))}
                </div>
                <Link
                  href={`/products/${adItemsSafe[adIndex]?.slug ?? adItemsSafe[0]?.slug ?? ""}`}
                  className="category-scroll-ad-content u-focus"
                >
                  <span className="category-scroll-ad-label">{adItemsSafe[adIndex]?.label}</span>
                  <strong>{adItemsSafe[adIndex]?.name}</strong>
                  {adItemsSafe[adIndex]?.detail ? <small>{adItemsSafe[adIndex]?.detail}</small> : null}
                  <span className="category-scroll-ad-cta">{ar ? "عرض المنتج" : "View product"}<span aria-hidden="true"> →</span></span>
                </Link>
                </div>
              </FloatingPanel>
            </div>
            )}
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
