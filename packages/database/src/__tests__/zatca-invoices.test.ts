import { describe, expect, it, vi } from "vitest";
import { Prisma, type ZatcaTaxProfile } from "@prisma/client";
import { computeTotals, type ZatcaDocumentModel } from "../zatca/model";
import { ensureSellerInvoiceDrafts, itemHoldReasons, orderHoldReasons, supplierHoldReason } from "../services/zatca-invoices";
import { invoiceLineMoney } from "../services/zatca-issuance";
import { PLATFORM_SUPPLIER_KEY, profileIssues, resolveSupplier } from "../services/zatca-profile";

vi.mock("../client", () => ({ db: {} }));

// All names and numbers are invented test data.
function profile(overrides: Partial<ZatcaTaxProfile> = {}): ZatcaTaxProfile {
  return {
    id: "profile-1",
    supplierKey: "seller-a",
    sellerId: "seller-a",
    vatStatus: "REGISTERED",
    residency: "KSA",
    vatNumber: "399999999900003",
    idScheme: "CRN",
    idNumber: "1010000000",
    legalNameEn: "Example Seller Trading",
    legalNameAr: "شركة البائع التجريبية",
    streetEn: "Example Street",
    streetAr: "شارع المثال",
    additionalStreet: null,
    buildingNumber: "1234",
    plotIdentification: "5678",
    districtEn: "Example District",
    districtAr: "حي المثال",
    cityEn: "Riyadh",
    cityAr: "الرياض",
    postalZone: "12213",
    region: null,
    countryCode: "SA",
    businessCategory: "Electrical supplies",
    branchName: "Main",
    autoIssueSimplified: true,
    thirdPartyAcceptedAt: null,
    thirdPartyAcceptedById: null,
    verifiedAt: null,
    verifiedById: null,
    paymentTerms: null,
    bankDetails: null,
    footerNote: null,
    logoUrl: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("resolveSupplier", () => {
  it("routes a registered KSA seller to the seller, self-issuing", () => {
    expect(resolveSupplier("seller-a", profile())).toEqual({ supplierKey: "seller-a", thirdParty: false, holdReason: null });
  });

  it("marks third party only when the seller accepted platform issuing", () => {
    expect(resolveSupplier("seller-a", profile({ thirdPartyAcceptedAt: new Date() })).thirdParty).toBe(true);
  });

  it("routes a verified unregistered KSA seller to the platform", () => {
    const verified = profile({ vatStatus: "NOT_REGISTERED", vatNumber: null, verifiedAt: new Date() });
    expect(resolveSupplier("seller-a", verified)).toEqual({ supplierKey: PLATFORM_SUPPLIER_KEY, thirdParty: false, holdReason: null });
  });

  it.each([
    ["no profile", null],
    ["unverified unregistered", profile({ vatStatus: "NOT_REGISTERED", vatNumber: null })],
    ["unknown VAT status", profile({ vatStatus: "UNKNOWN" })],
    ["unknown residency", profile({ residency: "UNKNOWN" })],
    ["non-resident", profile({ residency: "NON_RESIDENT" })],
    ["non-resident unregistered, verified", profile({ residency: "NON_RESIDENT", vatStatus: "NOT_REGISTERED", verifiedAt: new Date() })],
  ])("holds under the seller's own key: %s", (_label, input) => {
    const route = resolveSupplier("seller-a", input);
    expect(route.supplierKey).toBe("seller-a");
    expect(route.thirdParty).toBe(false);
    expect(route.holdReason).toBeTruthy();
  });

  it("keeps platform lines on the platform", () => {
    expect(resolveSupplier(PLATFORM_SUPPLIER_KEY, null)).toEqual({ supplierKey: PLATFORM_SUPPLIER_KEY, thirdParty: false, holdReason: null });
  });
});

describe("profileIssues", () => {
  const fields = (input: ZatcaTaxProfile | null) => profileIssues(input).map((issue) => issue.field);

  it("accepts a complete registered profile", () => {
    expect(profileIssues(profile())).toEqual([]);
  });

  it("reports a missing profile", () => {
    expect(fields(null)).toEqual(["profile"]);
  });

  it("requires Arabic name and address text", () => {
    const issues = fields(profile({ legalNameAr: "Latin only", streetAr: null, districtAr: "", cityAr: "Riyadh" }));
    expect(issues).toEqual(expect.arrayContaining(["legalNameAr", "streetAr", "districtAr", "cityAr"]));
  });

  it("limits legal names to 360 bytes of UTF-8, not characters", () => {
    // 181 Arabic letters are 362 bytes.
    expect(fields(profile({ legalNameAr: "ش".repeat(181) }))).toContain("legalNameAr");
    expect(fields(profile({ legalNameAr: "ش".repeat(180) }))).not.toContain("legalNameAr");
    expect(fields(profile({ legalNameEn: "a".repeat(361) }))).toContain("legalNameEn");
    expect(fields(profile({ legalNameEn: "a".repeat(100) }))).toEqual([]);
  });

  it("requires a well-formed VAT number only from a registered supplier", () => {
    expect(fields(profile({ vatNumber: "123" }))).toContain("vatNumber");
    expect(fields(profile({ vatStatus: "NOT_REGISTERED", vatNumber: null }))).not.toContain("vatNumber");
  });
});

describe("invoice line money", () => {
  const model = (line: ReturnType<typeof invoiceLineMoney>, chargedTotal: number): ZatcaDocumentModel =>
    ({
      lines: [{ name: "منتج", quantity: line.quantity, unitPrice: line.unitPrice, discount: line.discount, vatRate: 15 }],
      chargedTotal,
    }) as ZatcaDocumentModel;

  it("states a discounted line as list price less a discount", () => {
    // 2 x 100.00 list, 20.00 off: net 180.00, VAT 27.00.
    const line = invoiceLineMoney({ quantity: 2, unitPrice: new Prisma.Decimal("100"), vatAmount: new Prisma.Decimal("27"), total: new Prisma.Decimal("207") });
    expect(line).toEqual({ quantity: 2, unitPrice: 10000, discount: 2000, net: 18000 });
    expect(computeTotals(model(line, 20700))).toMatchObject({ taxExclusive: 18000, tax: 2700, payable: 20700, rounding: 0 });
  });

  it("raises the unit price when unit price times quantity rounds below the net", () => {
    // A stored unit price of 0.3333 rounds to 0.33; three of them are 0.99, below the net of 1.00.
    const line = invoiceLineMoney({ quantity: 3, unitPrice: new Prisma.Decimal("0.3333"), vatAmount: new Prisma.Decimal("0.15"), total: new Prisma.Decimal("1.15") });
    expect(line).toEqual({ quantity: 3, unitPrice: 34, discount: 2, net: 100 });
    expect(computeTotals(model(line, 115))).toMatchObject({ taxExclusive: 100, tax: 15, payable: 115 });
  });
});

function paidOrder() {
  const item = (id: string, sellerId: string, net: number) => ({
    id,
    sellerId,
    sku: id,
    nameEn: "Cable",
    nameAr: "كابل",
    product: { nameAr: "كابل" },
    quantity: 1,
    unitPrice: new Prisma.Decimal(net),
    vatRate: new Prisma.Decimal(15),
    vatAmount: new Prisma.Decimal(net * 0.15),
    total: new Prisma.Decimal(net * 1.15),
    status: "CONFIRMED",
  });
  return {
    id: "order-1",
    orderNumber: "EX-1001",
    status: "CONFIRMED",
    paymentStatus: "PAID",
    currency: "SAR",
    companyId: "company-1",
    shippingAddress: { line1: "Example Street", city: "Riyadh", country: "SA" },
    shippingAmount: new Prisma.Decimal(20),
    shippingVatAmount: new Prisma.Decimal(3) as Prisma.Decimal | null,
    goodsVatAmount: new Prisma.Decimal(22.5),
    total: new Prisma.Decimal(195.5),
    user: { firstName: "Buyer", lastName: "One" },
    company: {
      nameEn: "Example Buyer",
      nameAr: "شركة المشتري",
      vatNumber: "399999999800003",
      crNumber: "1010000001",
      country: "SA",
      city: "Riyadh",
    },
    items: [item("item-a", "seller-a", 100), item("item-b", "seller-b", 50)],
  };
}

type Row = Record<string, any>;

function transaction(order = paidOrder(), profiles: ZatcaTaxProfile[] = [], sellerIds = ["seller-a", "seller-b"]) {
  const rows: Row[] = [];
  const statements: string[] = [];
  return {
    rows,
    statements,
    order: { findUnique: vi.fn(async () => order) },
    sellerProfile: {
      findMany: vi.fn(async () =>
        sellerIds.map((id) => ({ id, businessNameEn: id, businessNameAr: null, crNumber: id, vatNumber: null, country: "SA", city: "Riyadh" })),
      ),
    },
    zatcaTaxProfile: { findMany: vi.fn(async () => profiles) },
    taxInvoice: {
      findMany: vi.fn(async () => rows),
      upsert: vi.fn(async ({ create }: { where: Row; create: Row }) => {
        const row = { id: `invoice-${create.supplierKey}`, ...create };
        rows.push(row);
        return row;
      }),
    },
    $executeRaw: vi.fn(async (query: { sql?: string; strings?: string[] }) => {
      statements.push(query.sql ?? query.strings?.join("?") ?? "");
      return 0;
    }),
  };
}

const platformProfile = profile({ supplierKey: PLATFORM_SUPPLIER_KEY, sellerId: null });
const unregistered = (sellerId: string) =>
  profile({ supplierKey: sellerId, sellerId, vatStatus: "NOT_REGISTERED", vatNumber: null, verifiedAt: new Date() });

describe("seller invoice drafts", () => {
  it("creates one draft per supplier and one platform draft for the delivery line, once", async () => {
    const tx = transaction(paidOrder(), [profile(), profile({ supplierKey: "seller-b", sellerId: "seller-b" }), platformProfile]);
    const first = await ensureSellerInvoiceDrafts(tx as never, "order-1");
    const replay = await ensureSellerInvoiceDrafts(tx as never, "order-1");

    expect(first.map((row) => row.supplierKey).sort()).toEqual([PLATFORM_SUPPLIER_KEY, "seller-a", "seller-b"]);
    expect(replay.map((row) => row.id)).toEqual(first.map((row) => row.id));
    expect(tx.taxInvoice.upsert).toHaveBeenCalledTimes(3);
    for (const [call] of tx.taxInvoice.upsert.mock.calls) {
      expect(call.where).toEqual({ orderId_supplierKey: { orderId: "order-1", supplierKey: call.create.supplierKey } });
    }
    const byKey = new Map(first.map((row) => [row.supplierKey, row as Row]));
    expect(byKey.get("seller-a")).toMatchObject({ sellerId: "seller-a", invoiceType: "STANDARD", holdReason: null });
    expect(byKey.get("seller-a")!.totalAmount.toFixed(2)).toBe("115.00");
    expect(byKey.get(PLATFORM_SUPPLIER_KEY)).toMatchObject({ sellerId: null, holdReason: null });
    expect(byKey.get(PLATFORM_SUPPLIER_KEY)!.totalAmount.toFixed(2)).toBe("23.00");
    expect(byKey.get(PLATFORM_SUPPLIER_KEY)!.sellerSnapshot.delivery).toEqual({ amount: "20.00", vatAmount: "3.00", total: "23.00" });
    expect(byKey.get("seller-a")).not.toHaveProperty("invoiceNo");
    expect(byKey.get("seller-a")).not.toHaveProperty("issuedAt");
  });

  it("gives two unregistered sellers and the delivery fee one platform draft", async () => {
    const tx = transaction(paidOrder(), [unregistered("seller-a"), unregistered("seller-b"), platformProfile]);
    const drafts = await ensureSellerInvoiceDrafts(tx as never, "order-1");

    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ supplierKey: PLATFORM_SUPPLIER_KEY, sellerId: null, holdReason: null });
    expect((drafts[0] as Row).totalAmount.toFixed(2)).toBe("195.50");
    expect((drafts[0] as Row).sellerSnapshot.lines.map((line: Row) => line.orderItemId)).toEqual(["item-a", "item-b"]);
  });

  it("holds a draft whose supplier has no tax profile", async () => {
    const tx = transaction();
    const drafts = await ensureSellerInvoiceDrafts(tx as never, "order-1");
    for (const draft of drafts) expect((draft as Row).holdReason).toBeTruthy();
  });

  it("holds an order that predates the saved VAT split", async () => {
    const order = { ...paidOrder(), shippingVatAmount: null };
    const tx = transaction(order, [profile(), profile({ supplierKey: "seller-b", sellerId: "seller-b" }), platformProfile]);
    const drafts = await ensureSellerInvoiceDrafts(tx as never, "order-1");
    for (const draft of drafts) expect((draft as Row).holdReason).toContain("VAT split");
  });

  it.each([
    ["a currency other than SAR", { currency: "AED" }, "SAR"],
    ["a delivery outside Saudi Arabia", { shippingAddress: { line1: "x", city: "Dubai", country: "AE" } }, "delivery address"],
  ])("holds %s", async (_label, change, reason) => {
    const tx = transaction({ ...paidOrder(), ...change }, [profile(), profile({ supplierKey: "seller-b", sellerId: "seller-b" }), platformProfile]);
    const drafts = await ensureSellerInvoiceDrafts(tx as never, "order-1");
    for (const draft of drafts) expect((draft as Row).holdReason).toContain(reason);
  });

  it.each([
    ["an unpaid order", transaction({ ...paidOrder(), paymentStatus: "UNPAID" })],
    ["a line whose seller is missing", transaction(paidOrder(), [], ["seller-a"])],
  ])("never fails the surrounding transaction: %s gives no drafts", async (_label, tx) => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(ensureSellerInvoiceDrafts(tx as never, "order-1")).resolves.toEqual([]);
    expect(tx.taxInvoice.upsert).not.toHaveBeenCalled();
    expect(tx.statements.join(";")).toContain("ROLLBACK TO SAVEPOINT");
    quiet.mockRestore();
  });

  it("records that the order still needs its drafts, after the rollback", async () => {
    const tx = transaction({ ...paidOrder(), paymentStatus: "UNPAID" });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await ensureSellerInvoiceDrafts(tx as never, "order-1");
    quiet.mockRestore();
    expect(tx.statements.at(-1)).toContain('"ZatcaOwedDraft"');
  });

  it("logs the error's name and code, not what it says", async () => {
    const tx = transaction();
    tx.taxInvoice.upsert.mockRejectedValueOnce(
      Object.assign(new Error("Invalid value: buyer Example Person, 0500000000"), { name: "ExampleError", code: "P2009" }),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await ensureSellerInvoiceDrafts(tx as never, "order-1");
    const text = logged.mock.calls.flat().map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : String(part))).join(" ");
    logged.mockRestore();
    expect(text).toContain("ExampleError P2009");
    expect(text).not.toContain("Example Person");
  });
});

