import { Prisma, type Message, type RFQStatus } from "@prisma/client";
import { db, AuditAction } from "../index";
import { lockUserCommerceRows, requireCurrentSellerActor } from "./checkout-invariants";
import { notifyUser } from "./notifications";

/**
 * Thread messaging between a buyer and a seller organisation.
 *
 * There is no `messages.*` key in the seller permission vocabulary (the nav in
 * apps/seller/src/components/layout/seller-layout.tsx gates the inbox on
 * `rfqs.view`, and staff grants were issued against that list). Replies and
 * read receipts therefore ride on the same capability that lets a member see
 * the inbox: inventing a new key would silently strand every existing staff
 * grant behind a permission nobody has been given.
 */
export const SELLER_MESSAGING_PERMISSION = "rfqs.view";

/** Longest reply body accepted. Mirrors the zod bound in the seller action. */
export const MESSAGE_BODY_MAX_LENGTH = 4000;

/**
 * Inbox page size. The list is newest-activity-first and the page says when
 * it has been cut at this many rows, so an older thread is never silently
 * absent from a seller's inbox.
 */
export const THREAD_INBOX_LIMIT = 100;

/**
 * A refusal the seller is meant to read ("closed", "not found", "empty"), as
 * opposed to a failure the seller must not read: a Prisma connection error
 * carries the database host in its message, and a foreign-key violation names
 * tables. The action surfaces this class verbatim and hides everything else
 * behind a generic line plus a server-side log.
 */
export class MessagingRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessagingRefusal";
  }
}

/**
 * Buyer-side messages that the seller has not yet read. The dashboard badge
 * (services/products.ts getSellerDashboard) and the inbox both count with this
 * same predicate so the two numbers can never disagree.
 */
export const UNREAD_BUYER_MESSAGE_WHERE = {
  senderType: "BUYER",
  isRead: false,
} satisfies Prisma.MessageWhereInput;

function messageBody(value: string, label: "Message" | "Reply"): string {
  const body = value.trim();
  if (!body) throw new MessagingRefusal(`${label} cannot be empty`);
  if (body.length > MESSAGE_BODY_MAX_LENGTH) {
    throw new MessagingRefusal(`${label} is limited to ${MESSAGE_BODY_MAX_LENGTH} characters`);
  }
  return body;
}

/**
 * What a seller is shown of the buyer's identity: first name and last initial.
 * The buyer never chose to hand the seller their full name — the thread was
 * opened around an RFQ or an order, not a contact exchange — so the seller UI
 * gets the same abbreviated form everywhere. Kept here rather than in a page
 * so there is exactly one definition of that exposure.
 */
export function buyerDisplayName(buyer: { firstName: string; lastName: string }): string {
  const first = buyer.firstName.trim();
  const initial = buyer.lastName.trim().charAt(0);
  return initial ? `${first} ${initial}.` : first;
}

/**
 * Inbox rows for one seller, newest activity first. Unread is counted per
 * thread with the shared predicate rather than inferred from the last message
 * so a buyer who wrote three times before the seller looked is reported as
 * three unread, the same number the dashboard badge shows.
 */
export async function listSellerThreads(sellerId: string) {
  return db.messageThread.findMany({
    where: { sellerId },
    orderBy: { updatedAt: "desc" },
    take: THREAD_INBOX_LIMIT,
    include: {
      messages: { orderBy: { createdAt: "desc" }, take: 1, select: { body: true, senderType: true, createdAt: true } },
      _count: { select: { messages: { where: UNREAD_BUYER_MESSAGE_WHERE } } },
    },
  });
}

/**
 * Unread buyer messages across every thread of a seller — the inbox header
 * count and the layout badge. Same predicate as the dashboard projection.
 */
export async function countSellerUnreadMessages(sellerId: string) {
  return db.message.count({ where: { thread: { sellerId }, ...UNREAD_BUYER_MESSAGE_WHERE } });
}

/**
 * One thread with its conversation, scoped to the seller that owns it.
 * `MessageThread` carries only the buyer's id (no relation), and the RFQ and
 * order it hangs off are optional foreign keys without relations either, so
 * the labels the page needs are resolved here in one place. Returns null for
 * a thread that exists but belongs to another seller — the page treats that
 * exactly like a missing id.
 */
