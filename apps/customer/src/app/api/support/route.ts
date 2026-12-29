import { isSessionRevoked, sessionIssuedAtSeconds } from "@avenick/auth/session-revocation";
import { requireDurableSessionGate } from "@avenick/auth/durable-session-gate";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth-instance";
import { db, listWithheldSupportTicketIds } from "@avenick/database";
import { isDurableB2BMember } from "@/lib/b2b-access";
import { readableOrderScope } from "@/lib/order-access";
import { log } from "@avenick/observability";
// Narrow subpath on purpose: the package barrel pulls in next-auth, which is
// unnecessary here and breaks tests that never touch authentication.
import { checkRateLimit, RATE_LIMITS, readJsonBodyResult } from "@avenick/auth/rate-limit";
import { z } from "zod";

// The same category list the support page renders; anything else is stored
// as OTHER rather than as whatever string the client chose to send.
const TicketCategorySchema = z.enum(["ORDER", "DELIVERY", "PAYMENT", "PRODUCT", "ACCOUNT", "OTHER"]);

const CreateTicketSchema = z.object({
  subject: z.string().trim().min(1, "Add a subject.").max(200, "Keep the subject under 200 characters."),
  description: z.string().trim().min(1, "Describe your issue.").max(5000, "Keep the description under 5000 characters."),
  category: z.preprocess(
    (v) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : "OTHER"),
    TicketCategorySchema.catch("OTHER"),
  ),
  orderRef: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : null), z.string().max(64).nullable()),
});

function ticketNumber() {
  const y = new Date().getFullYear();
  const t = Date.now().toString(36).slice(-4).toUpperCase();
  const r = Math.floor(100 + Math.random() * 900);
  return `TKT-${y}-${t}${r}`;
}

export async function GET() {
  try {
    const session = await auth();
    const userId = session?.user?.id as string | undefined;
    if (!userId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

    // Keep the existing ticket visibility rules; only add the session cutoff.
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { sessionsValidAfter: true },
    });
    if (isSessionRevoked(sessionIssuedAtSeconds(session), user?.sessionsValidAfter)) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const tickets = await db.supportTicket.findMany({
      where: {
        userId,
        OR: [
          // Seller creation persists a SELLER opening message by the requester.
          // Keep that provenance after role changes. Customer order tickets can
          // also have sellerId and replies from sellers, but belong to the buyer.
          { replies: { none: { authorId: userId, authorRole: "SELLER" } } },
          {
            user: { status: "ACTIVE", deletedAt: null },
            seller: {
              status: "ACTIVE",
              deletedAt: null,
              OR: [
                { userId, user: { role: "SELLER_OWNER" } },
                { sellerMemberships: { some: {
                  userId,
                  isActive: true,
                  permissions: { hasSome: ["support.view", "*"] },
                  user: { role: "SELLER_STAFF" },
                } } },
              ],
            },
          },
        ],
      },
      orderBy: { createdAt: "desc" },
      include: {
        replies: {
          orderBy: { createdAt: "asc" },
          select: { id: true, authorId: true, authorRole: true, body: true, createdAt: true },
        },
      },
    });
    // Who else can read each ticket, so the page can say so.
    const withheld = new Set(tickets.length
      ? await listWithheldSupportTicketIds({ ticketIds: tickets.map((ticket) => ticket.id) })
      : []);
    const data = tickets.map(({ replies, ...ticket }) => ({
      ...ticket,
      visibility: replies.some((r) => r.authorRole === "SELLER" && r.authorId === userId)
        ? "OWN_ORGANISATION"
        : ticket.sellerId && !withheld.has(ticket.id) ? "SUPPLIER" : "PLATFORM_ONLY",
      replies: replies.map(({ authorId: _authorId, ...reply }) => reply),
    }));
    return NextResponse.json({ success: true, data });
  } catch (error) {
    log.error("support ticket failed", error, { path: "/api/support" });
    return NextResponse.json({ success: false, error: "Failed to load tickets" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    const userId = session?.user?.id as string | undefined;
    if (!userId) return NextResponse.json({ success: false, error: "Please sign in to open a ticket." }, { status: 401 });

    // Keyed by user, not IP: the route is authenticated, and every ticket is a
    // row an agent has to read. Checked before the body is parsed so a
    // rejected request costs nothing beyond the counter.
    const rl = await checkRateLimit(RATE_LIMITS.supportTicket, userId);
    if (!rl.ok) {
      return NextResponse.json(
        { success: false, error: "Too many tickets — try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(Math.max(1, Math.ceil((rl.resetAt - Date.now()) / 1000))) },
        },
      );
    }

    // The session is a claim about who is asking; the account's current
    // standing comes from the database (same check as the review routes). A
    // suspended or deleted account must not be able to keep filing tickets
    // for agents to read on the strength of a cookie issued before the
    // suspension.
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { role: true, status: true, deletedAt: true, sessionsValidAfter: true },
    });
    if (!user || !requireDurableSessionGate(session, user)) {
      return NextResponse.json({ success: false, error: "An active account is required to open a ticket." }, { status: 403 });
    }

    const bodyResult = await readJsonBodyResult(req, { maxBytes: 32 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
    if (!bodyResult.ok) return NextResponse.json({ success: false, error: bodyResult.error }, { status: bodyResult.status });
    const body = bodyResult.data;
    const parsed = CreateTicketSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0]?.message ?? "Invalid ticket.";
      return NextResponse.json({ success: false, error: first }, { status: 400 });
    }
    const { subject, description, category, orderRef } = parsed.data;

    // If the requester names an order, the ticket can be placed in the
    // seller's support workspace. Trust is relational: the order must belong
    // to this buyer (or their durable company) and every line must be from
    // that one seller. An unrecognised reference stays a customer/admin ticket;
    // it must not expose a seller's queue through a guessed order number. An
    // order shared by several sellers stays with the platform team.
    let sellerId: string | null = null;
    let multipleSuppliers = false;
    if (orderRef) {
      const member = await db.companyMember.findUnique({
        where: { userId },
        select: {
          companyId: true,
          role: true,
          isActive: true,
          company: { select: { status: true, deletedAt: true } },
        },
      });
      const durableCompany = member && isDurableB2BMember({
        role: member.role,
        isActive: member.isActive,
        company: member.company,
        user: { role: user.role, status: user.status, deletedAt: user.deletedAt },
      }) ? member : null;
      const order = await db.order.findFirst({
        where: {
          orderNumber: orderRef,
          ...readableOrderScope(userId, durableCompany?.companyId),
          items: { some: {} },
        },
        select: { items: { select: { sellerId: true }, distinct: ["sellerId"], take: 2 } },
      });
      multipleSuppliers = (order?.items.length ?? 0) > 1;
      sellerId = order && !multipleSuppliers ? order.items[0]?.sellerId ?? null : null;
    }

    const ticket = await db.supportTicket.create({
      data: { ticketNumber: ticketNumber(), userId, sellerId, subject, description, category, orderRef },
    });

    // No response-time promise in the message: nothing measures or enforces one.
    const visibility = sellerId ? "SUPPLIER" : multipleSuppliers ? "MULTIPLE_SUPPLIERS" : "PLATFORM_ONLY";
    return NextResponse.json({ success: true, data: { ...ticket, visibility }, message: "Ticket submitted. Track its status on the support page." });
  } catch (error) {
    log.error("support ticket failed", error, { path: "/api/support" });
    return NextResponse.json({ success: false, error: "Failed to submit ticket" }, { status: 500 });
  }
}
