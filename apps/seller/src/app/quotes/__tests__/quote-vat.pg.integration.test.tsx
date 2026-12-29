// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { beforeAll, expect, it, vi } from "vitest";
import { createRFQ, db, getSellerRfqQuoteWorkspace } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
import en from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({ submit: vi.fn(async (_prev: unknown, _form: FormData) => ({})), context: vi.fn() }));
vi.mock("../actions", () => ({ submitQuoteAction: mocks.submit }));
vi.mock("@/lib/seller-server", () => ({ getServerSellerContext: mocks.context, sellerHasPermission: () => true }));
import { QuoteForm } from "../submit/quote-form";
import { POST } from "../../api/seller/rfqs/[id]/quotes/route";

const run = integrationSuite();
const stamp = `quote-vat-${Date.now()}`;

run("quote VAT defaults", () => {
  let buyerId = "", ownerId = "", sellerId = "", productId = "";
  beforeAll(async () => {
    const mk = (tag: string, role: "CONSUMER" | "SELLER_OWNER") => db.user.create({ data: { email: `${stamp}-${tag}@example.test`, firstName: "Vat", lastName: tag, role, status: "ACTIVE" } });
    buyerId = (await mk("buyer", "CONSUMER")).id;
    ownerId = (await mk("seller", "SELLER_OWNER")).id;
    sellerId = (await db.sellerProfile.create({ data: { userId: ownerId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })).id;
    const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp, isActive: true } });
    productId = (await db.product.create({ data: { sellerId, categoryId: category.id, sku: stamp, slug: stamp, nameEn: "Valve", nameAr: "صمام", status: "ACTIVE", isPubliclyDiscoverable: true, isB2BEnabled: true,
      prices: { create: { type: "B2B", currency: "AED", price: 100, vatRate: 5 } } } })).id;
  });

  async function openForm() {
    vi.stubGlobal("React", React);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const rfq = await createRFQ({ buyerId, inviteSellerIds: [sellerId], items: [{ nameEn: "Valve", quantity: 2, productId }] });
    const workspace = (await getSellerRfqQuoteWorkspace({ rfqId: rfq.id, sellerId }))!;
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <QuoteForm rfqId={rfq.id} currency="AED" products={workspace.products as never} latestQuote={null}
          defaultValidUntil={new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)}
          items={rfq.items.map((item) => ({ id: item.id, nameEn: item.nameEn, quantity: item.quantity, notes: null }))} />
      </NextIntlClientProvider>));

    async function type(selector: string, value: string) {
      const element = container.querySelector(selector) as HTMLInputElement | HTMLSelectElement;
      expect(element, `setup: no ${selector}`).toBeTruthy();
      const proto = element.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      await act(async () => {
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
        element.dispatchEvent(new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      });
    }
    return { rfq, root, container, type };
  }

  it("records the statutory rate when the seller leaves the VAT fields untouched", async () => {
    const { rfq, root, container, type } = await openForm();
    // The seller does what the form asks for: product and price, plus a freight charge. No VAT field is touched.
    await type("select", productId);
    await type(`#price-${rfq.items[0]!.id}`, "100");
    const freight = [...container.querySelectorAll("input")].find((input) => /freight/i.test(input.id) && !/vat/i.test(input.id));
    expect(freight, "setup: freight input").toBeTruthy();
    await type(`#${freight!.id}`, "50");
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

    if (!mocks.submit.mock.calls.length) {
      // Refusing until VAT is stated is correct behaviour too, but only if VAT is the reason.
      expect([...container.querySelectorAll('[aria-invalid="true"]')].map((el) => el.id).join()).toMatch(/vat/i);
      return;
    }
    const payload = JSON.parse(mocks.submit.mock.calls[0]![1].get("payload") as string);
    mocks.context.mockResolvedValue({ userId: ownerId, seller: { id: sellerId, businessNameEn: "S", tier: "STANDARD" } });
    const response = await POST(new Request("http://localhost/q", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), { params: Promise.resolve({ id: rfq.id }) });
    expect(response.status).toBe(201);
    const quote = await db.rFQQuote.findFirstOrThrow({ where: { rfqId: rfq.id } });
    expect({ subtotal: Number(quote.subtotal), vatAmount: Number(quote.vatAmount), freightVatAmount: Number(quote.freightVatAmount) })
      .toEqual({ subtotal: 200, vatAmount: 10, freightVatAmount: 2.5 });
    await act(async () => root.unmount());
  });

  it("refuses an emptied VAT field instead of treating it as zero", async () => {
    mocks.submit.mockClear();
    const { rfq, root, container, type } = await openForm();
    await type("select", productId);
    await type(`#price-${rfq.items[0]!.id}`, "100");
    await type(`#vat-${rfq.items[0]!.id}`, "");
    await type("#quote-freight-vat", "");
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(mocks.submit).not.toHaveBeenCalled();
    expect([...container.querySelectorAll('[aria-invalid="true"]')].map((el) => el.id))
      .toEqual([`vat-${rfq.items[0]!.id}`, "quote-freight-vat"]);
    await act(async () => root.unmount());
    container.remove();
  });

  it("offers the currency's home rate, keeps a zero-rated price at zero, and offers none where there is no home rate", async () => {
    const rates = async (currency: "AED" | "SAR" | "QAR" | "USD") => {
      const rfq = await createRFQ({ buyerId, currency, inviteSellerIds: [sellerId], items: [{ nameEn: "Custom part", quantity: 1 }] });
      const workspace = (await getSellerRfqQuoteWorkspace({ rfqId: rfq.id, sellerId }))!;
      return [workspace.defaultVatRate, workspace.products.find((product) => product.id === productId)!.vatRate];
    };
    expect(await rates("AED")).toEqual([5, 5]);
    expect(await rates("SAR")).toEqual([15, 15]);
    expect(await rates("QAR")).toEqual([0, 0]);
    expect(await rates("USD")).toEqual([null, null]);
    // A SAR row stored at the column default (5) must not pull the quote down from 15.
    const sar = await db.productPrice.create({ data: { productId, type: "B2B", currency: "SAR", price: 100 } });
    expect(Number(sar.vatRate), "setup: the column default").toBe(5);
    expect(await rates("SAR")).toEqual([15, 15]);
    await db.productPrice.update({ where: { id: sar.id }, data: { vatRate: 0 } });
    expect(await rates("SAR")).toEqual([15, 0]);
  });
});
