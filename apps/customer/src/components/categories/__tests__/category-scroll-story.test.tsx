// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CategoryScrollStory } from "../category-scroll-story";
vi.mock("../category-scene", () => ({ CategoryScene: () => null }));
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("keeps every step readable as document text", () => {
  render(<CategoryScrollStory eyebrow="Source" title="Process" description="Steps" steps={[{ title: "Specify", body: "Say what you need." }, { title: "Compare", body: "Line quotes up." }]} />);
  expect(screen.getByRole("heading", { level: 2, name: "Process" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 3, name: "Specify" })).toBeTruthy();
  expect(screen.getByText("Line quotes up.")).toBeTruthy();
});