export async function getSellerThread(threadId: string, sellerId: string) {
  const thread = await db.messageThread.findFirst({
    where: { id: threadId, sellerId },
    include: {
      messages: {
        // Replies stamp createdAt explicitly, so two written in the same
        // millisecond need the id as a tiebreak to render in a stable order.
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { sender: { select: { firstName: true, lastName: true } } },
      },
    },
  });
  if (!thread) return null;

  const [buyer, rfq, order] = await Promise.all([
    db.user.findUnique({
      where: { id: thread.buyerId },
      select: { firstName: true, lastName: true, companyMember: { select: { company: { select: { nameEn: true } } } } },
    }),
    thread.rfqId
      ? db.rFQRequest.findUnique({ where: { id: thread.rfqId }, select: { id: true, rfqNumber: true, status: true, sellerId: true } })
      : null,
    thread.orderId
      // Only an order that carries this seller's lines is linkable from the
      // seller portal (apps/seller/src/app/orders/[id] scopes on the same
      // predicate); anything else is shown by number without a link.
      ? db.order.findUnique({
          where: { id: thread.orderId },
          select: { id: true, orderNumber: true, items: { where: { sellerId }, take: 1, select: { id: true } } },
        })
      : null,
  ]);

  return {
    ...thread,
    unreadCount: thread.messages.filter((m) => m.senderType === "BUYER" && !m.isRead).length,
    buyer: buyer
      ? { displayName: buyerDisplayName(buyer), companyName: buyer.companyMember?.company.nameEn ?? null }
      : null,
    rfq,
    order: order ? { id: order.id, orderNumber: order.orderNumber, sellerHasLines: order.items.length > 0 } : null,
  };
}

/**
 * What a seller may do with an RFQ from its inbox.
 *
 * - "quoted": this seller's own quote is on file (QUOTED / NEGOTIATING /
 *   ACCEPTED with the RFQ claimed by this seller) — the quote can be viewed.
 * - "open": still quotable by this seller — unclaimed and SUBMITTED /
 *   UNDER_REVIEW, or claimed by this seller but not yet quoted. Mirrors the
 *   visibility predicate in rfq.ts getRFQsForSeller and the claim rule in
 *   submitQuote, so the inbox never offers a control the service would refuse.
 * - "closed": nothing for this seller to do (declined, expired, cancelled,
 *   draft, or quoted by another seller). The row shows its status and no
 *   control, rather than a button that leads nowhere.
 */
export function sellerRfqPosture(
  rfq: { status: RFQStatus; sellerId: string | null },
  sellerId: string,
): "quoted" | "open" | "closed" {
  const mine = rfq.sellerId === sellerId;
  if (mine && (rfq.status === "QUOTED" || rfq.status === "NEGOTIATING" || rfq.status === "ACCEPTED")) return "quoted";
  if ((rfq.sellerId === null || mine) && (rfq.status === "SUBMITTED" || rfq.status === "UNDER_REVIEW")) return "open";
  return "closed";
}

export interface ReplyToThreadInput {
  threadId: string;
  sellerId: string;
  actorId: string;
  body: string;
  /** Test seam: runs after the actor is fenced, before the thread is read. */
  afterActorLock?: () => Promise<void>;
}

export interface ReplyToThreadResult {
  message: Message;
  /** Buyer messages flipped to read as a consequence of this reply. */
  markedRead: number;
  /** True when this reply was the seller's first response on the thread. */
  firstResponse: boolean;
}

/**
 * Append a seller reply to an open thread.
 *
 * Runs under the same actor fence as quoting so a suspended member or a
 * rejected seller cannot slip a message past the revocation. The thread is
 * looked up by id AND sellerId inside the transaction; a thread belonging to
 * another seller is indistinguishable from a missing one. Replying implies the
 * seller has read what the buyer wrote, so the buyer's unread messages in the
 * thread are marked read in the same commit — otherwise the inbox badge would
 * keep counting a conversation the seller has already answered.
 */
