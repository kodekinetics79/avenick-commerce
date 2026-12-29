/**
 * Copy for the signed-in account surfaces — orders, returns — plus the public
 * system-status page, in two languages.
 *
 * Same contract and the same caveat as `../auth/identity-copy`: this is shaped
 * exactly like a next-intl namespace so it can be lifted into
 * `apps/customer/messages/{en,ar}.json` verbatim once that file is not being
 * edited by another track. No JSX, no "use client" directive (law 9 — a server
 * page calls these functions directly), interpolation by argument.
 *
 * TWO RULES THAT ARE NOT STYLE, AND WHICH THE NEXT EDITOR MUST KEEP:
 *
 * 1. STATUS KEYS ARE NEVER TRANSLATED — only their labels are. `ORDER.status`,
 *    `Return.status` and the return REASON are values the platform stores and a
 *    seller and an operator read back. A localised value written into the
 *    database is a data defect that looks like a translation.
 *
 * 2. NOTHING HERE PROMISES A TIME. No delivery window, no review SLA, no
 *    response time, no refund date. The platform measures none of them, so
 *    neither language may state one, and the two languages may never differ
 *    about which facts exist.
 */

import type { IdentityLocale } from "../auth/identity-copy";

interface AccountDictionary {
  readonly orders: {
    readonly eyebrow: string;
    readonly title: string;
    readonly returnsAction: string;
    readonly dateline: (shown: number) => string;
    readonly datelineFiltered: (status: string, shown: number) => string;
    readonly bandInProgress: string;
    readonly bandShipped: string;
    readonly bandDelivered: string;
    readonly bandBasis: string;
    readonly filterLabel: string;
    readonly filterAll: string;
    readonly emptyEyebrow: string;
    readonly emptyHeadline: string;
    readonly emptyHeadlineFiltered: (status: string) => string;
    readonly emptyBody: string;
    readonly emptyBodyFiltered: string;
    readonly emptyAction: string;
    readonly emptyActionFiltered: string;
    readonly moreItems: (count: number) => string;
    readonly statusLabels: Readonly<Record<string, string>>;
  };
  readonly returns: {
    readonly eyebrow: string;
    readonly title: string;
    readonly description: string;
    readonly signInEyebrow: string;
    readonly signInHeadline: string;
    readonly signInBody: string;
    readonly signInAction: string;
    readonly listHeading: string;
    readonly outcome: string;
    readonly refundBasis: string;
    readonly newHeading: string;
    readonly newBody: string;
    readonly noneEyebrow: string;
    readonly noneHeadline: string;
    readonly noneBody: string;
    readonly noneAction: string;
    readonly statusLabels: Readonly<Record<string, string>>;
    readonly form: {
      readonly order: string;
      readonly orderPlaceholder: string;
      readonly items: string;
      readonly itemsHint: string;
      readonly quantityFor: (item: string) => string;
      readonly reason: string;
      readonly reasonPlaceholder: string;
      readonly reasonLabels: Readonly<Record<string, string>>;
      readonly notes: string;
      readonly notesPlaceholder: string;
      readonly optional: string;
      readonly submit: string;
      readonly submitting: string;
    };
  };
  readonly dataRights: {
    readonly title: string;
    readonly download: string;
    readonly requestDeletion: string;
    readonly deletionNote: string;
  };
  readonly status: {
    readonly eyebrow: string;
    readonly title: string;
    readonly unreachable: string;
    readonly processHealth: (label: string) => string;
    readonly journeys: (label: string) => string;
    readonly noJourneySynthetic: string;
    readonly components: string;
    readonly polled: (time: string, seconds: number) => string;
    readonly waiting: string;
    readonly labels: Readonly<Record<string, string>>;
    /**
     * What each /api/status component is, in words a buyer reads. The KEYS are
     * the endpoint's component names and are never changed here — /api/status
     * is an ops contract that uptime monitors read — only their labels are.
     */
    readonly componentLabels: Readonly<Record<string, string>>;
    /**
     * A component's measured latency, in the reader's language. /api/status
     * sends it as the English phrase "latency 79ms"; the page reads the figure
     * out of that and sets it here, so an Arabic page never prints the word.
     */
    readonly latency: (ms: number) => string;
  };
}

