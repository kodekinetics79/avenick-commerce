// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { CategoryScene } from "../category-scene";
vi.mock("@/components/home/three-brand-mark",()=>({ThreeBrandMark:()=>{throw new Error("WebGL unavailable");}}));
afterEach(()=>{cleanup();vi.restoreAllMocks();});
describe("category scene isolation",()=>{
 it("retains the category page when Three.js fails",()=>{
  vi.spyOn(console,"error").mockImplementation(()=>{});
  render(<div><h1>Browse categories</h1><CategoryScene /></div>);
  expect(screen.getByRole("heading",{name:"Browse categories"})).toBeTruthy();
  expect(document.querySelector('[data-category-scene-fallback]')).toBeTruthy();
 });
});