export async function replyToThread(input: ReplyToThreadInput): Promise<ReplyToThreadResult> {
  const body = messageBody(input.body, "Reply");

  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, SELLER_MESSAGING_PERMISSION);
    await input.afterActorLock?.();
    // Two members of the same seller answering at once must not both claim the
    // first response, and a close racing a reply must be ordered one way or the
    // other. One fence per thread settles both.
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`message-thread:${input.threadId}`}))`,
    );

    const thread = await tx.messageThread.findFirst({
      where: { id: input.threadId, sellerId: input.sellerId },
      select: {
        id: true, buyerId: true, rfqId: true, isOpen: true, firstResponseAt: true,
        seller: { select: { businessNameEn: true, businessNameAr: true } },
      },
    });
    if (!thread) throw new MessagingRefusal("Thread not found");
    if (!thread.isOpen) throw new MessagingRefusal("This thread is closed; replies are no longer accepted");

    const now = new Date();
    const message = await tx.message.create({
      data: {
        threadId: thread.id,
        // The RFQ page selects its conversation by rfqId, the inbox by thread.
        rfqId: thread.rfqId,
        senderId: input.actorId,
        senderType: "SELLER",
        body,
        createdAt: now,
      },
    });
    const read = await tx.message.updateMany({
      where: { threadId: thread.id, ...UNREAD_BUYER_MESSAGE_WHERE },
      data: { isRead: true, readAt: now },
    });
    const firstResponse = thread.firstResponseAt === null;
    await tx.messageThread.update({
      where: { id: thread.id },
      // updatedAt drives inbox ordering; set explicitly so it equals the
      // message timestamp rather than whatever @updatedAt resolves to later
      // in the transaction.
      data: { updatedAt: now, ...(firstResponse ? { firstResponseAt: now } : {}) },
    });
    // Same shape as quote submission: who answered which buyer conversation and
    // when. The body is deliberately not copied into the audit row — the
    // Message row is the record; the audit entry is the provenance.
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "Message",
        entityId: message.id,
        action: AuditAction.CREATE,
        before: { firstResponseAt: thread.firstResponseAt?.toISOString() ?? null },
        after: {
          threadId: thread.id,
          rfqId: thread.rfqId,
          firstResponseAt: (firstResponse ? now : thread.firstResponseAt!).toISOString(),
          buyerMessagesMarkedRead: read.count,
        },
      },
    });

    const buyer = await tx.user.findFirst({ where: { id: thread.buyerId, deletedAt: null }, select: { id: true } });
    if (buyer) {
      await notifyUser(tx, {
        userId: buyer.id,
        type: "MESSAGE",
        titleEn: `New message from ${thread.seller.businessNameEn}`,
        titleAr: `رسالة جديدة من ${thread.seller.businessNameAr ?? thread.seller.businessNameEn}`,
        bodyEn: "Open your inbox to read and reply.",
        bodyAr: "افتح صندوق الرسائل للقراءة والرد.",
        data: { threadId: thread.id },
      });
    }

    return { message, markedRead: read.count, firstResponse };
  });
}

/**
 * Mark the buyer's unread messages in a thread as read on behalf of a seller
 * member. Opening the thread is what triggers this, so the caller should check
 * there is something to mark before paying for the actor fence. Returns the
 * number of messages flipped; a thread that is not this seller's is reported
 * as not found rather than silently returning zero.
 */
export async function markThreadRead(threadId: string, sellerId: string, actorId: string) {
  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, actorId, sellerId, SELLER_MESSAGING_PERMISSION);
    const thread = await tx.messageThread.findFirst({
      where: { id: threadId, sellerId },
      select: { id: true },
    });
    if (!thread) throw new MessagingRefusal("Thread not found");
    const read = await tx.message.updateMany({
      where: { threadId: thread.id, ...UNREAD_BUYER_MESSAGE_WHERE },
      data: { isRead: true, readAt: new Date() },
    });
    return read.count;
  });
}

// ── The buyer's side ─────────────────────────────────────────────────────────

export const UNREAD_SELLER_MESSAGE_WHERE = {
  senderType: "SELLER",
  isRead: false,
} satisfies Prisma.MessageWhereInput;

type Reader = Prisma.TransactionClient | typeof db;

const currentCompanyOf = (userId: string) =>
  ({ status: "ACTIVE", deletedAt: null, members: { some: { userId, isActive: true } } }) satisfies Prisma.CompanyWhereInput;

/** Own personal orders, plus company orders while still an active member. */
const buyerOrderScope = (userId: string): Prisma.OrderWhereInput => ({
  OR: [
    { userId, type: "B2C", companyId: null },
    { type: "B2B", company: currentCompanyOf(userId) },
  ],
});

/**
 * A thread about a company order or RFQ is the company's business: it closes to
 * the person who opened it once they can no longer read that order or RFQ.
 */
async function readableBuyerThreads<T extends { orderId: string | null; rfqId: string | null }>(
  client: Reader,
  buyerId: string,
  threads: T[],
): Promise<T[]> {
  const orderIds = threads.flatMap((thread) => (thread.orderId ? [thread.orderId] : []));
  const rfqIds = threads.flatMap((thread) => (thread.rfqId ? [thread.rfqId] : []));
  const [orders, rfqs] = await Promise.all([
    orderIds.length
      ? client.order.findMany({ where: { id: { in: orderIds }, ...buyerOrderScope(buyerId) }, select: { id: true } })
      : [],
    rfqIds.length
      ? client.rFQRequest.findMany({
          where: { id: { in: rfqIds }, OR: [{ companyId: null, buyerId }, { company: currentCompanyOf(buyerId) }] },
          select: { id: true },
        })
      : [],
  ]);
  const open = new Set([...orders, ...rfqs].map((row) => row.id));
  return threads.filter((thread) => (!thread.orderId || open.has(thread.orderId)) && (!thread.rfqId || open.has(thread.rfqId)));
}

export interface BuyerThreadTarget {
  buyerId: string;
  sellerId: string;
  orderId?: string | null;
  productId?: string | null;
}

/**
 * Who a buyer may start a conversation with: a seller trading publicly, or one
 * they have an order with. The subject is taken from the order or product, never
 * typed, so the thread row itself carries no personal text.
 */
async function resolveBuyerThreadTarget(client: Reader, input: BuyerThreadTarget) {
  const buyer = await client.user.findFirst({
    where: { id: input.buyerId, status: "ACTIVE", deletedAt: null },
    select: { id: true },
  });
  if (!buyer) throw new MessagingRefusal("Your account cannot send messages");

  const orderWhere = { items: { some: { sellerId: input.sellerId } }, ...buyerOrderScope(input.buyerId) };
  const order = input.orderId
    ? await client.order.findFirst({ where: { id: input.orderId, ...orderWhere }, select: { id: true, orderNumber: true } })
    : null;
  if (input.orderId && !order) throw new MessagingRefusal("Order not found");

  const seller = await client.sellerProfile.findFirst({
    where: { id: input.sellerId, deletedAt: null },
    select: { id: true, userId: true, status: true, businessNameEn: true, businessNameAr: true },
  });
  const allowed = seller
    && (seller.status === "ACTIVE" || order || (await client.order.findFirst({ where: orderWhere, select: { id: true } })));
  if (!seller || !allowed) throw new MessagingRefusal("This seller is not available");

  const product = !order && input.productId
    ? await client.product.findFirst({
        where: { id: input.productId, sellerId: seller.id, deletedAt: null },
        select: { nameEn: true },
      })
    : null;
  if (!order && input.productId && !product) throw new MessagingRefusal("Product not found");

  return {
    seller,
    orderId: order?.id ?? null,
    subject: order ? `Order ${order.orderNumber}` : product?.nameEn ?? null,
  };
}

/** The open conversation a new message on this subject would continue. */
function openThreadWhere(buyerId: string, target: { seller: { id: string }; orderId: string | null; subject: string | null }) {
  return { buyerId, sellerId: target.seller.id, orderId: target.orderId, subject: target.subject, rfqId: null, isOpen: true };
}

/** What the "new message" page shows; null when the buyer may not write. */
export async function getBuyerThreadStart(input: BuyerThreadTarget) {
  try {
    const target = await resolveBuyerThreadTarget(db, input);
    const existing = await db.messageThread.findFirst({ where: openThreadWhere(input.buyerId, target), select: { id: true } });
    return {
      sellerName: target.seller.businessNameEn,
      sellerNameAr: target.seller.businessNameAr,
      subject: target.subject,
      threadId: existing?.id ?? null,
    };
  } catch (error) {
    if (error instanceof MessagingRefusal) return null;
    throw error;
  }
}

async function appendBuyerMessage(
  tx: Prisma.TransactionClient,
  thread: { id: string; sellerId: string; rfqId: string | null },
  buyerId: string,
  body: string,
): Promise<Message> {
  const now = new Date();
  const message = await tx.message.create({
    data: { threadId: thread.id, rfqId: thread.rfqId, senderId: buyerId, senderType: "BUYER", body, createdAt: now },
  });
  // Writing back means the buyer has seen what was there.
  await tx.message.updateMany({
    where: { threadId: thread.id, ...UNREAD_SELLER_MESSAGE_WHERE },
    data: { isRead: true, readAt: now },
  });
  await tx.messageThread.update({ where: { id: thread.id }, data: { updatedAt: now } });
  await tx.auditLog.create({
    data: {
      actorId: buyerId,
      sellerId: thread.sellerId,
      entityType: "Message",
      entityId: message.id,
      action: AuditAction.CREATE,
      after: { threadId: thread.id, rfqId: thread.rfqId },
    },
  });

  // Only people who can open the seller inbox. The notice carries neither the
  // buyer's name nor their words: it outlives the buyer's erasure.
  const seller = await tx.sellerProfile.findUniqueOrThrow({
    where: { id: thread.sellerId },
    select: {
      userId: true,
      sellerMemberships: {
        where: {
          isActive: true,
          permissions: { hasSome: [SELLER_MESSAGING_PERMISSION, "*"] },
          user: { status: "ACTIVE", deletedAt: null },
        },
        select: { userId: true },
      },
    },
  });
  for (const userId of new Set([seller.userId, ...seller.sellerMemberships.map((member) => member.userId)])) {
    if (userId === buyerId) continue;
    await notifyUser(tx, {
      userId,
      type: "MESSAGE",
      titleEn: "New buyer message",
      titleAr: "رسالة جديدة من مشترٍ",
      bodyEn: "Open Messages to read and reply.",
      bodyAr: "افتح الرسائل للقراءة والرد.",
      data: { threadId: thread.id, sellerId: thread.sellerId },
    });
  }
  return message;
}

/** Send a buyer's first message, continuing the open conversation on the same subject if there is one. */
export async function startBuyerThread(input: BuyerThreadTarget & { body: string }) {
  const body = messageBody(input.body, "Message");
  return db.$transaction(async (tx) => {
    await lockUserCommerceRows(tx, [input.buyerId]);
    const target = await resolveBuyerThreadTarget(tx, input);
    // The buyer lock above also stops a double submit creating two threads.
    const thread =
      (await tx.messageThread.findFirst({ where: openThreadWhere(input.buyerId, target) })) ??
      (await tx.messageThread.create({
        data: { buyerId: input.buyerId, sellerId: target.seller.id, orderId: target.orderId, subject: target.subject },
      }));
    const message = await appendBuyerMessage(tx, thread, input.buyerId, body);
    return { thread, message };
  });
}

/** A buyer's reply on their own open thread. */
export async function replyToThreadAsBuyer(input: { threadId: string; buyerId: string; body: string }) {
  const body = messageBody(input.body, "Reply");
  return db.$transaction(async (tx) => {
    await lockUserCommerceRows(tx, [input.buyerId]);
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`message-thread:${input.threadId}`}))`);
    const buyer = await tx.user.findFirst({
      where: { id: input.buyerId, status: "ACTIVE", deletedAt: null },
      select: { id: true },
    });
    if (!buyer) throw new MessagingRefusal("Your account cannot send messages");
    const found = await tx.messageThread.findFirst({ where: { id: input.threadId, buyerId: input.buyerId } });
    const [thread] = await readableBuyerThreads(tx, input.buyerId, found ? [found] : []);
    if (!thread) throw new MessagingRefusal("Thread not found");
    if (!thread.isOpen) throw new MessagingRefusal("This thread is closed; replies are no longer accepted");
    return appendBuyerMessage(tx, thread, input.buyerId, body);
  });
}