/**
 * The seven return reasons. THE KEY IS THE STORED VALUE and it is English on
 * purpose: it is written to `Return.reason` and read back by a seller and an
 * operator who may be working in the other language. Only the label localises.
 */
export const RETURN_REASON_VALUES = [
  "Wrong item received",
  "Item damaged / defective",
  "Item not as described",
  "Changed my mind",
  "Order arrived too late",
  "Missing parts / accessories",
  "Other",
] as const;

const EN: AccountDictionary = {
  orders: {
    eyebrow: "Account",
    title: "My orders",
    returnsAction: "Returns",
    // LAW E. The list is ordered and scoped; saying so is what makes the count
    // mean something. Under a filter the scope has to name the filter, or
    // "N shown" reads as the number of orders on the account, which it is not.
    dateline: (shown) => `Orders recorded against this account, newest first · ${shown} shown`,
    datelineFiltered: (status, shown) =>
      `Orders recorded against this account with status “${status}”, newest first · ${shown} shown`,
    bandInProgress: "In progress",
    bandShipped: "Shipped",
    bandDelivered: "Delivered",
    bandBasis: "Counted across every order on this account",
    filterLabel: "Filter orders by status",
    filterAll: "All orders",
    emptyEyebrow: "Nothing recorded",
    emptyHeadline: "No orders on this account yet.",
    emptyHeadlineFiltered: (status) => `No ${status} orders on this account.`,
    emptyBody: "An order appears here as soon as it is placed, with the status currently recorded against it.",
    emptyBodyFiltered: "Clear the filter to see every order recorded against this account.",
    emptyAction: "Browse products",
    emptyActionFiltered: "Show all orders",
    moreItems: (count) => `+ ${count} more item${count === 1 ? "" : "s"}`,
    statusLabels: {
      PENDING_PAYMENT: "Pending payment",
      CONFIRMED: "Confirmed",
      PROCESSING: "Processing",
      READY_FOR_PICKUP: "Ready for pickup",
      SHIPPED: "Shipped",
      DELIVERED: "Delivered",
      CANCELLED: "Cancelled",
      RETURNED: "Returned",
    },
  },
  returns: {
    eyebrow: "Account",
    title: "Returns and refunds",
    description: "Request a return for delivered items, then follow its review here.",
    signInEyebrow: "Sign in required",
    signInHeadline: "A return belongs to the account that placed the order.",
    signInBody: "Sign in to request a return for delivered items, or to follow one already under review.",
    signInAction: "Sign in",
    listHeading: "Your return requests",
    outcome: "Outcome",
    refundBasis:
      "Refund amounts as recorded against each return, each in the order’s own currency · no conversion applied",
    newHeading: "Start a new return",
    newBody: "Choose an order with delivered items, pick them, and say what went wrong.",
    noneEyebrow: "Nothing eligible",
    noneHeadline: "No delivered items on this account can be returned right now.",
    noneBody: "A return can only be started for items that have been marked delivered.",
    noneAction: "View your orders",
    statusLabels: {
      REQUESTED: "Under review",
      APPROVED: "Approved",
      REJECTED: "Rejected",
      IN_TRANSIT: "In transit",
      RECEIVED: "Received",
      REFUNDED: "Refunded",
    },
    form: {
      order: "Order",
      orderPlaceholder: "Select an order with delivered items…",
      items: "Items and quantities",
      itemsHint: "Tick each item you are returning. The quantity may not exceed what was ordered.",
      quantityFor: (item) => `Return quantity for ${item}`,
      reason: "Reason",
      reasonPlaceholder: "Select a reason…",
      reasonLabels: {
        "Wrong item received": "Wrong item received",
        "Item damaged / defective": "Item damaged or defective",
        "Item not as described": "Item not as described",
        "Changed my mind": "Changed my mind",
        "Order arrived too late": "Order arrived too late",
        "Missing parts / accessories": "Missing parts or accessories",
        Other: "Other",
      },
      notes: "Details",
      notesPlaceholder: "Which items, what happened, photos to follow…",
      optional: "Optional.",
      submit: "Submit return request",
      submitting: "Submitting…",
    },
  },
  dataRights: {
    title: "Your data",
    download: "Download my data",
    requestDeletion: "Request account deletion",
    deletionNote: "Deleting an account is not automatic: an administrator carries it out after you ask through support.",
  },
  status: {
    eyebrow: "System",
    title: "System status",
    unreachable: "Unable to reach the status endpoint",
    // Scoped deliberately. "All systems operational" claimed health for customer
    // journeys and integrations this endpoint never measures.
    processHealth: (label) => `Process health: ${label}`,
    journeys: (label) => `Customer journeys: ${label}`,
    // "no journey synthetic has run against this deployment" was the ops
    // runbook's sentence printed to a buyer. The fact is kept; the jargon is not.
    noJourneySynthetic: "not yet checked automatically",
    components: "Components",
    polled: (time, seconds) => `Last polled ${time} · refreshed every ${seconds}s`,
    waiting: "Waiting for the first poll",
    labels: {
      operational: "Operational",
      degraded: "Degraded",
      down: "Down",
      unverified: "Unverified",
      not_configured: "Not configured",
    },
    componentLabels: {
      api: "Storefront service",
      database: "Database",
      "database-circuit": "Database connection guard",
      "external-integrations": "Partner integrations",
      "primary-journeys": "Customer journeys",
    },
    latency: (ms) => `latency ${ms}ms`,
  },
};

