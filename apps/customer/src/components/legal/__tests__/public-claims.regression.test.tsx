// @vitest-environment jsdom

import * as React from "react";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import ar from "../../../../messages/ar.json";

const locale = vi.hoisted(() => ({ value: "en" as string }));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: locale.value }) }),
}));
vi.mock("next-intl/server", () => ({ getRequestConfig: (build: unknown) => build }));
vi.mock("next-intl", () => ({
  useLocale: () => locale.value,
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values?.number ? `${key} ${values.number}` : key,
}));
vi.mock("@/components/layout/main-layout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// The app sources carry no React import: Next compiles JSX with the automatic
// runtime, and this suite's transform uses the classic one.
vi.stubGlobal("React", React);

const srcRoot = resolve(__dirname, "../../..");
const source = (path: string) =>
  readFileSync(join(srcRoot, path), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

beforeEach(() => {
  locale.value = "en";
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("claims the platform cannot back", () => {
  it("does not say the trading entity is named on the confirmation or in the terms", () => {
    const page = source("app/contact/page.tsx");
    expect(page).not.toMatch(/named on your order confirmation/i);
    expect(page).not.toMatch(/يُذكر الكيان التجاري/);
  });

  it("claims no verified, official or exactly matched imagery, and no 'trusted' marketplace", () => {
    const home = (tree: typeof en) =>
      [
        tree.home.heroDesc,
        tree.home.marketPulseVerified,
        tree.home.marketPulseVerifiedBasis,
        tree.home.catalogHighlightsSub,
      ].join(" ");
    expect(home(en)).not.toMatch(/trusted|verified|official|exact|matched/i);
    expect(home(ar)).not.toMatch(/موثوق|موثّق|الرسمي|رسمية|الدقيق|مطابقة/);
  });

  it("asks for what registration requires: a CR number, with VAT optional", () => {
    const terms = source("app/terms/page.tsx");
    expect(terms).not.toMatch(/VAT certificate|شهادة ضريبة/);
    expect(terms).toMatch(/VAT registration number is optional/);
    expect(terms).toMatch(/رقم التسجيل في ضريبة القيمة المضافة فاختياري/);
    expect(source("app/privacy/page.tsx")).not.toMatch(/VAT certificate|شهادة ضريبة/);
  });

  it("describes what accepting a quotation does: a company award raises a PO, a personal one does not", () => {
    const terms = source("app/terms/page.tsx");
    expect(terms).not.toMatch(/does not currently create an order or Purchase Order/i);
    expect(terms).not.toMatch(/لكنه لا ينشئ حالياً طلباً أو أمر شراء/);
    expect(terms).toMatch(/creates a Purchase Order \(PO\) at the quoted prices/);
    expect(terms).toMatch(/no order or PO is created/);
    expect(terms).toMatch(/تنشئ المنصة أمر شراء \(PO\) بالأسعار المعروضة/);
  });

  it("does not say that opening an order attaches it to a ticket", () => {
    const contact = source("app/contact/page.tsx");
    expect(contact).not.toMatch(/ticket is then attached|تُربط التذكرة به/);
    expect(contact).toMatch(/order reference/);
    expect(contact).toMatch(/رقم مرجع الطلب/);
  });

  it("claims no customs processing, and names the technical data that is recorded", () => {
    const privacy = source("app/privacy/page.tsx");
    expect(privacy).not.toMatch(/custom(s)? declarations|الإقرارات الجمركية/);
    expect(privacy).toMatch(/IP address/);
    expect(privacy).toMatch(/عنوان IP/);
    expect(privacy).toMatch(/on behalf of a seller business are kept/);
  });

  it.each(["terms", "privacy"])("/%s does not treat use of the site as consent", (page) => {
    const text = source(`app/${page}/page.tsx`);
    expect(text).not.toMatch(/you consent|by (registering for, )?accessing( or using)?|must not access|please do not use/i);
    expect(text).not.toMatch(/فإنكم توافقون|يرجى عدم استخدام|عدم الدخول إلى المنصة/);
  });
});

describe("privacy policy", () => {
  async function privacy(lang: "en" | "ar") {
    locale.value = lang;
    const { default: Page } = await import("@/app/privacy/page");
    return renderToStaticMarkup(await Page());
  }

  it("names who processes data, in both languages", async () => {
    for (const html of [await privacy("en"), await privacy("ar")]) {
      for (const name of ["Vercel", "Render", "Neon", "Upstash", "Resend", "Google Fonts"]) {
        expect(html).toContain(name);
      }
    }
  }, 30_000);

  it("states the view count, self-service download, assisted deletion and the Saudi rights", async () => {
    const english = await privacy("en");
    expect(english).toMatch(/nothing that identifies you/);
    expect(english).toMatch(/download your data from your account page/);
    expect(english).toMatch(/carried out by an administrator/);
    expect(english).toMatch(/Saudi Arabia/);
    expect(english).toMatch(/Personal Data Protection Law/);

    const arabic = await privacy("ar");
    expect(arabic).toMatch(/لا يتضمن أي شيء يدل على هويتكم/);
    expect(arabic).toMatch(/تنزيل بياناتكم من صفحة حسابكم/);
    expect(arabic).toMatch(/المملكة العربية السعودية/);
    expect(arabic).toMatch(/نظام حماية البيانات الشخصية/);
  });
});

describe("cookie policy lists every key the storefront writes", () => {
  const sources = readdirSync(srcRoot, { recursive: true, encoding: "utf8" }).filter(
    (path) => /\.tsx?$/.test(path) && !/__tests__|\.test\./.test(path) && !path.startsWith("app/cookies/"),
  );
  const all = sources.map(source).join("\n");
  const policy = source("app/cookies/page.tsx");

  const keys = [
    "avenick-cart",
    "avenick-wishlist",
    "avenick-theme",
    "avenick-commerce-owner",
    "avenick.storage-consent.v1",
    "avenick.discovery.trail.v1",
    "avenick.discovery.dismissed.v1",
    "avenick-checkout-draft",
    "avenick-creation-attempt-v1",
    "avenick-float-",
    "AVENICK_LOCALE",
    "avenick.customer.session-token",
    "avenick.customer.callback-url",
    "avenick.customer.csrf-token",
  ];

  it.each(keys)("%s", (key) => {
    expect(policy).toContain(key);
  });

  it("has no storage key in the source that the list above misses", () => {
    const literals = new Set(
      [...all.matchAll(/["'`](avenick(?:[-.][a-z0-9]+)+-?)(?=["'`:$])/g)].map((match) => match[1]!),
    );
    // Not stored values: a CSS class, a download filename, the telemetry service
    // name, and a probe history-storage writes and removes in the same breath.
    for (const other of ["avenick-marketplace", "avenick-data-export-", "avenick-customer", "avenick.discovery.probe"]) {
      literals.delete(other);
    }
    const listed = (literal: string) => keys.some((key) => literal === key || literal.startsWith(key));
    expect([...literals].filter((literal) => !listed(literal))).toEqual([]);
  });
});

describe("footer", () => {
  async function footer() {
    const { Footer } = await import("@/components/layout/footer");
    return render(<Footer />);
  }

  it("reaches the returns policy, the accessibility page and the cookie settings", async () => {
    const { container, getByRole } = await footer();
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/returns-policy");
    expect(hrefs).toContain("/accessibility");
    expect(getByRole("button", { name: "Change cookie choices" })).toBeTruthy();
  });

  it("shows registration numbers only when the deployment sets them", async () => {
    const unset = await footer();
    expect(unset.container.textContent).not.toMatch(/crNumber|vatNumber/);
    cleanup();

    vi.stubEnv("NEXT_PUBLIC_COMPANY_CR_NUMBER", "CR-TEST-1");
    vi.stubEnv("NEXT_PUBLIC_COMPANY_VAT_NUMBER", "VAT-TEST-2");
    const set = await footer();
    expect(set.container.textContent).toContain("crNumber CR-TEST-1");
    expect(set.container.textContent).toContain("vatNumber VAT-TEST-2");
  });
});

describe("company registration", () => {
  it("is null until configured, and trims what is", async () => {
    const { companyRegistration } = await import("@/lib/company");
    vi.stubEnv("NEXT_PUBLIC_COMPANY_CR_NUMBER", "");
    vi.stubEnv("NEXT_PUBLIC_COMPANY_VAT_NUMBER", "  ");
    expect(companyRegistration()).toEqual({ crNumber: null, vatNumber: null });
    vi.stubEnv("NEXT_PUBLIC_COMPANY_CR_NUMBER", " CR-TEST-1 ");
    expect(companyRegistration()).toEqual({ crNumber: "CR-TEST-1", vatNumber: null });
  });

  it("appears on the contact page only when set", async () => {
    const { default: Page } = await import("@/app/contact/page");
    expect(renderToStaticMarkup(await Page())).not.toContain("Commercial registration");

    vi.stubEnv("NEXT_PUBLIC_COMPANY_CR_NUMBER", "CR-TEST-1");
    vi.stubEnv("NEXT_PUBLIC_COMPANY_VAT_NUMBER", "VAT-TEST-2");
    const english = renderToStaticMarkup(await Page());
    expect(english).toContain("CR-TEST-1");
    expect(english).toContain("VAT-TEST-2");
    locale.value = "ar";
    expect(renderToStaticMarkup(await Page())).toContain("السجل التجاري");
  });
});

describe("accessibility page", () => {
  it("is routable, public and in the sitemap", async () => {
    const { KNOWN_TOP_LEVEL_SEGMENTS } = await import("@/lib/route-segments");
    const { SITEMAP_STATIC_PATHS } = await import("@/components/seo/sitemap-entries");
    const middleware = readFileSync(join(srcRoot, "../../../packages/auth/src/middleware.ts"), "utf8");
    expect(existsSync(join(srcRoot, "app/accessibility/page.tsx"))).toBe(true);
    expect(KNOWN_TOP_LEVEL_SEGMENTS).toContain("accessibility");
    expect(SITEMAP_STATIC_PATHS).toContain("/accessibility");
    expect(middleware).toMatch(/^\s*"\/accessibility",$/m);
  });

  it("states an aim rather than conformance, and how to report a barrier, in both languages", async () => {
    const { default: Page } = await import("@/app/accessibility/page");
    const english = renderToStaticMarkup(await Page());
    expect(english).toMatch(/aim/i);
    expect(english).toContain("WCAG");
    expect(english).toMatch(/do not claim/);
    expect(english).toContain('href="/support"');
    locale.value = "ar";
    const arabic = renderToStaticMarkup(await Page());
    expect(arabic).toContain("WCAG");
    expect(arabic).toMatch(/لا ندّعي/);
    expect(arabic).toContain('href="/support"');
  });
});

describe("request locale", () => {
  it.each([
    ["ar", "ar"],
    ["en", "en"],
    ["../../package", "en"],
    ["fr", "en"],
  ])("cookie %s resolves to %s", async (cookie, expected) => {
    locale.value = cookie;
    const { default: build } = await import("@/i18n/request");
    const config = await (build as unknown as () => Promise<{ locale: string; messages: unknown }>)();
    expect(config.locale).toBe(expected);
    expect(config.messages).toEqual(expected === "ar" ? ar : en);
  });
});
