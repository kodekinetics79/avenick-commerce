import { Prisma, type ZatcaEnvironment, type ZatcaInvoiceType, type ZatcaSubmissionStatus } from "@prisma/client";
import { VAT_RATES } from "@avenick/utils";
import { checkIdentifier, type GccCountry } from "@avenick/utils/gcc-identifiers";
import { platformName } from "@avenick/utils/portal-config";
import { db } from "../client";
import { requireCurrentSellerActor } from "./checkout-invariants";

type InvoiceTx = Pick<
  Prisma.TransactionClient,
  "order" | "sellerProfile" | "taxInvoice" | "auditLog" | "$executeRaw" | "$queryRaw"
>;

export const ZATCA_ACCEPTED_STATUSES = [
  "REPORTED",
  "CLEARED",
] as const satisfies readonly ZatcaSubmissionStatus[];

function decimal(value: Prisma.Decimal | number | string | null | undefined) {
  return new Prisma.Decimal(value ?? 0);
}

/** Serialises every writer of one order's invoices and credit notes. */
export async function lockTaxDocuments(tx: Pick<Prisma.TransactionClient, "$executeRaw">, orderId: string) {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`tax-documents:${orderId}`}))`,
  );
}

/**
 * Next number in a gapless series. The sequence row stays locked until the
 * caller's transaction commits, so two documents cannot share a number and a
 * rolled back document gives its number back.
 */
export async function nextDocumentNumber(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  key: string,
  prefix: string,
) {
  const [row] = await tx.$queryRaw<{ lastValue: number }[]>(Prisma.sql`
    INSERT INTO "DocumentSequence" ("key", "lastValue", "updatedAt") VALUES (${key}, 1, now())
    ON CONFLICT ("key") DO UPDATE
      SET "lastValue" = "DocumentSequence"."lastValue" + 1, "updatedAt" = now()
    RETURNING "lastValue"`);
  return `${prefix}-${String(row!.lastValue).padStart(6, "0")}`;
}

/** Why an invoice is still a draft. Stored on it; each portal translates the code. */
export type InvoiceDraftReason =
  | "LEGAL_NAME_MISSING"
  | "CR_MISSING"
  | "CITY_MISSING"
  | "VAT_NUMBER_MISSING"
  | "VAT_NUMBER_INVALID"
  | "PLATFORM_VAT_UNSET"
  | "PLATFORM_CR_UNSET"
  | "PLATFORM_ADDRESS_UNSET"
  | "DELIVERY_VAT_UNPROVEN"
  | "DELIVERY_VAT_NOT_CHARGED";

const reasons = (checks: Array<InvoiceDraftReason | false | null | undefined | "">) =>
  checks.filter((reason): reason is InvoiceDraftReason => Boolean(reason));

function vatNumberBlocker(
  country: string | null,
  vatNumber: string | null | undefined,
  required: boolean,
): InvoiceDraftReason | null {
  const value = vatNumber?.trim();
  if (!value) return required ? "VAT_NUMBER_MISSING" : null;
  if (country && country in VAT_RATES) {
    const check = checkIdentifier(country as GccCountry, "vatNumber", value);
    if (check.level === "refuse") return "VAT_NUMBER_INVALID";
  }
  return null;
}

/** The platform is the supplier of delivery. Its identity is deployment configuration. */
function platformSupplier() {
  const crNumber = process.env.NEXT_PUBLIC_COMPANY_CR_NUMBER?.trim() || null;
  const vatNumber = process.env.NEXT_PUBLIC_COMPANY_VAT_NUMBER?.trim() || null;
  const parts = process.env.NEXT_PUBLIC_COMPANY_HQ_ADDRESS?.split("|").map((part) => part.trim()) ?? [];
  const [line1, city, region, postalCode, country] = parts;
  const address =
    parts.length === 5 && parts.every(Boolean) ? { line1, city, region, postalCode, country } : null;
  const blockers = reasons([
    !vatNumber && "PLATFORM_VAT_UNSET",
    !crNumber && "PLATFORM_CR_UNSET",
    !address && "PLATFORM_ADDRESS_UNSET",
  ]);
  return {
    identity: {
      businessNameEn: platformName(),
      businessNameAr: null,
      crNumber,
      vatNumber,
      country: address?.country ?? null,
      city: address?.city ?? null,
      address,
    },
    blockers,
  };
}

const isSaudi = (country: unknown) => typeof country === "string" && /^(sa|ksa|saudi arabia)$/i.test(country);

/** ZATCA phase-1 QR payload: five tag-length-value fields. It needs no credential. */
function zatcaQr(fields: string[]) {
  return Buffer.concat(
    fields.map((value, index) => {
      const bytes = Buffer.from(value, "utf8").subarray(0, 255);
      return Buffer.concat([Buffer.from([index + 1, bytes.length]), bytes]);
    }),
  ).toString("base64");
}

type Snapshot = Record<string, any>;

function escapeXml(value: unknown) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * UBL 2.1 rendering of an invoice (388) or credit note (381). Unsigned, with no
 * hash chain: it is a readable record, not a ZATCA submission.
 */
export function renderUblDocument(document: {
  typeCode: "388" | "381";
  number: string;
  uuid: string;
  issuedAt: Date;
  invoiceType: ZatcaInvoiceType;
  currency: string;
  sellerSnapshot: unknown;
  buyerSnapshot: unknown;
  net: Prisma.Decimal | number;
  vat: Prisma.Decimal | number;
  total: Prisma.Decimal | number;
  lines: Array<{ name: string; quantity: number; unitPrice: unknown; net: unknown; vat: unknown; vatRate: unknown }>;
  allowance?: Prisma.Decimal | number;
  originalNumber?: string | null;
  reason?: string;
}) {
  const seller = (document.sellerSnapshot ?? {}) as Snapshot;
  const buyer = (document.buyerSnapshot ?? {}) as Snapshot;
  const currency = escapeXml(document.currency);
  const amount = (tag: string, value: unknown) =>
    `<cbc:${tag} currencyID="${currency}">${decimal(value as number).toFixed(2)}</cbc:${tag}>`;
  const element = (tag: string, value: unknown) =>
    value ? `<cbc:${tag}>${escapeXml(value)}</cbc:${tag}>` : "";
  const party = (role: string, snapshot: Snapshot, name: unknown) => {
    const address = (snapshot.address ?? snapshot.shippingAddress ?? {}) as Snapshot;
    return `<cac:${role}><cac:Party><cac:PostalAddress>${element("StreetName", address.line1)}${element("CityName", snapshot.city ?? address.city)}<cac:Country>${element("IdentificationCode", snapshot.country ?? address.country)}</cac:Country></cac:PostalAddress>${
      snapshot.vatNumber
        ? `<cac:PartyTaxScheme><cbc:CompanyID>${escapeXml(snapshot.vatNumber)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`
        : ""
    }<cac:PartyLegalEntity>${element("RegistrationName", name)}${element("CompanyID", snapshot.crNumber)}</cac:PartyLegalEntity></cac:Party></cac:${role}>`;
  };
  const issued = document.issuedAt.toISOString();
  const qr =
    isSaudi(seller.country) && seller.vatNumber
      ? zatcaQr([
          String(seller.businessNameEn ?? ""),
          String(seller.vatNumber),
          issued,
          decimal(document.total).toFixed(2),
          decimal(document.vat).toFixed(2),
        ])
      : null;
  const lines = document.lines
    .map(
      (line, index) =>
        `<cac:InvoiceLine><cbc:ID>${index + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="PCE">${line.quantity}</cbc:InvoicedQuantity>${amount("LineExtensionAmount", line.net)}<cac:TaxTotal>${amount("TaxAmount", line.vat)}</cac:TaxTotal><cac:Item>${element("Name", line.name)}<cac:ClassifiedTaxCategory><cbc:Percent>${decimal(line.vatRate as number).toFixed(2)}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item><cac:Price>${amount("PriceAmount", line.unitPrice)}</cac:Price></cac:InvoiceLine>`,
    )
    .join("");
  const allowance = decimal(document.allowance);
  return {
    qrCode: qr,
    xml: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      "<!-- Unsigned document. Not submitted to ZATCA; not cleared or reported. -->",
      '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">',
      element("ID", document.number),
      element("UUID", document.uuid),
      element("IssueDate", issued.slice(0, 10)),
      element("IssueTime", `${issued.slice(11, 19)}Z`),
      `<cbc:InvoiceTypeCode name="${document.invoiceType === "STANDARD" ? "0100000" : "0200000"}">${document.typeCode}</cbc:InvoiceTypeCode>`,
      element("Note", document.reason),
      element("DocumentCurrencyCode", document.currency),
      document.originalNumber
        ? `<cac:BillingReference><cac:InvoiceDocumentReference>${element("ID", document.originalNumber)}</cac:InvoiceDocumentReference></cac:BillingReference>`
        : "",
      qr
        ? `<cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${qr}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>`
        : "",
      party("AccountingSupplierParty", seller, seller.businessNameEn),
      party("AccountingCustomerParty", buyer, buyer.nameEn),
      allowance.gt(0)
        ? `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReason>Order discount</cbc:AllowanceChargeReason>${amount("Amount", allowance)}</cac:AllowanceCharge>`
        : "",
      `<cac:TaxTotal>${amount("TaxAmount", document.vat)}</cac:TaxTotal>`,
      `<cac:LegalMonetaryTotal>${amount("LineExtensionAmount", decimal(document.net).add(allowance))}${amount("TaxExclusiveAmount", document.net)}${amount("TaxInclusiveAmount", document.total)}${allowance.gt(0) ? amount("AllowanceTotalAmount", allowance) : ""}${amount("PayableAmount", document.total)}</cac:LegalMonetaryTotal>`,
      lines,
      "</Invoice>",
    ].join(""),
  };
}

/** Splits an amount across rows by weight, to the cent; the last row takes the remainder. */
function apportion(amount: Prisma.Decimal, weights: Prisma.Decimal[]) {
  const total = weights.reduce((sum, weight) => sum.add(weight), decimal(0));
  let left = amount;
  return weights.map((weight, index) => {
    const share =
      index === weights.length - 1 || total.isZero()
        ? left
        : amount.mul(weight).div(total).toDecimalPlaces(2);
    left = left.sub(share);
    return share;
  });
}

type OrderMoney = {
  subtotal?: Prisma.Decimal | null;
  discountAmount?: Prisma.Decimal | null;
  vatAmount?: Prisma.Decimal | null;
  goodsVatAmount?: Prisma.Decimal | null;
  shippingAmount?: Prisma.Decimal | null;
  shippingVatAmount?: Prisma.Decimal | null;
  total?: Prisma.Decimal | null;
};

/**
 * Order discount the line totals do not already reflect. Checkout nets every
 * discount into its lines, so this is zero there; it is not for orders written
 * any other way, whose invoices must still add up to what was paid.
 */
function unappliedDiscount(order: OrderMoney, lineNet: Prisma.Decimal, lineVat: Prisma.Decimal) {
  const none = { net: decimal(0), vat: decimal(0) };
  if (!order.subtotal || decimal(order.discountAmount).lte(0)) return none;
  const net = decimal(order.discountAmount).sub(decimal(order.subtotal).sub(lineNet));
  if (net.lte("0.02")) return none;
  const vat =
    order.goodsVatAmount && order.goodsVatAmount.lt(lineVat) ? lineVat.sub(order.goodsVatAmount) : decimal(0);
  return { net: Prisma.Decimal.min(net, lineNet), vat };
}

/**
 * The delivery charge and its VAT. An order from before the VAT split was
 * recorded gives up its delivery VAT only when its stored totals prove it.
 */
function deliveryCharge(order: OrderMoney, lineVat: Prisma.Decimal, shippingAddress: unknown) {
  const net = decimal(order.shippingAmount);
  if (net.isZero() && decimal(order.shippingVatAmount).isZero()) return null;
  if (order.shippingVatAmount != null)
    return { net, vat: decimal(order.shippingVatAmount), blockers: reasons([]) };

  const composed = decimal(order.subtotal)
    .sub(decimal(order.discountAmount))
    .add(decimal(order.vatAmount))
    .add(net);
  const derived = decimal(order.vatAmount).sub(order.goodsVatAmount ?? lineVat);
  if (composed.sub(decimal(order.total)).abs().gte("0.01") || derived.lt(0) || derived.gt(net))
    return { net, vat: decimal(0), blockers: reasons(["DELIVERY_VAT_UNPROVEN"]) };

  const country = String((shippingAddress as Snapshot | null)?.country ?? "");
  const rate = (VAT_RATES as Record<string, number>)[country] ?? 0;
  return { net, vat: derived, blockers: reasons([derived.isZero() && rate > 0 && "DELIVERY_VAT_NOT_CHARGED"]) };
}

type PlannedInvoice = {
  sellerId: string | null;
  net: Prisma.Decimal;
  vat: Prisma.Decimal;
  discount: Prisma.Decimal;
  identity: Snapshot;
  lines: Snapshot[];
  blockers: InvoiceDraftReason[];
  series: { key: string; prefix: string };
};

/**
 * Materialise the tax invoices of a paid order: one per seller, plus the
 * platform's own for delivery. An invoice is issued (number, issue date, XML)
 * once its supplier has the required identity; until then it stays an
 * un-numbered draft carrying the reason. A numbered invoice is never rewritten,
 * so payment retries are harmless. Issuing is not ZATCA submission: the status
 * stays DRAFT until a signed document is cleared or reported.
 */
export async function ensureSellerInvoiceDrafts(tx: InvoiceTx, orderId: string) {
  await lockTaxDocuments(tx, orderId);
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      items: {
        select: {
          sellerId: true,
          sku: true,
          nameEn: true,
          nameAr: true,
          quantity: true,
          unitPrice: true,
          vatRate: true,
          vatAmount: true,
          total: true,
        },
      },
      user: { select: { firstName: true, lastName: true } },
      company: {
        select: {
          nameEn: true,
          nameAr: true,
          vatNumber: true,
          crNumber: true,
          country: true,
          city: true,
        },
      },
    },
  });
  if (!order) throw new Error("Order not found while preparing invoice drafts");
  if (order.paymentStatus !== "PAID") throw new Error("Invoice drafts require a paid order");
  if (order.status === "CANCELLED") return [];

  const itemsBySeller = new Map<string, typeof order.items>();
  for (const item of order.items) {
    const rows = itemsBySeller.get(item.sellerId) ?? [];
    rows.push(item);
    itemsBySeller.set(item.sellerId, rows);
  }
  if (itemsBySeller.size === 0)
    throw new Error("A paid order without seller lines cannot be invoiced");

  const sellers = await tx.sellerProfile.findMany({
    where: { id: { in: [...itemsBySeller.keys()] } },
    select: {
      id: true,
      businessNameEn: true,
      businessNameAr: true,
      crNumber: true,
      vatNumber: true,
      country: true,
      city: true,
    },
  });
  if (sellers.length !== itemsBySeller.size)
    throw new Error("An order line references a missing seller");
  // A fixed order, so two settlements never take the same sequences crosswise.
  sellers.sort((a, b) => a.id.localeCompare(b.id));

  const buyerSnapshot = order.company
    ? {
        kind: "COMPANY",
        nameEn: order.company.nameEn,
        nameAr: order.company.nameAr,
        vatNumber: order.company.vatNumber,
        crNumber: order.company.crNumber,
        country: order.company.country,
        city: order.company.city,
        shippingAddress: order.shippingAddress,
      }
    : {
        kind: "INDIVIDUAL",
        nameEn: `${order.user.firstName} ${order.user.lastName}`.trim(),
        shippingAddress: order.shippingAddress,
      };

  const goods = sellers.map((seller) => {
    const lines = itemsBySeller.get(seller.id)!;
    const total = lines.reduce((sum, line) => sum.add(line.total), decimal(0));
    const vat = lines.reduce((sum, line) => sum.add(line.vatAmount), decimal(0));
    return { seller, lines, vat, net: total.sub(vat) };
  });
  const lineNet = goods.reduce((sum, row) => sum.add(row.net), decimal(0));
  const lineVat = goods.reduce((sum, row) => sum.add(row.vat), decimal(0));
  const discount = unappliedDiscount(order, lineNet, lineVat);
  const weights = goods.map((row) => row.net);
  const netShares = apportion(discount.net, weights);
  const vatShares = apportion(discount.vat, weights);

  const planned: PlannedInvoice[] = goods.map(({ seller, lines, vat, net }, index) => {
    const { id, ...identity } = seller;
    const invoiceVat = vat.sub(vatShares[index]!);
    const blockers = reasons([
      !identity.businessNameEn?.trim() && "LEGAL_NAME_MISSING",
      !identity.crNumber?.trim() && "CR_MISSING",
      !identity.city?.trim() && "CITY_MISSING",
      vatNumberBlocker(
        identity.country,
        identity.vatNumber,
        invoiceVat.gt(0) || ((VAT_RATES as Record<string, number>)[identity.country] ?? 0) > 0,
      ),
    ]);
    return {
      sellerId: id,
      net: net.sub(netShares[index]!),
      vat: invoiceVat,
      discount: netShares[index]!,
      identity,
      blockers,
      series: { key: `invoice:seller:${id}`, prefix: "INV" },
      lines: lines.map((line) => {
        const lineTotalNet = decimal(line.total).sub(line.vatAmount);
        return {
          sku: line.sku,
          nameEn: line.nameEn,
          nameAr: line.nameAr,
          quantity: line.quantity,
          unitPrice: line.unitPrice.toFixed(2),
          vatRate: line.vatRate.toFixed(2),
          vatAmount: line.vatAmount.toFixed(2),
          total: line.total.toFixed(2),
          netAmount: lineTotalNet.toFixed(2),
          lineDiscount: Prisma.Decimal.max(
            decimal(line.unitPrice).mul(line.quantity).toDecimalPlaces(2).sub(lineTotalNet),
            0,
          ).toFixed(2),
        };
      }),
    };
  });

  const delivery = deliveryCharge(order, lineVat, order.shippingAddress);
  if (delivery) {
    const platform = platformSupplier();
    const rate = delivery.net.isZero() ? decimal(0) : delivery.vat.mul(100).div(delivery.net).toDecimalPlaces(2);
    planned.push({
      sellerId: null,
      net: delivery.net,
      vat: delivery.vat,
      discount: decimal(0),
      identity: platform.identity,
      blockers: [...platform.blockers, ...delivery.blockers],
      series: { key: "invoice:platform", prefix: "PLT" },
      lines: [
        {
          sku: "DELIVERY",
          nameEn: "Delivery",
          nameAr: "التوصيل",
          quantity: 1,
          unitPrice: delivery.net.toFixed(2),
          vatRate: rate.toFixed(2),
          vatAmount: delivery.vat.toFixed(2),
          total: delivery.net.add(delivery.vat).toFixed(2),
          netAmount: delivery.net.toFixed(2),
          lineDiscount: "0.00",
        },
      ],
    });
  }

  const invoiceType: ZatcaInvoiceType = order.companyId ? "STANDARD" : "SIMPLIFIED";
  const results = [];
  for (const plan of planned) {
    const data = {
      totalAmount: plan.net.add(plan.vat),
      vatAmount: plan.vat,
      netAmount: plan.net,
      currency: order.currency,
      invoiceType,
      buyerSnapshot: buyerSnapshot as Prisma.InputJsonValue,
      sellerSnapshot: {
        ...plan.identity,
        lines: plan.lines,
        discountAmount: plan.discount.toFixed(2),
        draftReasons: plan.blockers,
      } as Prisma.InputJsonValue,
    };
    let invoice = plan.sellerId
      ? await tx.taxInvoice.upsert({
          where: { orderId_sellerId: { orderId: order.id, sellerId: plan.sellerId } },
          update: {},
          create: { orderId: order.id, sellerId: plan.sellerId, ...data },
        })
      : // The one-per-order platform index is partial, which upsert cannot target.
        ((await tx.taxInvoice.findFirst({ where: { orderId: order.id, sellerId: null } })) ??
        (await tx.taxInvoice.create({ data: { orderId: order.id, ...data } })));

    if (!invoice.invoiceNo && !invoice.issuedAt && invoice.submissionStatus === "DRAFT") {
      let issue: Prisma.TaxInvoiceUpdateInput = {};
      if (plan.blockers.length === 0) {
        const invoiceNo = await nextDocumentNumber(tx, plan.series.key, plan.series.prefix);
        const issuedAt = new Date();
        const rendered = renderUblDocument({
          typeCode: "388",
          number: invoiceNo,
          uuid: invoice.invoiceUuid,
          issuedAt,
          invoiceType,
          currency: order.currency,
          sellerSnapshot: data.sellerSnapshot,
          buyerSnapshot,
          net: data.netAmount,
          vat: data.vatAmount,
          total: data.totalAmount,
          allowance: plan.discount,
          lines: plan.lines.map((line) => ({
            name: line.nameEn,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            net: line.netAmount,
            vat: line.vatAmount,
            vatRate: line.vatRate,
          })),
        });
        issue = { invoiceNo, issuedAt, unsignedXml: rendered.xml, qrCode: rendered.qrCode };
      }
      invoice = await tx.taxInvoice.update({ where: { id: invoice.id }, data: { ...data, ...issue } });
    }
    results.push(invoice);
  }
  return results;
}

/**
 * A seller's e-invoicing device. The credential reference names a deployment
 * secret, so it is derived here and never accepted from the seller.
 */
export async function saveSellerZatcaConfiguration(input: {
  actorId: string;
  sellerId: string;
  deviceSerial: string;
  environment: ZatcaEnvironment;
  enabled: boolean;
}) {
  const deviceSerial = input.deviceSerial.trim();
  if (!deviceSerial || deviceSerial.length > 128)
    throw new Error("A device serial number of up to 128 characters is required");

  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "settings.manage");
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`zatca-device:${input.sellerId}`}))`,
    );
    const seller = await tx.sellerProfile.findUniqueOrThrow({
      where: { id: input.sellerId },
      select: { country: true },
    });
    if (seller.country !== "SA") throw new Error("ZATCA applies to Saudi sellers only");
    const current = await tx.sellerZatcaConfiguration.findUnique({ where: { sellerId: input.sellerId } });
    const sameEnvironment = current?.environment === input.environment;
    const data = {
      deviceSerial,
      environment: input.environment,
      enabled: input.enabled,
      credentialReference: sameEnvironment
        ? current!.credentialReference
        : `seller-${input.sellerId}-${input.environment.toLowerCase()}`,
      // A different device or environment starts its own invoice hash chain.
      ...(sameEnvironment && current!.deviceSerial === deviceSerial
        ? {}
        : { lastIcv: 0, previousInvoiceHash: null }),
    };
    const saved = await tx.sellerZatcaConfiguration.upsert({
      where: { sellerId: input.sellerId },
      update: data,
      create: { sellerId: input.sellerId, ...data },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "SellerZatcaConfiguration",
        entityId: saved.id,
        action: current ? "UPDATE" : "CREATE",
        ...(current
          ? { before: { deviceSerial: current.deviceSerial, environment: current.environment, enabled: current.enabled } }
          : {}),
        after: { deviceSerial, environment: saved.environment, enabled: saved.enabled },
      },
    });
    return saved;
  });
}