const AR: AccountDictionary = {
  orders: {
    eyebrow: "الحساب",
    title: "طلباتي",
    returnsAction: "المرتجعات",
    dateline: (shown) => `الطلبات المسجّلة على هذا الحساب، الأحدث أولاً · ${shown} معروضة`,
    datelineFiltered: (status, shown) =>
      `الطلبات المسجّلة على هذا الحساب بحالة «${status}»، الأحدث أولاً · ${shown} معروضة`,
    bandInProgress: "قيد التنفيذ",
    bandShipped: "تم الشحن",
    bandDelivered: "تم التسليم",
    bandBasis: "محسوبة على كل طلبات هذا الحساب",
    filterLabel: "تصفية الطلبات حسب الحالة",
    filterAll: "كل الطلبات",
    emptyEyebrow: "لا يوجد سجل",
    emptyHeadline: "لا توجد طلبات على هذا الحساب بعد.",
    emptyHeadlineFiltered: (status) => `لا توجد طلبات بحالة «${status}» على هذا الحساب.`,
    emptyBody: "يظهر الطلب هنا فور تقديمه، مع الحالة المسجّلة عليه حالياً.",
    emptyBodyFiltered: "أزل التصفية لعرض كل الطلبات المسجّلة على هذا الحساب.",
    emptyAction: "تصفّح المنتجات",
    emptyActionFiltered: "عرض كل الطلبات",
    moreItems: (count) => `+ ${count} منتج آخر`,
    statusLabels: {
      PENDING_PAYMENT: "بانتظار الدفع",
      CONFIRMED: "مؤكَّد",
      PROCESSING: "قيد المعالجة",
      READY_FOR_PICKUP: "جاهز للاستلام",
      SHIPPED: "تم الشحن",
      DELIVERED: "تم التسليم",
      CANCELLED: "ملغى",
      RETURNED: "مُرتجع",
    },
  },
  returns: {
    eyebrow: "الحساب",
    title: "المرتجعات والاستردادات",
    description: "اطلب إرجاع منتجات تم تسليمها، ثم تابع مراجعة الطلب هنا.",
    signInEyebrow: "يلزم تسجيل الدخول",
    signInHeadline: "طلب الإرجاع مرتبط بالحساب الذي قدّم الطلب.",
    signInBody: "سجّل الدخول لطلب إرجاع منتجات تم تسليمها، أو لمتابعة طلب إرجاع قيد المراجعة.",
    signInAction: "تسجيل الدخول",
    listHeading: "طلبات الإرجاع الخاصة بك",
    outcome: "النتيجة",
    refundBasis: "مبالغ الاسترداد كما هي مسجّلة على كل طلب إرجاع، كلٌّ بعملة طلبه · دون أي تحويل",
    newHeading: "بدء طلب إرجاع",
    newBody: "اختر طلباً يحتوي على منتجات تم تسليمها، وحدّدها، واذكر ما حدث.",
    noneEyebrow: "لا يوجد طلب مؤهّل",
    noneHeadline: "لا توجد منتجات مُسلَّمة على هذا الحساب يمكن إرجاعها حالياً.",
    noneBody: "لا يمكن بدء الإرجاع إلا لمنتجات تم تسجيلها كمُسلَّمة.",
    noneAction: "عرض طلباتك",
    statusLabels: {
      REQUESTED: "قيد المراجعة",
      APPROVED: "تمت الموافقة",
      REJECTED: "مرفوض",
      IN_TRANSIT: "قيد الشحن",
      RECEIVED: "تم الاستلام",
      REFUNDED: "تم الاسترداد",
    },
    form: {
      order: "الطلب",
      orderPlaceholder: "اختر طلباً يحتوي على منتجات تم تسليمها…",
      items: "المنتجات والكميات",
      itemsHint: "حدّد كل منتج ترغب في إرجاعه. لا يجوز أن تتجاوز الكمية ما تم طلبه.",
      quantityFor: (item) => `كمية الإرجاع من ${item}`,
      reason: "السبب",
      reasonPlaceholder: "اختر السبب…",
      reasonLabels: {
        "Wrong item received": "استلمت منتجاً خاطئاً",
        "Item damaged / defective": "المنتج تالف أو به عيب",
        "Item not as described": "المنتج لا يطابق الوصف",
        "Changed my mind": "غيّرت رأيي",
        "Order arrived too late": "وصل الطلب متأخراً",
        "Missing parts / accessories": "أجزاء أو ملحقات ناقصة",
        Other: "سبب آخر",
      },
      notes: "التفاصيل",
      notesPlaceholder: "أي منتجات، وما الذي حدث، وهل ستُرفق صور…",
      optional: "اختياري.",
      submit: "إرسال طلب الإرجاع",
      submitting: "جارٍ الإرسال…",
    },
  },
  dataRights: {
    title: "بياناتك",
    download: "تنزيل بياناتي",
    requestDeletion: "طلب حذف الحساب",
    deletionNote: "حذف الحساب ليس تلقائياً: ينفّذه أحد المسؤولين بعد أن تطلبه عبر الدعم.",
  },
  status: {
    eyebrow: "النظام",
    title: "حالة النظام",
    unreachable: "تعذّر الوصول إلى نقطة حالة النظام",
    processHealth: (label) => `حالة التشغيل: ${label}`,
    journeys: (label) => `رحلات العملاء: ${label}`,
    noJourneySynthetic: "لم تُفحص آلياً بعد",
    components: "المكوّنات",
    polled: (time, seconds) => `آخر استعلام ${time} · يُحدَّث كل ${seconds} ثانية`,
    waiting: "بانتظار أول استعلام",
    labels: {
      operational: "تعمل",
      degraded: "متدهورة",
      down: "متوقفة",
      unverified: "غير مُتحقَّق منها",
      not_configured: "غير مُهيّأة",
    },
    componentLabels: {
      api: "خدمة المتجر",
      database: "قاعدة البيانات",
      "database-circuit": "حماية الاتصال بقاعدة البيانات",
      "external-integrations": "تكاملات الشركاء",
      "primary-journeys": "رحلات العملاء",
    },
    // Western digits, per DESIGN_SYSTEM.md §2.3: one numeral system across both
    // locales keeps a figure tabular.
    latency: (ms) => `زمن الاستجابة ${ms} ملّي ثانية`,
  },
};

