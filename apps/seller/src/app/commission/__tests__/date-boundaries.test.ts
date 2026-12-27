import { afterEach, expect, it, vi } from "vitest";
import { formatCalendarDate, formatMonth } from "@/lib/localized-date";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("formats the UTC month and year boundaries used by the commission ledger", () => {
  vi.stubEnv("TZ", "Asia/Dubai");
  const record = new Date("2026-12-15T12:00:00.000Z");
  const monthStart = new Date(Date.UTC(record.getUTCFullYear(), record.getUTCMonth(), 1));
  const yearStart = new Date(Date.UTC(record.getUTCFullYear(), 0, 1));
  expect(monthStart.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  expect(formatMonth(monthStart, "en")).toBe("Dec 2026");
  expect(formatCalendarDate(yearStart, "en")).toBe("Jan 1, 2026");
});
