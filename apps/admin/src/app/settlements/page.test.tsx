/** What an Arabic admin reads on the settlements board. The data is a fixture; the message files are real. */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { formatCurrency } from "@avenick/utils";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";

const state = vi.hoisted(() => ({ locale: "ar" as "en" | "ar", payout: {} as Record<string, unknown> }));
vi.stubGlobal("React", React);
afterAll(() => vi.unstubAllGlobals());
vi.mock("@/lib/auth", () => ({ requireAdminSession: vi.fn() }));
vi.mock("@/components/layout/admin-layout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("./actions", () => ({ generatePayoutsForPeriod: vi.fn(), markPayoutPaid: vi.fn(), startPayoutProcessing: vi.fn() }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getLocale: async () => state.locale,
    getTranslations: async (namespace: "adminCommerce") =>
      createTranslator({ locale: state.locale, messages: state.locale === "ar" ? ar : en, namespace }),
  };
});
vi.mock("@avenick/database", () => {
  class Decimal {
    constructor(private value: number) {}
    minus(other: Decimal) { return new Decimal(this.value - other.value); }
    lte(other: Decimal) { return this.value <= other.value; }
    isZero() { return this.value === 0; }
    equals(other: Decimal) { return this.value === other.value; }
    valueOf() { return this.value; }
  }
  const payout = {
    id: "p1", currency: "SAR", status: "PENDING", amount: new Decimal(150), receivableDeducted: new Decimal(60),
    debtAtStart: new Decimal(0), debtShared: false,
    lineTotals: { gross: new Decimal(250), commission: new Decimal(40), net: new Decimal(210) },
    items: [], _count: { items: 0 }, notes: null, reference: null, processedAt: null, beneficiaryReady: true,
    seller: { id: "s1", businessNameEn: "Acme" },
    periodFrom: new Date("2026-12-01T00:00:00Z"), periodTo: new Date("2026-12-15T00:00:00Z"), createdAt: new Date("2026-12-16T00:00:00Z"),
    bankDetailsChangedAt: "2026-12-20T00:00:00.000Z", bankDetailsChangedRecently: true, bankDetailsChangedSinceTransferStarted: false,
  };
  return {
    Prisma: { Decimal },
    PayoutStatus: { PENDING: "PENDING", PROCESSING: "PROCESSING", PAID: "PAID", FAILED: "FAILED" },
    getSettlementBoard: async () => ({
      payouts: [{ ...payout, ...state.payout }], total: 1, statusTotals: [], claimable: { earliestAt: null, bySeller: [], byCurrency: [] },
    }),
  };
});

import SettlementsPage from "./page";

const render = async (searchParams: Record<string, string> = {}) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={state.locale} messages={state.locale === "ar" ? ar : en} timeZone="UTC">
      {await SettlementsPage({ searchParams: Promise.resolve(searchParams) })}
    </NextIntlClientProvider>,
  );
const date = (value: string) =>
  new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(value));

beforeEach(() => { state.locale = "ar"; state.payout = {}; });

it("shows the deducted receivable and the bank change date in Arabic", async () => {
  const html = await render();
  const copy = ar.adminCommerce.settlements;
  expect(html).toContain(copy.receivableDeducted.replace("{amount}", formatCurrency(60, "SAR", "ar")));
  expect(html).toContain(copy.record.bankChanged.replace("{date}", date("2026-12-20")));
});

it("says the nothing-left-to-pay refusal in Arabic", async () => {
  const html = await render({ payoutError: "NOTHING_LEFT_TO_PAY" });
  expect(ar.adminCommerce.settlements.nothingLeftToPay).toBeTruthy();
  expect(html).toContain(ar.adminCommerce.settlements.nothingLeftToPay);
  expect(html).not.toContain("NOTHING_LEFT_TO_PAY");
});

it.each([
  ["1", "بائع واحد ليس لديه مبلغ"],
  ["2", "بائعان ليس لديهما مبلغ"],
  ["3", "3 بائعين ليس لديهم مبلغ"],
  ["11", "11 بائعًا ليس لديهم مبلغ"],
])("counts %s sellers with nothing payable with the Arabic plural", async (unpayable, phrase) => {
  expect(await render({ ran: "1", unpayable })).toContain(phrase);
});

it("states the amount to send once a payout is with the bank", async () => {
  state.locale = "en";
  state.payout = { status: "PROCESSING" };
  const html = await render();
  expect(html).toContain(en.adminCommerce.settlements.record.amountToSend.replace("{amount}", formatCurrency(150, "SAR", "en")));
});

it("offers no transfer for a payout that refunds and debts used up", async () => {
  const { Prisma } = await import("@avenick/database");
  state.locale = "en";
  state.payout = { amount: new Prisma.Decimal(0) };
  const html = await render();
  expect(html).toContain(en.adminCommerce.settlements.record.nothingToSend);
  expect(html).not.toContain(en.adminCommerce.settlements.record.markInTransfer);
});

