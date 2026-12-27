// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
const actions = vi.hoisted(() => ({ archive: vi.fn() }));
vi.mock("@/app/products/actions", () => ({
  archiveProductAction: actions.archive,
  importProductsCsv: vi.fn(),
}));
vi.mock("@/app/products/product-documents/actions", () => ({
  recordProductDocumentAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
import { ImportLayer } from "../products/import-layer";
import { ArchiveListing } from "../products/archive-listing";
import {
  ProductDocumentsPanel,
  type ProductDocumentRow,
} from "../products/product-documents-panel";
let host: HTMLDivElement;
let root: Root;
class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <p>Page crashed</p> : this.props.children;
  }
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function render(node: React.ReactNode, locale = "en") {
  await act(async () =>
    root.render(
      <NextIntlClientProvider locale={locale} messages={locale === "ar" ? ar : en} timeZone="UTC">
        <Boundary>{node}</Boundary>
      </NextIntlClientProvider>,
    ),
  );
}
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
it("keeps archive transport failures recoverable without claiming the write did not happen", async () => {
  actions.archive.mockRejectedValue(new Error("private database host"));
  await render(<ArchiveListing productId="product-a" productName="Pump" />);
  await click("Archive listing");
  await click("Yes, archive it");
  expect(host.textContent).not.toContain("Page crashed");
  expect(host.textContent).not.toContain("private database host");
  expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
    "The archive result could not be confirmed. Refresh the catalogue before trying again.",
  );
  expect(
    [...host.querySelectorAll("button")].some((x) => x.textContent?.trim() === "Archive listing"),
  ).toBe(true);
});
it("shows expired approval as expired in the product evidence panel", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-26T12:00:00Z"));
  const doc: ProductDocumentRow = {
    id: "doc-a",
    type: "DATASHEET",
    fileName: "pump.pdf",
    status: "APPROVED",
    issuingBody: null,
    certificateNo: null,
    validFrom: null,
    validUntil: "2026-12-25T00:00:00Z",
    countries: [],
    rejectionReason: null,
    createdAt: "2026-01-02T00:00:00Z",
  };
  await render(
    <ProductDocumentsPanel productId="product-a" documents={[doc]} uploadsEnabled={false} />,
  );
  expect(host.querySelector("li")?.textContent).toContain(
    en.sellerCatalog.productDocuments.status.EXPIRED,
  );
  expect(host.querySelector("li")?.textContent).not.toContain(
    en.sellerCatalog.productDocuments.status.APPROVED,
  );
});
it("does not turn a rejected document into expired approval", async () => {
  const doc: ProductDocumentRow = {
    id: "doc-a",
    type: "DATASHEET",
    fileName: "pump.pdf",
    status: "REJECTED",
    issuingBody: null,
    certificateNo: null,
    validFrom: null,
    validUntil: "2020-01-01T00:00:00Z",
    countries: [],
    rejectionReason: "Needs correction",
    createdAt: "2020-01-01T00:00:00Z",
  };
  await render(
    <ProductDocumentsPanel productId="product-a" documents={[doc]} uploadsEnabled={false} />,
  );
  expect(host.querySelector("li")?.textContent).toContain(
    en.sellerCatalog.productDocuments.status.REJECTED,
  );
  expect(host.querySelector("form")).toBeNull();
});

it.each([
  ["en", "1/2/2027"],
  ["ar", "2‏/1‏/2027"],
])("uses the portal locale and UTC validity day (%s)", async (locale, date) => {
  const doc: ProductDocumentRow = {
    id: "doc-a",
    type: "DATASHEET",
    fileName: "pump.pdf",
    status: "PENDING_REVIEW",
    issuingBody: null,
    certificateNo: null,
    validFrom: null,
    validUntil: "2027-01-02T00:00:00Z",
    countries: [],
    rejectionReason: null,
    createdAt: "2026-01-02T00:00:00Z",
  };
  await render(
    <ProductDocumentsPanel productId="product-a" documents={[doc]} uploadsEnabled={false} />,
    locale,
  );
  expect(
    host
      .querySelector("li")
      ?.textContent?.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))),
  ).toContain(date);
});

it("names the CSV file input for keyboard and screen-reader users", async () => {
  await render(<ImportLayer open onOpenChange={() => {}} onComplete={() => {}} />);
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  expect(input.getAttribute("aria-label")).toBe(en.sellerCatalog.import.dropzone.idle);
});
it("prevents a second keyboard-selected CSV while an import is pending", async () => {
  await render(<ImportLayer open onOpenChange={() => {}} onComplete={() => {}} />);
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["sku\nA"], "stock.csv", { type: "text/csv" });
  Object.defineProperty(file, "text", { value: () => new Promise(() => {}) });
  Object.defineProperty(input, "files", { value: [file] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(input.disabled).toBe(true);
});
