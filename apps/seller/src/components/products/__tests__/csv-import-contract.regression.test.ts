import { describe, expect, it } from "vitest";
import { buildProductCsv, buildProductCsvTemplate, csvCell, parseCsv, PRODUCT_CSV_HEADERS, spreadsheetSafeCell, toImportRows } from "../csv";

describe("seller catalogue create-or-update CSV", () => {
  it("exports creation fields rather than the header-only update format", () => {
    expect(PRODUCT_CSV_HEADERS).toEqual([
      "sku",
      "nameEn",
      "nameAr",
      "descriptionEn",
      "descriptionAr",
      "categorySlug",
      "brandSlug",
      "origin",
      "isB2CEnabled",
      "isB2BEnabled",
      "moq",
      "status",
      "price",
      "currency",
      "stock",
      "imageUrl",
    ]);

    const csv = buildProductCsv([{
      sku: "DEMO-100",
      nameEn: "Industrial sensor",
      nameAr: "مستشعر صناعي",
      descriptionEn: "Exact source description",
      descriptionAr: "",
      categorySlug: "instrumentation-and-sensors",
      categoryLabel: "instrumentation-and-sensors",
      brandSlug: "wika",
      brandLabel: "WIKA",
      origin: "SA",
      isB2CEnabled: false,
      isB2BEnabled: true,
      moq: 1,
      status: "DRAFT",
      price: null,
      currency: null,
      csvPrice: null,
      csvCurrency: null,
      available: 0,
      onHand: 0,
      stockRecorded: true,
      imageUrl: null,
    }]);

    expect(csv.split("\n")[1]).toContain("DEMO-100,Industrial sensor,مستشعر صناعي,Exact source description,,instrumentation-and-sensors,wika,SA,false,true,1,DRAFT,,,0,");
  });

  it("maps labels and slugs into one create-or-update contract", () => {
    const parsed = toImportRows([
      PRODUCT_CSV_HEADERS.slice(),
      ["DEMO-100", "Industrial sensor", "مستشعر صناعي", "Description", "", "instrumentation-and-sensors", "WIKA", "SA", "false", "true", "1", "DRAFT", "", "", "0"],
      ["DEMO-200", "Valve", "صمام", "", "", "valves-flow-control", "", "", "false", "true", "2", "SUBMIT_FOR_REVIEW", "99.50", "SAR", "4"],
    ]);

    expect("rows" in parsed).toBe(true);
    if (!("rows" in parsed)) return;
    expect(parsed.rows[0]).toMatchObject({
      sku: "DEMO-100",
      categorySlug: "instrumentation-and-sensors",
      brandSlug: "wika",
      isB2CEnabled: "false",
      isB2BEnabled: "true",
      moq: "1",
      status: "DRAFT",
      stock: "0",
    });
    expect(parsed.rows[1]).toMatchObject({
      categorySlug: "valves-flow-control",
      brandSlug: "",
      price: "99.50",
      currency: "SAR",
      stock: "4",
    });
  });


  it("downloads a blank create-ready template with one review-safe example row", () => {
    const parsed = toImportRows(parseCsv(buildProductCsvTemplate()));
    expect("rows" in parsed).toBe(true);
    if (!("rows" in parsed)) return;
    expect(parsed.rows[0]).toMatchObject({
      sku: "DEMO-100",
      categorySlug: "instrumentation-and-sensors",
      brandSlug: "wika",
      status: "SUBMIT_FOR_REVIEW",
      price: "99.50",
      currency: "SAR",
      stock: "10",
      imageUrl: "https://storage.example.test/public/sellers/example-seller/products/example-0123456789ab.webp",
    });
  });

  it("rejects malformed channel and status cells before the server call", () => {
    const parsed = toImportRows([
      PRODUCT_CSV_HEADERS.slice(),
      ["DEMO-100", "Industrial sensor", "مستشعر", "", "", "sensors", "", "", "yes", "true", "1", "ACTIVE", "", "", "0"],
    ]);
    expect(parsed).toEqual({
      error: {
        code: "INVALID_ROW",
        row: 2,
        field: "isB2CEnabled",
        detail: "must be true or false",
      },
    });
  });
});

  it("neutralizes spreadsheet formula injection on export", () => {
    expect(spreadsheetSafeCell("=HYPERLINK(\"https://evil.test\")")).toBe("'=HYPERLINK(\"https://evil.test\")");
    expect(spreadsheetSafeCell("  +1+1")).toBe("'  +1+1");
    expect(spreadsheetSafeCell("Product name")).toBe("Product name");
    expect(csvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
  });

  it("quotes carriage returns so a cell cannot become a new spreadsheet record", () => {
    const cell = csvCell("Name\r=1+1");
    expect(cell).toBe('"Name\r=1+1"');
    expect(parseCsv(`sku,nameEn\nSKU-100,${cell}`)[1]).toEqual(["SKU-100", "Name\r=1+1"]);
  });

  it("round-trips text the export guarded against formulas, unchanged", () => {
    const originals = ["- stainless body", "=1+1", "+966", "@vendor", "  -5", "\tindented", "\rreturned", "'=literal quote", "'plain quote'", "Product name"];
    const csv = [PRODUCT_CSV_HEADERS.join(","), ...originals.map((text) => [text, text, "", text].map(csvCell).join(","))].join("\n");
    const parsed = toImportRows(parseCsv(csv));

    expect("rows" in parsed).toBe(true);
    if (!("rows" in parsed)) return;
    expect(parsed.rows.map((row) => row.descriptionEn)).toEqual(originals);
    expect(parsed.rows.map((row) => row.sku)).toEqual(originals);
    expect(spreadsheetSafeCell("\tindented")).toBe("'\tindented");
    expect(spreadsheetSafeCell("\rreturned")).toBe("'\rreturned");
  });
