"use client";

import * as React from "react";
import { BrandMark } from "@avenick/ui";
import { platformName } from "@avenick/utils/portal-config";
import { ThreeBrandMark } from "@/components/home/three-brand-mark";

function StaticScene() {
  return <div data-category-scene-fallback className="category-scene-static" aria-hidden="true"><BrandMark name={platformName()} size={144} /></div>;
}

class SceneBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? <StaticScene /> : this.props.children; }
}

/** A decorative enhancement; rendering failures must never hide catalog navigation. */
export function CategoryScene() {
  return <div className="category-scene" aria-hidden="true"><SceneBoundary><ThreeBrandMark /></SceneBoundary></div>;
}