it("says in Arabic that a refund debt took the whole payout", async () => {
  const html = await render({ payoutError: "DEBT_TAKES_PAYOUT" });
  expect(ar.adminCommerce.settlements.debtTakesPayout).toBeTruthy();
  expect(html).toContain(ar.adminCommerce.settlements.debtTakesPayout);
  expect(html).not.toContain("DEBT_TAKES_PAYOUT");
});

it("warns harder when the bank details changed after the transfer started", async () => {
  state.locale = "en";
  state.payout = { status: "PROCESSING", bankDetailsChangedRecently: false, bankDetailsChangedSinceTransferStarted: true };
  const html = await render();
  const warning = en.adminCommerce.settlements.record.bankChangedSinceTransfer
    .replace("{date}", new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date("2026-12-20T00:00:00Z")));
  expect(html).toContain(`text-warning-ink">${warning}`);
});

it("says nothing about bank details that never changed", async () => {
  state.locale = "en";
  state.payout = { bankDetailsChangedAt: null, bankDetailsChangedRecently: false };
  const html = await render();
  expect(html).not.toContain(en.adminCommerce.settlements.record.bankChanged.split("{date}")[0]);
});

const sar = (value: number, locale: "en" | "ar") => formatCurrency(value, "SAR", locale);
const filled = (copy: string, locale: "en" | "ar", debt: number, amount: number) =>
  copy.replace("{debt}", sar(debt, locale)).replace("{amount}", sar(amount, locale));

it.each([
  ["en", "PENDING", true],
  ["ar", "PENDING", true],
  ["en", "FAILED", true],
  ["en", "FAILED", false],
] as const)("says in %s what refund debt leaves to send on a %s row (beneficiary ready: %s)", async (locale, status, beneficiaryReady) => {
  const { Prisma } = await import("@avenick/database");
  state.locale = locale;
  state.payout = { status, beneficiaryReady, debtAtStart: new Prisma.Decimal(60) };
  const copy = (locale === "ar" ? ar : en).adminCommerce.settlements.record;
  expect(copy.debtAtStart).toBeTruthy();
  expect(await render()).toContain(filled(copy.debtAtStart, locale, 60, 90));
});

it("says nothing is to be sent when refund debt takes the whole waiting payout", async () => {
  const { Prisma } = await import("@avenick/database");
  state.locale = "en";
  state.payout = { debtAtStart: new Prisma.Decimal(150) };
  const html = await render();
  const copy = en.adminCommerce.settlements.record;
  expect(copy.debtTakesAll).toBeTruthy();
  expect(html).toContain(filled(copy.debtTakesAll, "en", 150, 0));
});

it.each([
  [60, "debtSharedAtStart", 90],
  [150, "debtSharedTakesAll", 0],
] as const)("does not promise a shared debt of %s comes off this payout (%s)", async (debt, key, left) => {
  const { Prisma } = await import("@avenick/database");
  state.locale = "en";
  state.payout = { debtAtStart: new Prisma.Decimal(debt), debtShared: true };
  const html = await render();
  const copy = en.adminCommerce.settlements.record;
  expect(copy[key]).toBeTruthy();
  expect(copy[key]).toMatch(/comes off once.*if you start this one first/i);
  expect(html).toContain(filled(copy[key], "en", debt, left));
});

it.each([
  ["en", "Start the transfer before sending any money"],
  ["ar", "ابدأ التحويل قبل إرسال أي مبلغ"],
] as const)("tells the %s admin after a run to start the transfer before sending", async (locale, phrase) => {
  state.locale = locale;
  expect(await render({ ran: "1", generated: "1" })).toContain(phrase);
});

it.each([
  ["en", "PENDING"],
  ["ar", "PENDING"],
  ["en", "FAILED"],
  ["ar", "FAILED"],
] as const)("tells the %s admin to start before sending on a %s row with no debt yet", async (locale, status) => {
  state.locale = locale;
  state.payout = { status };
  const copy = (locale === "ar" ? ar : en).adminCommerce.settlements.record;
  expect(copy.startFirst).toBeTruthy();
  expect(await render()).toContain(copy.startFirst);
});

it.each([
  ["a debt note already says it", { debtAtStart: 60 }],
  ["the debt takes it all", { debtAtStart: 150 }],
  ["the transfer is under way", { status: "PROCESSING" }],
  ["no transfer can be started", { beneficiaryReady: false }],
  ["a failed transfer cannot be retried", { status: "FAILED", beneficiaryReady: false }],
  ["nothing is left to send", { amount: 0 }],
] as const)("does not add the start-first line when %s", async (_, overrides) => {
  const { Prisma } = await import("@avenick/database");
  state.locale = "en";
  state.payout = Object.fromEntries(Object.entries(overrides).map(([key, value]) =>
    [key, typeof value === "number" ? new Prisma.Decimal(value) : value]));
  const copy = en.adminCommerce.settlements.record;
  expect(copy.startFirst).toBeTruthy();
  expect(await render()).not.toContain(copy.startFirst);
});
