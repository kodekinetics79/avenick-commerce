// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
const navigation = vi.hoisted(() => ({ path: "/products", push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.path,
  useRouter: () => navigation,
}));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
import { SellerLayout, NAV_GROUPS } from "../layout/seller-layout";
import { CommandPalette } from "../command-palette";
import { NotificationBell } from "../notification-bell";
import { ToastProvider } from "../toast";
let root: Root;
let host: HTMLDivElement;
let fetcher: ReturnType<typeof vi.fn>;
const data = {
  data: {
    items: [
      {
        id: "n1",
        type: "RFQ",
        titleEn: "Recorded reply",
        titleAr: "رد مسجل",
        bodyEn: "Reply body",
        bodyAr: null,
        isRead: false,
        createdAt: "2026-12-26T10:00:00Z",
      },
    ],
    unread: 1,
  },
};
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  fetcher = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ data: { items: [], unread: 0 } }) });
  vi.stubGlobal("fetch", fetcher);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  navigation.path = "/products";
  navigation.push.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render(node: React.ReactNode, locale = "en") {
  await act(async () =>
    root.render(
      <NextIntlClientProvider locale={locale} messages={locale === "ar" ? ar : en} timeZone="UTC">
        {node}
      </NextIntlClientProvider>,
    ),
  );
}
async function click(element: Element | null) {
  expect(element).not.toBeNull();
  await act(async () => (element as HTMLElement).click());
}
async function openPalette() {
  await act(async () => window.dispatchEvent(new Event("open-command-palette")));
}

// Voice control users say what they see, so a header button's name must hold the words it shows.
// axe (WCAG 2.5.3) also drops anything in parentheses before comparing.
describe("header button names", () => {
  it("shows no words the account button's name lacks", async () => {
    await render(<SellerLayout permissions={["*"]} sellerName="Desert Supplies">Home</SellerLayout>);
    const button = host.querySelector('button[aria-label="Account menu for Desert Supplies"]');
    expect(button?.textContent).toBe("Desert Supplies");
    expect(button?.querySelector(".seller-mark")?.getAttribute("data-initial")).toBe("D");
  });
  it.each([
    ["en", "Notifications, 1 unread"],
    ["ar", "الإشعارات، 1 غير مقروءة"],
  ])("keeps the unread count in the bell's name (%s)", async (locale, name) => {
    fetcher.mockResolvedValue({ ok: true, json: async () => data });
    await render(
      <ToastProvider>
        <NotificationBell />
      </ToastProvider>,
      locale,
    );
    expect(host.querySelector("button")?.getAttribute("aria-label")).toBe(name);
  });
});

describe("Task 8 capability navigation", () => {
  it("does not offer unauthorized header or account routes to catalog staff", async () => {
    await render(<SellerLayout permissions={["catalog.view"]} performance={null}>Catalog</SellerLayout>);
    await click(host.querySelector('button[aria-label="Account menu"]'));
    for (const route of ["/messages", "/performance", "/settings"])
      expect(host.querySelector(`a[href="${route}"]`)).toBeNull();
    expect(host.querySelector('a[href="/products"]')).not.toBeNull();
  });
  it("offers team management to the owner only, in the sidebar and the palette", async () => {
    await render(<SellerLayout permissions={["settings.manage"]}>Staff</SellerLayout>);
    await openPalette();
    expect(host.querySelector('a[href="/team"]')).toBeNull();
    expect([...host.querySelectorAll('[role="option"]')].some((x) => x.textContent === "Team")).toBe(false);
    await render(<SellerLayout permissions={["*"]}>Owner</SellerLayout>);
    expect(host.querySelector('a[href="/team"]')).not.toBeNull();
    expect([...host.querySelectorAll('[role="option"]')].some((x) => x.textContent === "Team")).toBe(true);
  });
  it("keeps owner shortcuts and marks only the most specific current route", async () => {
    navigation.path = "/quotes/submit";
    await render(<SellerLayout permissions={["*"]}>Quote</SellerLayout>);
    await click(host.querySelector('button[aria-label="Account menu"]'));
    for (const route of ["/messages", "/performance", "/settings"])
      expect(host.querySelector(`a[href="${route}"]`)).not.toBeNull();
    expect(
      [...host.querySelectorAll('nav a[aria-current="page"]')].map((a) => a.getAttribute("href")),
    ).toEqual(["/quotes/submit"]);
  });
  it.each(["en", "ar"])(
    "lets every sidebar destination be found from the keyboard palette (%s)",
    async (locale) => {
      await render(<CommandPalette permissions={["*"]} />, locale);
      await openPalette();
      const messages = locale === "ar" ? ar : en;
      const labels = [...host.querySelectorAll('[role="option"]')].map((x) => x.textContent);
      for (const item of NAV_GROUPS.flatMap((g) => g.items))
        expect(labels).toContain(
          messages.sellerShell.nav.items[
            item.labelKey as keyof typeof messages.sellerShell.nav.items
          ],
        );
    },
  );
  it("offers only implemented actions, not an ignored AI query parameter", async () => {
    await render(<CommandPalette permissions={["rfqs.view"]} />);
    await openPalette();
    expect(
      [...host.querySelectorAll('[role="option"]')].some((x) => x.textContent === "AI assist"),
    ).toBe(false);
  });
  it("requires both catalog and pricing grants for Add a product", async () => {
    await render(<CommandPalette permissions={["catalog.manage"]} />);
    await openPalette();
    expect(host.textContent).not.toContain("Add a product");
  });
});