export function accountCopy(locale: IdentityLocale): AccountDictionary {
  return locale === "ar" ? AR : EN;
}

/**
 * Company orders are a company ledger, not a second presentation of "My
 * orders". Reuse the status and item language from the personal ledger while
 * naming the commercial owner and its purchase-order workflow explicitly.
 */
export function companyOrderCopy(locale: IdentityLocale): AccountDictionary["orders"] {
  const base = accountCopy(locale).orders;
  if (locale === "ar") {
    return {
      ...base,
      eyebrow: "مساحة الشركة",
      title: "طلبات الشركة",
      returnsAction: "المرتجعات",
      dateline: (shown) => `طلبات هذه الشركة، الأحدث أولاً · ${shown} معروضة`,
      datelineFiltered: (status, shown) =>
        `طلبات هذه الشركة بحالة «${status}»، الأحدث أولاً · ${shown} معروضة`,
      bandBasis: "محسوبة على كل طلبات هذه الشركة",
      emptyHeadline: "لا توجد طلبات لهذه الشركة بعد.",
      emptyHeadlineFiltered: (status) => `لا توجد طلبات للشركة بحالة «${status}».`,
      emptyBody: "يظهر هنا أي طلب يقدّمه عضو مخوّل في الشركة فور تسجيله.",
      emptyBodyFiltered: "أزل التصفية لعرض كل طلبات الشركة.",
    };
  }
  return {
    ...base,
    eyebrow: "Company workspace",
    title: "Company orders",
    returnsAction: "Returns",
    dateline: (shown) => `Orders owned by this company, newest first · ${shown} shown`,
    datelineFiltered: (status, shown) =>
      `Company orders with status “${status}”, newest first · ${shown} shown`,
    bandBasis: "Counted across every order owned by this company",
    emptyHeadline: "No company orders yet.",
    emptyHeadlineFiltered: (status) => `No ${status} company orders.`,
    emptyBody: "An order appears here as soon as an authorised company member places it.",
    emptyBodyFiltered: "Clear the filter to see every order owned by this company.",
  };
}