describe("per supplier item holds", () => {
  it("holds only the draft whose product has no usable Arabic name", async () => {
    const order = paidOrder();
    order.items[0]!.nameAr = "Cable";
    order.items[0]!.product.nameAr = "Cable";
    const tx = transaction(order, [profile(), profile({ supplierKey: "seller-b", sellerId: "seller-b" }), platformProfile]);
    const drafts = (await ensureSellerInvoiceDrafts(tx as never, "order-1")) as Row[];
    const holds = Object.fromEntries(drafts.map((draft) => [draft.supplierKey, draft.holdReason]));
    expect(holds).toEqual({
      "seller-a": "A product has no Arabic name",
      "seller-b": null,
      [PLATFORM_SUPPLIER_KEY]: null,
    });
  });
});

describe("hold reasons", () => {
  const whole = () => ({ ...paidOrder(), items: paidOrder().items.map((line) => ({ ...line })) });

  it("has none for a complete order", () => {
    expect(orderHoldReasons(whole())).toEqual([]);
    expect(itemHoldReasons(whole().items)).toEqual([]);
  });

  it.each([
    ["a currency other than SAR", { currency: "AED" }, "Only SAR orders can be invoiced"],
    ["a delivery abroad", { shippingAddress: { country: "AE" } }, "The delivery address is not in Saudi Arabia"],
    ["no saved VAT split", { shippingVatAmount: null }, "The order predates the saved VAT split, so its delivery VAT is unknown"],
    ["delivery VAT that is not 15%", { shippingVatAmount: new Prisma.Decimal(2), total: new Prisma.Decimal(194.5) }, "The delivery VAT is not 15% of the delivery fee"],
    ["a total that does not add up", { total: new Prisma.Decimal(200) }, "The order total does not match its lines and delivery"],
  ])("holds an order for %s", (_name, change, reason) => {
    expect(orderHoldReasons({ ...whole(), ...change } as never)).toEqual([reason]);
  });

  it.each([
    ["another VAT rate", { vatRate: new Prisma.Decimal(5) }, "Only the standard 15% VAT rate is supported"],
    ["no Arabic name", { nameAr: "Cable" }, "A product has no Arabic name"],
    ["a two letter Arabic name", { nameAr: " كب " }, "A product's Arabic name must be 3 to 1000 characters"],
    ["a name longer than the document allows", { nameAr: "ك".repeat(1001) }, "A product's Arabic name must be 3 to 1000 characters"],
  ])("holds a line with %s", (_name, change, reason) => {
    expect(itemHoldReasons([{ ...paidOrder().items[0]!, ...change }])).toEqual([reason]);
  });

  it.each([
    ["an incomplete platform profile", PLATFORM_SUPPLIER_KEY, null, "The platform tax profile is incomplete"],
    ["no seller profile", "seller-a", null, "The seller has no tax profile"],
    ["unconfirmed residency", "seller-a", profile({ residency: "UNKNOWN" }), "The seller's residency is not confirmed"],
    ["a non-resident", "seller-a", profile({ residency: "NON_RESIDENT" }), "A non-resident seller cannot be invoiced automatically"],
    ["unconfirmed VAT registration", "seller-a", profile({ vatStatus: "UNKNOWN" }), "The seller's VAT registration is not confirmed"],
    ["an unverified VAT answer", "seller-a", profile({ vatStatus: "NOT_REGISTERED" }), "The seller's VAT status is awaiting admin verification"],
    ["a seller now supplied by the platform", "seller-a", unregistered("seller-a"), "The seller is now supplied by the platform, not under its own name"],
    ["an incomplete seller profile", "seller-a", profile({ businessCategory: "" }), "The seller's tax profile is incomplete"],
  ])("holds a supplier with %s", (_name, key, stored, reason) => {
    expect(supplierHoldReason(key, stored)).toBe(reason);
  });

  it("has no supplier hold for a complete seller", () => {
    expect(supplierHoldReason("seller-a", profile())).toBeNull();
  });
});