describe("buyer message threads", () => {
  it.each([["en", "Messages, 3 unread"], ["ar", "الرسائل، 3 غير مقروءة"]])(
    "shows the unread count on the top bar messages button (%s)",
    async (locale, label) => {
      await render(<SellerLayout permissions={["*"]} performance={null} unreadMessages={3}>Home</SellerLayout>, locale);
      const button = host.querySelector('.seller-topbar-actions a[href="/messages"]');
      expect(button?.getAttribute("aria-label")).toBe(label);
    },
  );
});

describe("Task 8 notification recovery", () => {
  it("announces loading instead of a false empty inbox while the initial request is pending", async () => {
    fetcher.mockReturnValue(new Promise(() => {}));
    await render(
      <ToastProvider>
        <NotificationBell />
      </ToastProvider>,
    );
    await click(host.querySelector('button[aria-label="Notifications"]'));
    expect(host.textContent).not.toContain("No notifications on this account.");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Loading notifications");
  });
  it("shows a refresh failure and retry even when previously loaded rows exist", async () => {
    fetcher
      .mockResolvedValueOnce({ ok: true, json: async () => data })
      .mockResolvedValue({ ok: false, status: 503 });
    await render(
      <ToastProvider>
        <NotificationBell />
      </ToastProvider>,
    );
    await click(host.querySelector('button[aria-label="Notifications, 1 unread"]'));
    expect(host.textContent).toContain("Notifications could not be loaded.");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    const retry = [...host.querySelectorAll("button")].find((x) => x.textContent === "Try again");
    fetcher.mockResolvedValue({ ok: true, json: async () => data });
    await click(retry!);
    expect(host.textContent).not.toContain("Notifications could not be loaded.");
    expect(host.textContent).toContain("Recorded reply");
  });
  it("removes cached notifications after authorization is lost", async () => {
    fetcher
      .mockResolvedValueOnce({ ok: true, json: async () => data })
      .mockResolvedValue({ ok: false, status: 403 });
    await render(<NotificationBell />);
    await click(host.querySelector('button[aria-label="Notifications, 1 unread"]'));
    expect(host.textContent).not.toContain("Recorded reply");
    expect(host.querySelector('button[aria-label="Notifications"]')).not.toBeNull();
  });
  it("clears cached rows when marking read is refused after permission withdrawal", async () => {
    fetcher.mockResolvedValue({ ok: true, json: async () => data });
    await render(
      <ToastProvider>
        <NotificationBell />
      </ToastProvider>,
    );
    await click(host.querySelector('button[aria-label="Notifications, 1 unread"]'));
    fetcher.mockResolvedValue({ ok: false, status: 403 });
    await click(
      [...host.querySelectorAll("button")].find((x) => x.textContent?.includes("Mark all read"))!,
    );
    expect(host.textContent).not.toContain("Recorded reply");
    expect(host.textContent).toContain("Notifications could not be loaded.");
  });
  it("uses Arabic notification recovery text", async () => {
    fetcher.mockResolvedValue({ ok: false, status: 503 });
    await render(<NotificationBell />, "ar");
    await click(host.querySelector(`button[aria-label="${ar.sellerShell.notifications.trigger}"]`));
    expect(host.textContent).toContain(ar.sellerShell.notifications.error.headline);
  });
});

it("does not claim unread state when a failed mark response is followed by confirmed read state", async () => {
  fetcher.mockResolvedValue({ ok: true, json: async () => data });
  await render(<ToastProvider><NotificationBell /></ToastProvider>);
  await click(host.querySelector('button[aria-label="Notifications, 1 unread"]'));
  fetcher.mockRejectedValueOnce(new Error("lost response")).mockResolvedValue({ ok: true, json: async () => ({ data: { items: data.data.items.map(n => ({ ...n, isRead: true })), unread: 0 } }) });
  await click([...host.querySelectorAll("button")].find(x => x.textContent?.includes("Mark all read"))!);
  expect(host.querySelector('button[aria-label="Notifications"]')).not.toBeNull();
  expect(host.textContent).not.toContain("They are still unread.");
  expect(host.textContent).toContain("The change could not be confirmed.");
});

// WCAG 2.5.3 (label in name): voice control users say what they see.
describe("spoken names keep the visible text", () => {
  it("does not add a decorative initial to the account button's text", async () => {
    await render(<SellerLayout permissions={["*"]} sellerName="Noor Supplies">Home</SellerLayout>);
    const trigger = host.querySelector('button[aria-label="Account menu for Noor Supplies"]');
    expect(trigger?.textContent).toBe("Noor Supplies");
  });
  // Assistive-technology checkers drop bracketed text from a name, so a count
  // in brackets is visible on screen but missing from what can be spoken.
  it.each([en, ar])("keeps the count outside brackets", (messages) => {
    const { messagesUnread, navItemWithCount } = messages.sellerShell.shell;
    for (const label of [messagesUnread, navItemWithCount, messages.sellerShell.notifications.triggerUnread])
      expect(label.replace(/\([^()]*\)/g, "")).toContain("{count}");
  });
});
