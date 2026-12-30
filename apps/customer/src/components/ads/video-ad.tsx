"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useLocale } from "next-intl";
import { Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import "./video-ad.css";

type Ad = {
  id: string;
  advertiserName: string;
  videoUrl: string;
  clickUrl: string | null;
  headlineEn: string;
  headlineAr: string;
};

/** Browsing pages only: nothing floats over sign-in, cart, checkout or account. */
const AD_PAGES = /^\/(?:$|(?:categories|brands|products|search)(?:\/|$))/;
const CLOSED_KEY = "avk-video-ad-closed";

function count(id: string, type: "view" | "click") {
  fetch(`/api/ads/${encodeURIComponent(id)}/event?type=${type}`, { method: "POST", keepalive: true }).catch(() => {});
}

/** The floating video slot sold to advertisers, booked in the admin portal. */
export function VideoAd() {
  const pathname = usePathname() ?? "";
  const ar = useLocale() === "ar";
  const allowed = AD_PAGES.test(pathname);
  const [ad, setAd] = useState<Ad | null>(null);
  const [gone, setGone] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const video = useRef<HTMLVideoElement>(null);
  const shown = allowed && !gone ? ad : null;

  useEffect(() => {
    if (!allowed || ad || gone || sessionStorage.getItem(CLOSED_KEY)) return;
    let live = true;
    fetch("/api/ads/active")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { data?: Ad[] } | null) => {
        const ads = body?.data ?? [];
        if (live && ads.length) setAd(ads[Math.floor(Math.random() * ads.length)] ?? null);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [allowed, ad, gone]);

  useEffect(() => {
    const element = video.current;
    if (!shown || !element) return;
    // React does not reliably set the muted attribute, and unmuted video cannot autoplay.
    element.muted = true;
    setMuted(true);
    setPlaying(false);
    const calm =
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!calm) element.play()?.catch(() => {});
    const viewed = `avk-ad-viewed:${shown.id}`;
    if (!sessionStorage.getItem(viewed)) {
      sessionStorage.setItem(viewed, "1");
      count(shown.id, "view");
    }
  }, [shown]);

  if (!shown) return null;

  const headline = ar ? shown.headlineAr : shown.headlineEn;
  const external = shown.clickUrl?.startsWith("https:") ?? false;

  function togglePlay() {
    const element = video.current;
    if (!element) return;
    if (playing) element.pause();
    else element.play()?.catch(() => {});
  }

  function toggleSound() {
    if (!video.current) return;
    video.current.muted = !muted;
    setMuted(!muted);
  }

  function close() {
    sessionStorage.setItem(CLOSED_KEY, "1");
    setGone(true);
  }

  const playLabel = playing ? (ar ? "إيقاف الفيديو" : "Pause video") : ar ? "تشغيل الفيديو" : "Play video";
  const soundLabel = muted ? (ar ? "تشغيل الصوت" : "Turn sound on") : ar ? "كتم الصوت" : "Turn sound off";

  return (
    <aside
      className="video-ad"
      aria-label={ar ? "إعلان" : "Advertisement"}
      data-lift={pathname.startsWith("/products/") || undefined}
    >
      <div className="video-ad-bar">
        <span className="video-ad-label">{ar ? "إعلان" : "Ad"} · {shown.advertiserName}</span>
        <button type="button" className="u-focus" onClick={close} aria-label={ar ? "إغلاق الإعلان" : "Close ad"}>
          <X aria-hidden="true" />
        </button>
      </div>
      <div className="video-ad-stage">
        <video
          ref={video}
          src={shown.videoUrl}
          loop
          playsInline
          preload="metadata"
          aria-label={headline}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() => setGone(true)}
        />
        <div className="video-ad-controls">
          <button type="button" className="u-focus" onClick={togglePlay} aria-label={playLabel}>
            {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </button>
          <button type="button" className="u-focus" onClick={toggleSound} aria-label={soundLabel}>
            {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
          </button>
        </div>
      </div>
      {shown.clickUrl ? (
        <a
          className="video-ad-copy u-focus"
          href={shown.clickUrl}
          rel={external ? "sponsored noopener noreferrer" : "sponsored"}
          target={external ? "_blank" : undefined}
          onClick={() => count(shown.id, "click")}
        >
          <span>{headline}</span>
          <strong>{ar ? "اعرف المزيد" : "Learn more"}</strong>
        </a>
      ) : (
        <p className="video-ad-copy">{headline}</p>
      )}
    </aside>
  );
}