/** The buyer's inbox, newest activity first. */
export async function listBuyerThreads(buyerId: string) {
  const threads = await db.messageThread.findMany({
    where: { buyerId },
    orderBy: { updatedAt: "desc" },
    take: THREAD_INBOX_LIMIT,
    include: {
      seller: { select: { businessNameEn: true, businessNameAr: true } },
      messages: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { body: true, senderType: true, createdAt: true } },
      _count: { select: { messages: { where: UNREAD_SELLER_MESSAGE_WHERE } } },
    },
  });
  return (await readableBuyerThreads(db, buyerId, threads)).map(({ _count, ...thread }) => ({
    ...thread,
    unreadCount: _count.messages,
  }));
}

/**
 * One of the buyer's conversations, or null. Sender names are left out: the
 * buyer deals with the seller business, not with a named member of its staff.
 */
export async function getBuyerThread(threadId: string, buyerId: string) {
  const found = await db.messageThread.findFirst({
    where: { id: threadId, buyerId },
    include: {
      seller: { select: { businessNameEn: true, businessNameAr: true } },
      messages: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, senderType: true, body: true, createdAt: true, isRead: true },
      },
    },
  });
  const [thread] = await readableBuyerThreads(db, buyerId, found ? [found] : []);
  return thread ?? null;
}

/** Mark the seller's messages in the buyer's own thread as read. */
export async function markBuyerThreadRead(threadId: string, buyerId: string) {
  const thread = await db.messageThread.findFirst({ where: { id: threadId, buyerId }, select: { id: true } });
  if (!thread) throw new MessagingRefusal("Thread not found");
  const read = await db.message.updateMany({
    where: { threadId: thread.id, ...UNREAD_SELLER_MESSAGE_WHERE },
    data: { isRead: true, readAt: new Date() },
  });
  return read.count;
}