type Credential = { username: string; secret: string };

function credentialFor(reference: string): Credential {
  const raw = process.env.ZATCA_CREDENTIALS_JSON?.trim();
  if (!raw) throw new Error("ZATCA credential secret is not configured");
  let parsed: Record<string, Credential>;
  try {
    parsed = JSON.parse(raw) as Record<string, Credential>;
  } catch {
    throw new Error("ZATCA_CREDENTIALS_JSON is not valid JSON");
  }
  const credential = parsed[reference];
  if (!credential?.username?.trim() || !credential.secret?.trim()) {
    throw new Error(`ZATCA credential reference ${reference} is unavailable`);
  }
  return credential;
}

function endpoint(environment: "SANDBOX" | "PRODUCTION") {
  return environment === "PRODUCTION"
    ? "https://gw-fatoora.zatca.gov.sa/e-invoicing/core"
    : "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal";
}

function safeResponse(value: unknown): Prisma.InputJsonValue {
  if (value && typeof value === "object") return value as Prisma.InputJsonValue;
  return { message: String(value ?? "Empty response") };
}

/**
 * Store externally signed XML and its immutable identity. Signing stays outside
 * the web process; this transition is intentionally impossible without a live,
 * enabled seller device configuration and a monotonic ICV.
 */
export async function markZatcaInvoiceReady(input: {
  invoiceId: string;
  invoiceNo: string;
  signedXml: string;
  invoiceHash: string;
  qrCode: string;
  icv: number;
  previousInvoiceHash: string;
}) {
  if (
    !input.invoiceNo.trim() ||
    !input.signedXml.trim() ||
    !input.invoiceHash.trim() ||
    !input.qrCode.trim()
  ) {
    throw new Error("Signed invoice identity, XML, hash and QR code are required");
  }
  if (!Number.isSafeInteger(input.icv) || input.icv <= 0)
    throw new Error("ICV must be a positive integer");

  return db.$transaction(async (tx) => {
    const invoice = await tx.taxInvoice.findUnique({ where: { id: input.invoiceId } });
    if (!invoice?.sellerId) throw new Error("Seller-scoped invoice not found");
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`zatca-device:${invoice.sellerId}`}))`,
    );
    const config = await tx.sellerZatcaConfiguration.findUnique({
      where: { sellerId: invoice.sellerId },
    });
    if (!config?.enabled) throw new Error("ZATCA is not enabled for this seller");
    if (!["DRAFT", "FAILED", "REJECTED"].includes(invoice.submissionStatus)) {
      throw new Error(`Invoice cannot be signed from ${invoice.submissionStatus}`);
    }
    // Numbers come from the seller's series at issue; a signer cannot choose one.
    if (!invoice.invoiceNo || !invoice.issuedAt) throw new Error("Only an issued invoice can be signed");
    if (invoice.invoiceNo !== input.invoiceNo.trim())
      throw new Error(`Signed XML must carry the issued number ${invoice.invoiceNo}`);
    if (input.icv !== config.lastIcv + 1) throw new Error(`ICV must be ${config.lastIcv + 1}`);
    if ((config.previousInvoiceHash ?? "") !== input.previousInvoiceHash) {
      throw new Error("Previous invoice hash does not match the seller device chain");
    }
    const updated = await tx.taxInvoice.update({
      where: { id: invoice.id },
      data: {
        signedXml: input.signedXml,
        invoiceHash: input.invoiceHash.trim(),
        qrCode: input.qrCode,
        icv: input.icv,
        previousInvoiceHash: input.previousInvoiceHash,
        submissionStatus: "READY",
        zatcaResponse: Prisma.JsonNull,
      },
    });
    await tx.sellerZatcaConfiguration.update({
      where: { sellerId: invoice.sellerId },
      data: { lastIcv: input.icv, previousInvoiceHash: input.invoiceHash.trim() },
    });
    return updated;
  });
}

/** Submit an already signed invoice. Network I/O is outside payment transactions. */
export async function submitZatcaInvoice(invoiceId: string, fetcher: typeof fetch = fetch) {
  const invoice = await db.taxInvoice.findUnique({
    where: { id: invoiceId },
    include: { seller: { include: { zatcaConfiguration: true } } },
  });
  const config = invoice?.seller?.zatcaConfiguration;
  if (!invoice || !invoice.sellerId || !invoice.seller || !config?.enabled)
    throw new Error("Enabled seller ZATCA invoice not found");
  if (invoice.seller.country !== "SA")
    throw new Error("ZATCA submission is restricted to Saudi sellers");
  if (
    invoice.submissionStatus !== "READY" ||
    !invoice.signedXml ||
    !invoice.invoiceHash ||
    !invoice.invoiceNo
  ) {
    throw new Error("Only a complete READY invoice can be submitted");
  }
  // Resolve deployment secrets before claiming the record. A missing secret
  // must leave the invoice retryable as READY, never stranded as SUBMITTING.
  const credential = credentialFor(config.credentialReference);
  const claimed = await db.taxInvoice.updateMany({
    where: { id: invoice.id, submissionStatus: "READY" },
    data: { submissionStatus: "SUBMITTING", submittedAt: new Date() },
  });
  if (claimed.count !== 1) throw new Error("Invoice submission is already in progress");
  const path =
    invoice.invoiceType === "STANDARD"
      ? "/invoices/clearance/single"
      : "/invoices/reporting/single";
  try {
    const response = await fetcher(`${endpoint(config.environment)}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${credential.username}:${credential.secret}`).toString("base64")}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Language": "en",
        "Clearance-Status": invoice.invoiceType === "STANDARD" ? "1" : "0",
        "Accept-Version": "V2",
      },
      body: JSON.stringify({
        invoiceHash: invoice.invoiceHash,
        uuid: invoice.invoiceUuid,
        invoice: Buffer.from(invoice.signedXml, "utf8").toString("base64"),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json().catch(() => ({ message: `HTTP ${response.status}` }));
    const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const accepted =
      invoice.invoiceType === "STANDARD"
        ? record.clearanceStatus === "CLEARED"
        : record.reportingStatus === "REPORTED";
    const status: ZatcaSubmissionStatus = accepted
      ? invoice.invoiceType === "STANDARD"
        ? "CLEARED"
        : "REPORTED"
      : response.status >= 400 && response.status < 500
        ? "REJECTED"
        : "FAILED";
    return db.taxInvoice.update({
      where: { id: invoice.id },
      data: {
        submissionStatus: status,
        zatcaStatusCode: response.status,
        zatcaRequestId: response.headers.get("request-id") ?? response.headers.get("x-request-id"),
        zatcaResponse: safeResponse(body),
        acceptedAt: accepted ? new Date() : null,
      },
    });
  } catch (error) {
    await db.taxInvoice.update({
      where: { id: invoice.id },
      data: {
        submissionStatus: "FAILED",
        zatcaResponse: { message: error instanceof Error ? error.message : "ZATCA request failed" },
      },
    });
    throw error;
  }
}
