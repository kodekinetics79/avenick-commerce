// @vitest-environment jsdom

import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProductCard } from "../product-card";

const push = vi.fn();

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    `${key}${values ? `:${JSON.stringify(values)}` : ""}`,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/products",
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => push.mockClear());
afterEach(cleanup);

/** A tile shaped like the live catalogue: no inventory record, no price in this channel. */
const quoteOnly = {
  id: "p1",
  slug: "receptacle-16a",
  nameEn: "Industrial receptacle 16 A",
  nameAr: "مقبس صناعي 16 أمبير",
  sku: "PILOT-MENNEKES-130-0030420",
  sellerId: "seller-1",
  priceTiered: false,
  inStock: false,
  availabilityStatus: "UNCONFIRMED" as const,
  category: "Wiring devices & receptacles",
  locale: "en" as const,
};

/**
 * The tile a buyer actually meets.
 *
 * THE DEFECT. Every tile on the live storefront printed "Price on request",
 * then "Availability unconfirmed", then a button reading "Request
 * availability". The catalogue holds no inventory rows and no consumer prices,
 * so the list DTO marks every product UNCONFIRMED with `inStock: false` — and
 * the purchase rule put stock ahead of price for anything not in stock, whether
 * the stock was recorded as zero or never recorded at all. The buyer was asked
 * about the one thing that was not their question.
 */
describe("ProductCard on a quote-only catalogue", () => {
  it("asks for a quote when neither price nor stock is known", () => {
    render(<ProductCard {...quoteOnly} />);
    const button = screen.getByRole("button", { name: /requestQuote/ });
    expect(screen.queryByRole("button", { name: /requestAvailability/ })).toBeNull();

    fireEvent.click(button);
    // The RFQ contract is unchanged: only the words moved.
    expect(push).toHaveBeenCalledWith("/quotes/new?product=p1");
  });

  /**
   * WCAG 2.5.3. The product link wrapped the whole tile and was then renamed
   * "View <product>", so the words on screen were not in its name (axe
   * label-content-name-mismatch). It lies over the tile and holds no text.
   */
  it("names the product link without contradicting the text on the tile", () => {
    render(<ProductCard {...quoteOnly} />);
    const link = screen.getByRole("link", { name: /viewProduct/ });
    expect(link.textContent).toBe("");
    expect(link.getAttribute("href")).toBe("/products/receptacle-16a");
  });

  it("keeps asking about availability for a priced product whose stock is unknown, and never carts it", () => {
    render(<ProductCard {...quoteOnly} price={120} currency="AED" vatRate={5} />);
    expect(screen.getByRole("button", { name: /requestAvailability/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /addToCart/ })).toBeNull();
  });

  /**
   * THE RECORD. The category and the SKU shared one row, the SKU could not
   * shrink, and the catalogue's SKUs run to thirty monospace characters — so
   * the category measured 0px on every phone tile and the SKU ran past the
   * tile's clipped edge. Layout is not measurable here; what is, is the rule the
   * fix rests on: the purchase-order identifier is printed whole and nothing
   * on its way up to the card is allowed to cut it with an ellipsis or a clamp.
   */
  it("prints the whole SKU and never truncates it", () => {
    const { container } = render(<ProductCard {...quoteOnly} />);
    const sku = [...container.querySelectorAll("span")].find((el) =>
      [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent === quoteOnly.sku),
    );
    expect(sku, "the SKU is not printed whole").toBeTruthy();

    for (let el: HTMLElement | null = sku!; el && el !== container; el = el.parentElement) {
      expect(el.className, `an ancestor of the SKU cuts it: <${el.tagName.toLowerCase()} class="${el.className}">`).not.toMatch(
        /(^|\s)(truncate|text-ellipsis|line-clamp-\d)(\s|$)/,
      );
    }
    expect(screen.getByText(quoteOnly.category)).toBeTruthy();
  });

  it("shows the manufacturer part number that can match a catalogue search", () => {
    render(<ProductCard {...quoteOnly} manufacturerPartNumber="1145A" />);
    expect(screen.getByText("1145A")).toBeTruthy();
  });

  it("leaves the eyebrow out, not blank, when there is nothing to file it under", () => {
    const { container } = render(<ProductCard {...quoteOnly} category={undefined} />);
    expect(container.querySelector(".u-micro")).toBeNull();
  });

  /**
   * THE BUTTON ON A PHONE. At 390px a 2-up tile's button is 141px wide. The
   * icon, its gap and "Request availability" measured 143px, so the label ran
   * through both paddings to the border, and at 360px it ran past it.
   *
   * The first fix stepped the padding down below `sm`. That cannot move a
   * centred label that does not wrap: once the label is wider than the padding
   * box it overflows evenly on both sides. The fix was checked only on a
   * sandbox where every tile read "Request a quote", so it looked right and
   * left the long label where it was. The icon is what shortens the content,
   * and it is decoration, so below `sm` it is hidden. jsdom cannot measure
   * layout, so this test holds what the measured fix rests on: every label
   * the tile can show keeps its icon out of the phone layout, and hides it
   * from assistive technology everywhere.
   */
  it.each([
    ["requestAvailability", { price: 120, currency: "AED", vatRate: 5 }],
    ["requestQuote", {}],
    ["addToCart", { price: 120, currency: "AED", vatRate: 5, inStock: true, availabilityStatus: "IN_STOCK" as const }],
    ["selectOptions", { hasVariants: true, inStock: true, availabilityStatus: "IN_STOCK" as const }],
  ])("the %s button drops its icon below sm, not its words", (label, props) => {
    render(<ProductCard {...quoteOnly} {...props} />);
    const button = screen.getByRole("button", { name: new RegExp(label) });
    const icon = button.querySelector("svg");
    expect(icon, "the tile's action has no icon to check").toBeTruthy();
    expect(icon!.getAttribute("class") ?? "").toMatch(/(^|\s)max-sm:hidden(\s|$)/);
    expect(icon!.getAttribute("aria-hidden")).toBe("true");
    expect(button.className).not.toMatch(/(^|\s)(whitespace-normal|flex-wrap|h-auto)(\s|$)/);
  });
});

