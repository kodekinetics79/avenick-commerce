import { Prisma, type ZatcaEnvironment, type ZatcaSubmissionStatus } from "@prisma/client";
import { db } from "../client";

type InvoiceTx = Pick<
  Prisma.TransactionClient,
  "order" | "sellerProfile" | "taxInvoice" | "auditLog" | "$executeRaw"
>;

export const ZATCA_ACCEPTED_STATUSES = [
  "REPORTED",
  "CLEARED",
] as const satisfies readonly ZatcaSubmissionStatus[];

function decimal(value: Prisma.Decimal | number | string) {
  return new Prisma.Decimal(value);
}

/**
 * Materialise immutable, seller-scoped invoice drafts after payment settles.
 * The compound (orderId, sellerId) key makes provider retries harmless.
 * Nothing here claims issuance: invoice number, signed XML and issuedAt remain
 * empty until an authorised signer completes the ZATCA-ready record.
 */
export async function ensureSellerInvoiceDrafts(tx: InvoiceTx, orderId: string) {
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

  const created = [];
  for (const seller of sellers) {
    const lines = itemsBySeller.get(seller.id)!;
    const totalAmount = lines.reduce((sum, line) => sum.add(line.total), decimal(0));
    const vatAmount = lines.reduce((sum, line) => sum.add(line.vatAmount), decimal(0));
    const invoice = await tx.taxInvoice.upsert({
      where: { orderId_sellerId: { orderId: order.id, sellerId: seller.id } },
      update: {},
      create: {
        orderId: order.id,
        sellerId: seller.id,
        totalAmount,
        vatAmount,
        netAmount: totalAmount.sub(vatAmount),
        currency: order.currency,
        invoiceType: order.companyId ? "STANDARD" : "SIMPLIFIED",
        buyerSnapshot: buyerSnapshot as Prisma.InputJsonValue,
        sellerSnapshot: {
          businessNameEn: seller.businessNameEn,
          businessNameAr: seller.businessNameAr,
          crNumber: seller.crNumber,
          vatNumber: seller.vatNumber,
          country: seller.country,
          city: seller.city,
          lines: lines.map((line) => ({
            sku: line.sku,
            nameEn: line.nameEn,
            nameAr: line.nameAr,
            quantity: line.quantity,
            unitPrice: line.unitPrice.toFixed(2),
            vatRate: line.vatRate.toFixed(2),
            vatAmount: line.vatAmount.toFixed(2),
            total: line.total.toFixed(2),
          })),
        } as Prisma.InputJsonValue,
      },
    });
    created.push(invoice);
  }
  return created;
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

const GATEWAYS: Record<ZatcaEnvironment, string> = {
  SANDBOX: "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
  SIMULATION: "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
  PRODUCTION: "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
};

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
    if (input.icv !== config.lastIcv + 1) throw new Error(`ICV must be ${config.lastIcv + 1}`);
    if ((config.previousInvoiceHash ?? "") !== input.previousInvoiceHash) {
      throw new Error("Previous invoice hash does not match the seller device chain");
    }
    const issuedAt = new Date();
    const updated = await tx.taxInvoice.update({
      where: { id: invoice.id },
      data: {
        invoiceNo: input.invoiceNo.trim(),
        signedXml: input.signedXml,
        invoiceHash: input.invoiceHash.trim(),
        qrCode: input.qrCode,
        icv: input.icv,
        previousInvoiceHash: input.previousInvoiceHash,
        issuedAt,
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
    const response = await fetcher(`${GATEWAYS[config.environment]}${path}`, {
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