/**
 * A status component's name as the page prints it.
 *
 * The page used to print `c.name.replace(/-/g, " ")` under a CSS `capitalize`,
 * which put "Database Circuit" and "Primary Journeys" — the endpoint's internal
 * identifiers — in front of a buyer. A name this dictionary does not know yet
 * still renders, de-hyphenated with its first letter raised, so a component
 * added to /api/status appears rather than vanishing; it just reads like an
 * identifier until it is given a label here.
 */
export function statusComponentLabel(
  labels: AccountDictionary["status"]["componentLabels"],
  name: string,
): string {
  const known = labels[name];
  if (known) return known;
  const spaced = name.replace(/-/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The one component detail worth printing beside its pill: a measured latency.
 *
 * Every other detail /api/status sends is either the pill again in ops words —
 * "CLOSED", "none configured", "no synthetic configured" — or an English
 * sentence with no Arabic twin. The pill already carries the state, in the
 * reader's language, so those are withheld rather than translated. A latency is
 * different: it is the one thing on the row the pill does not already say.
 *
 * It is NOT passed through as sent. The endpoint's detail is the English phrase
 * "latency 79ms", and printing it verbatim put that English on the Arabic page
 * beside Arabic labels and pills. Only the figure is taken from it; the words
 * come from the dictionary.
 */
export function statusComponentDetail(
  t: AccountDictionary["status"],
  detail: string | undefined,
): string | null {
  const measured = detail ? /^latency (\d+)ms$/.exec(detail) : null;
  return measured ? t.latency(Number(measured[1])) : null;
}