describe("product card price agrees with the product detail headline", () => {
  it("shows the VAT-inclusive consumer amount", () => {
    render(<ProductCard {...quoteOnly} price={100} currency="AED" vatRate={5} inStock />);
    expect(screen.getByText("AED 105.00")).toBeTruthy();
    expect(screen.getByText("inclVat")).toBeTruthy();
  });
  it("retains the explicitly exclusive business amount", () => {
    render(<ProductCard {...quoteOnly} price={100} currency="AED" vatRate={5} inStock isB2B />);
    expect(screen.getByText("AED 100.00")).toBeTruthy();
    expect(screen.getByText('vatExcl:{"rate":"5"}')).toBeTruthy();
  });
});

it.each(["B2C", "B2B"] as const)("does not offer a retained price for a disabled %s catalog channel", async (channel) => {
  const { toCatalogListDto } = await import("@/lib/catalog-list-dto");
  const { toCardRow } = await import("@/lib/product-card-row");
  const source = {
    id:"disabled",sellerId:"seller",sku:"DISABLED",slug:"disabled",nameEn:"Disabled product",nameAr:"منتج",
    descriptionEn:null,descriptionAr:null,origin:null,tags:[],moq:1,
    isPubliclyDiscoverable:true,isB2CEnabled:channel!=="B2C",isB2BEnabled:channel!=="B2B",images:[],
    prices:[{type:channel,currency:"AED",minQty:1,maxQty:null,price:100,vatRate:5}],
    inventory:[{variantId:null,qty:20,reservedQty:0}],variants:[],
    category:{nameEn:"Category",nameAr:"فئة",slug:"category"},brand:null,
    seller:{businessNameEn:"Seller",businessNameAr:null,tier:"BASIC",rating:0},
  };
  render(<ProductCard {...toCardRow(toCatalogListDto(source,channel),"en")} isB2B={channel==="B2B"} />);
  expect(screen.queryByRole("button",{name:/addToCart/})).toBeNull();
  expect(screen.getByRole("button",{name:/requestQuote/})).toBeTruthy();
});
