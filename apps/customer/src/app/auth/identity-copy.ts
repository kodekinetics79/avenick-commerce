/**
 * The identity track's copy, in two languages, as ONE dictionary.
 *
 * WHY THIS FILE EXISTS AT ALL, and the honest caveat.
 *
 * Round one shipped these screens with strings like `label="Email / البريد
 * الإلكتروني"` — both languages, welded together, shown to both audiences. That
 * is not bilingual; it is a product that never decided. An Arabic buyer read a
 * form whose every label carried an English word it did not need, and an English
 * buyer read the mirror image. It is also the exact defect the direction names:
 * "a page where two labels come from the message tree and one is hardcoded
 * eventually renders half-translated in front of an Arabic buyer, which says the
 * Arabic build is a setting rather than a design."
 *
 * The correct home for these strings is `apps/customer/messages/{en,ar}.json`
 * under an `identity` namespace, read through next-intl. That file is owned by
 * another track and was being edited concurrently while this one was written, so
 * this module is shaped EXACTLY like a next-intl namespace — flat groups, plain
 * strings, no JSX, interpolation by function argument — so lifting it is a copy
 * and a rename of the accessor, not a rewrite. See the cross-track request in
 * the handover note.
 *
 * LAW 9: no "use client" directive here. Server components call `identityCopy`
 * directly; a callable helper exported from a client module is replaced by a
 * client reference in the server graph and fails the production build with a
 * minified TypeError.
 *
 * THE ARABIC IS NOT A TRANSLATION OF THE ENGLISH. Where the two languages want
 * different phrasing they get it. What they never get is different FACTS: every
 * pair below states the same thing about the same system, because a promise that
 * exists in one locale and not the other is a truth defect wearing a flag.
 */

export type IdentityLocale = "en" | "ar";

/** The cookie the root layout reads. Kept here so pages do not re-spell it. */
export const LOCALE_COOKIE = "AVENICK_LOCALE";

export function toIdentityLocale(raw: string | undefined | null): IdentityLocale {
  return raw === "ar" ? "ar" : "en";
}

/**
 * The reset TTL as a person reads it, in the locale they are reading in.
 *
 * `passwordResetTtlLabel()` in lib/password-reset.ts derives the English form
 * from the same constant the token verifier enforces, so the promise can never
 * drift from the expiry. This is that function's Arabic half, and it takes the
 * seconds rather than the English string for the same reason — a translated
 * "30 minutes" would be a copy of a copy.
 *
 * WESTERN DIGITS, deliberately: DESIGN_SYSTEM.md §2.3 pins one numeral system
 * across both locales, which is GCC commerce convention and what lets a figure
 * stay tabular.
 */
export function resetTtlLabel(
  locale: IdentityLocale,
  ttlSeconds: number,
  englishLabel: string,
): string {
  if (locale === "en") return englishLabel;
  if (ttlSeconds % 86400 === 0) return arabicCount(ttlSeconds / 86400, DAY);
  if (ttlSeconds % 3600 === 0) return arabicCount(ttlSeconds / 3600, HOUR);
  if (ttlSeconds % 60 === 0) return arabicCount(ttlSeconds / 60, MINUTE);
  return arabicCount(ttlSeconds, SECOND);
}

/**
 * Arabic counts a noun in four ways, not two, and getting it wrong is the tell
 * that a string was translated rather than written.
 *
 * 1        singular + واحد        ساعة واحدة
 * 2        the dual               ساعتين
 * 3-10     the plural             خمس ساعات  →  5 ساعات
 * 11+      the singular again     24 ساعة    (NOT "24 ساعات")
 *
 * The old form of this helper had `${n} ساعات` for everything above two, which
 * was right for three-to-ten and wrong for every number after it — and the
 * confirmation link this file now describes is 24 hours, landing squarely in
 * the wrong branch.
 *
 * WESTERN DIGITS throughout, per DESIGN_SYSTEM.md §2.3: one numeral system
 * across both locales is GCC commerce convention and what keeps a figure
 * tabular.
 */
type ArabicUnit = { one: string; two: string; few: string; many: string };

const DAY: ArabicUnit = { one: "يوم واحد", two: "يومين", few: "أيام", many: "يوماً" };
const HOUR: ArabicUnit = { one: "ساعة واحدة", two: "ساعتين", few: "ساعات", many: "ساعة" };
const MINUTE: ArabicUnit = { one: "دقيقة واحدة", two: "دقيقتين", few: "دقائق", many: "دقيقة" };
const SECOND: ArabicUnit = { one: "ثانية واحدة", two: "ثانيتين", few: "ثوانٍ", many: "ثانية" };

function arabicCount(n: number, unit: ArabicUnit): string {
  if (n === 1) return unit.one;
  if (n === 2) return unit.two;
  // 3-10 take the plural; 11 and above return to the singular. The rule is on
  // the last two digits, so 103 behaves like 3 and 111 like 11.
  const mod100 = n % 100;
  if (mod100 >= 3 && mod100 <= 10) return `${n} ${unit.few}`;
  return `${n} ${unit.many}`;
}

/**
 * What an account reaches, stated as what the system RECORDS.
 *
 * WHAT THIS USED TO BE, AND WHY IT IS GONE. Each row carried its route — the
 * literal string "/account/orders" — set in the mono face in its own column,
 * under the line "Every surface named here exists on this deployment". That was
 * defended as density of true fact, and the fact was true. It was also written
 * for a reviewer. A procurement manager signing in does not read a URL as
 * evidence; they read it as an unfinished page, and "exists on this deployment"
 * is a sentence about a BUILD, addressed to whoever was auditing the build. The
 * one screen that is a buyer's first impression of the platform was spending its
 * most valuable column on internal documentation.
 *
 * What replaces it has to earn the same trust without the URL, so each row now
 * names the record the account actually holds and — where it matters — the limit
 * on it. `basis` is that limit: it is the sentence a competitor's login page
 * cannot copy, because saying "the seller records this status, we do not
 * estimate it" costs something to say.
 *
 * Nothing here promises a delivery window, a response time, a discount or a
 * reply, because the platform measures and stores none of those. The support
 * line is deliberately narrow: a SupportTicket row carries a subject, a
 * category, a description and a status and NOTHING ELSE — there is no reply or
 * message column in schema.prisma. The company row is narrow for the same
 * reason: payment terms are whatever an approved company account records, and
 * there is no self-service credit application anywhere in this product.
 */
export interface AccountSurface {
  readonly label: string;
  readonly body: string;
  /** The limit on the row above it. A fact, never a reassurance. */
  readonly basis: string;
}

interface IdentityDictionary {
  readonly brand: {
    readonly eyebrow: string;
    readonly ledger: string;
    readonly provenance: string;
  };
  readonly surfaces: readonly AccountSurface[];
  /**
   * The show-password toggle on every password field the storefront renders —
   * sign-in, /register and /b2b/register. ONE constant name, never a
   * "Show"/"Hide" pair: the state is carried by aria-pressed, and a name that
   * also flips announces the state twice. See components/auth/password-field.
   */
  readonly passwordReveal: {
    readonly label: string;
  };
  readonly login: {
    readonly eyebrow: string;
    readonly title: string;
    readonly subtitle: string;
    readonly subtitleRegistered: string;
    /** Shown when the validated return path is a quote request. */
    readonly subtitleQuote: string;
    readonly formLabel: string;
    readonly email: string;
    readonly emailPlaceholder: string;
    readonly password: string;
    readonly forgot: string;
    readonly submit: string;
    readonly noAccount: string;
    readonly register: string;
    readonly genericError: string;
    readonly errorInvalid: string;
    readonly errorThrottled: string;
    /** The visible account-mode chooser. Credentials stay shared; intent and destination do not. */
    readonly accountTypeLabel: string;
    readonly individualTitle: string;
    readonly individualBody: string;
    readonly individualAction: string;
    readonly companyTitle: string;
    readonly companyBody: string;
    readonly companyAction: string;
    readonly companyNoAccount: string;
    readonly companyRegister: string;
    readonly selected: string;
    readonly individualFormTitle: string;
    readonly companyFormTitle: string;
    readonly individualSubmit: string;
    readonly companySubmit: string;
    /** Shown once the validated callbackUrl is a buyer-workspace path. */
    readonly destinationB2B: string;
  };
  readonly invite: {
    readonly eyebrow: string;
    readonly title: string;
    readonly subtitle: (company: string) => string;
    readonly subtitleUnusable: string;
    readonly note: (until: string) => string;
    readonly joining: string;
    readonly companyLabel: string;
    readonly roleLabel: string;
    readonly roleSetByAdmin: string;
    readonly subtitleSeller: (supplier: string) => string;
    readonly supplierLabel: string;
    readonly roleSetByOwner: string;
    readonly rulesTitle: string;
    readonly ruleLength: string;
    readonly ruleUpper: string;
    readonly ruleDigit: string;
    readonly formLabel: string;
    readonly password: string;
    readonly passwordHint: string;
    readonly confirm: string;
    readonly confirmHint: string;
    readonly mismatch: string;
    readonly weak: string;
    readonly submit: string;
    readonly done: (company: string) => string;
    readonly signIn: string;
    readonly missingToken: string;
    readonly deadToken: string;
    readonly usedToken: string;
    readonly noSecret: string;
    readonly askAgain: string;
    readonly backTo: string;
    readonly genericError: string;
    readonly roleLabels: Readonly<Record<string, string>>;
    readonly roleDescriptions: Readonly<Record<string, string>>;
    readonly roleUnknown: string;
  };
  /*
   * The personal-account form, and the chooser in front of it. The company
   * fields that used to live here (CR, VAT, industry, size, country, city)
   * went with the second company form: "Business account" now hands off to
   * /b2b/register, whose copy is the buyer suite's own.
   */
  readonly register: {
    readonly eyebrow: string;
    readonly title: string;
    readonly titleConsumer: string;
    readonly subtitle: (platform: string) => string;
    readonly chooserLabel: string;
    readonly consumerTitle: string;
    readonly consumerBody: string;
    readonly businessTitle: string;
    readonly businessBody: string;
    readonly changeType: string;
    readonly firstName: string;
    readonly lastName: string;
    readonly email: string;
    readonly emailPlaceholder: string;
    readonly password: string;
    readonly passwordHint: string;
    readonly phone: string;
    readonly phoneHint: string;
    readonly submit: string;
    readonly hasAccount: string;
    readonly signIn: string;
    readonly failed: string;
  };
  readonly forgot: {
    readonly eyebrow: string;
    readonly title: string;
    readonly subtitle: string;
    readonly note: (ttl: string) => string;
    readonly formLabel: string;
    readonly email: string;
    readonly submit: string;
    readonly sent: (ttl: string) => string;
    readonly remembered: string;
    readonly signIn: string;
    readonly genericError: string;
  };
  readonly reset: {
    readonly eyebrow: string;
    readonly title: string;
    readonly subtitle: string;
    readonly note: (ttl: string) => string;
    readonly formLabel: string;
    readonly password: string;
    readonly passwordHint: string;
    readonly confirm: string;
    readonly confirmHint: string;
    readonly mismatch: string;
    readonly weak: string;
    readonly submit: string;
    readonly done: string;
    readonly signIn: string;
    readonly signInSeller: string;
    readonly missingToken: string;
    readonly deadToken: string;
    readonly usedToken: string;
    readonly noSecret: string;
    readonly requestNew: string;
    readonly backTo: string;
    readonly genericError: string;
  };
  readonly confirmEmail: {
    readonly eyebrow: string;
    readonly title: string;
    readonly subtitle: string;
    readonly note: (ttl: string) => string;
    readonly submit: string;
    readonly done: (company: string) => string;
    readonly doneNoAdmins: (company: string) => string;
    readonly whatNext: string;
    readonly signIn: string;
    readonly missingToken: string;
    readonly deadToken: string;
    readonly noSecret: string;
    readonly applyAgain: string;
    readonly backTo: string;
    readonly genericError: string;
  };
}

const EN: IdentityDictionary = {
  brand: {
    eyebrow: "Account",
    ledger: "What the account reaches",
    provenance:
      "Every line above is a record this account holds — never an estimate, a delivery window or a response time",
  },
  surfaces: [
    {
      label: "Orders",
      body: "Every order placed on this account, with the status currently recorded against it.",
      basis: "The status is the one the seller has recorded. It is never an estimate.",
    },
    {
      label: "Returns",
      body: "Request a return on a delivered order, then follow the seller's review of it.",
      basis: "A return is reviewed before a refund is raised. No outcome is promised up front.",
    },
    {
      label: "Support",
      body: "Open a ticket and follow the status recorded against it.",
      basis: "A ticket carries a subject, a category and a status. No reply time is promised.",
    },
    {
      label: "Company purchasing",
      body: "Purchase orders, approval thresholds and per-buyer spend limits, on a company account.",
      basis: "Opens once the company's commercial registration has been verified.",
    },
  ],
  passwordReveal: {
    label: "Show password",
  },
  login: {
    eyebrow: "Secure sign in",
    title: "Choose your account",
    subtitle: "Choose whether you are signing in for yourself or for company work.",
    // What this may NOT say is "your account has been created". Both
    // registration endpoints answer identically whether or not the address was
    // already registered — that neutrality is what stops the endpoint being a
    // free membership oracle — so the browser genuinely does not know which
    // branch ran. This is the sentence that is true in both.
    subtitleRegistered:
      "Registration received. Sign in with that email address — if it was already registered, use your existing password.",
    // A buyer who pressed "Request availability" or "Request a quote" arrives
    // here with callbackUrl=/b2b/rfq/new…, and used to be told this page was
    // about "orders, returns and support tickets" — nothing about the request
    // they had just asked to make.
    subtitleQuote: "Sign in to continue your quote request.",
    formLabel: "Sign in",
    email: "Email address",
    emailPlaceholder: "you@example.com",
    password: "Password",
    forgot: "Forgot password?",
    submit: "Sign in",
    noAccount: "No account yet?",
    register: "Register",
    genericError: "Something went wrong. Please try again.",
    // These two mirror @avenick/auth's own outcomes and are never used in the
    // English build — the package's own strings are. They exist so the Arabic
    // build has the same two outcomes in its own language; see localiseSignInError.
    errorInvalid: "Invalid email or password.",
    errorThrottled: "Too many sign-in attempts. Please wait a few minutes and try again.",
    accountTypeLabel: "Where do you want to continue?",
    individualTitle: "Individual account",
    individualBody: "Personal orders, returns and support.",
    individualAction: "Use individual account",
    companyTitle: "Company account",
    companyBody: "Buyer workspace, RFQs, approvals and company orders.",
    companyAction: "Use company account",
    companyNoAccount: "No company account yet?",
    companyRegister: "Register a company",
    selected: "Selected",
    individualFormTitle: "Sign in to your individual account",
    companyFormTitle: "Sign in to your company account",
    individualSubmit: "Sign in to individual account",
    companySubmit: "Sign in to company account",
    destinationB2B:
      "We will open the buyer workspace when your company membership is active; otherwise you will see its registration or review status.",
  },
  invite: {
    eyebrow: "Team invitation",
    title: "Set your password",
    subtitle: (company) =>
      `You have been invited to buy on behalf of ${company}. Choose a password to finish joining.`,
    subtitleUnusable: "This page needs a working invitation link.",
    note: (until) => `This invitation link works until ${until}.`,
    joining: "You are joining",
    companyLabel: "Company",
    roleLabel: "Role",
    roleSetByAdmin:
      "Your role and any spend limit were set by the administrator who invited you, and are not changed here.",
    subtitleSeller: (supplier) =>
      `You have been invited to work on behalf of the supplier ${supplier}. Choose a password to finish joining.`,
    supplierLabel: "Supplier",
    roleSetByOwner: "Your permissions were set by the supplier account owner who invited you, and are not changed here.",
    // The rule is stated BEFORE the boxes, not after a rejection. It is also the
    // rule the server enforces, verbatim — see the note in accept-form.tsx.
    rulesTitle: "Your password must:",
    ruleLength: "be between 8 and 128 characters",
    ruleUpper: "contain at least one uppercase letter",
    ruleDigit: "contain at least one number",
    formLabel: "Set your password",
    password: "Password",
    passwordHint: "8–128 characters, with an uppercase letter and a number.",
    confirm: "Confirm password",
    confirmHint: "Type the same password again.",
    mismatch: "The two passwords do not match.",
    weak: "Choose a stronger password: 8–128 characters, with an uppercase letter and a number.",
    submit: "Set password and join",
    // Deliberately does NOT promise the buyer workspace. A company can slip to
    // PENDING_VERIFICATION between the invitation and the acceptance, and the
    // redeem route admits that case on purpose rather than adding a fifth
    // refusal — so this sentence has to be true either way. The button still
    // carries a callbackUrl to /b2b, which either opens or explains itself.
    done: (company) =>
      `Your password is set and you have joined ${company}. Sign in with your email address and the password you just chose.`,
    signIn: "Sign in",
    missingToken:
      "This page needs the link from your invitation email — the invitation code is missing from the address.",
    // ONE sentence for every dead end, deliberately. Expired, already used,
    // withdrawn by the administrator and "no such invitation" must read the
    // same, or this page becomes the membership oracle every other door in the
    // identity track refuses to be.
    deadToken:
      "This invitation link cannot be used. It may have expired, it may already have been used, or the invitation may have been withdrawn.",
    usedToken:
      "This invitation link cannot be used. It may have expired, it may already have been used, or the invitation may have been withdrawn.",
    noSecret: "Invitations cannot be accepted from this environment.",
    // There is no self-service way out: /auth/forgot-password refuses an account
    // that has never been activated, on purpose. The only real next step is the
    // administrator, so that is what this says.
    askAgain: "Ask the colleague who invited you to send a new invitation.",
    backTo: "Back to",
    genericError: "Something went wrong. Please try again.",
    roleLabels: {
      COMPANY_ADMIN: "Company administrator",
      COMPANY_APPROVER: "Approver",
      COMPANY_BUYER: "Buyer",
      SELLER_STAFF: "Supplier staff",
    },
    roleDescriptions: {
      COMPANY_ADMIN: "Full access — manages the team, billing, approvals and ordering.",
      COMPANY_APPROVER: "Reviews and approves purchase orders above a buyer's spend limit.",
      COMPANY_BUYER: "Raises requests and orders within an assigned spend limit.",
      SELLER_STAFF: "Works in the seller portal with the permissions the owner granted.",
    },
    roleUnknown: "Company member",
  },
  register: {
    // The h1 matches the tab title, "Create an account" (auth.registerTitle).
    // It used to read "Register" under an eyebrow that said "Create an
    // account" — the tab, the eyebrow and the heading naming the page two ways.
    eyebrow: "New account",
    title: "Create an account",
    titleConsumer: "Personal account",
    subtitle: (platform) => `Choose how you will buy on ${platform}.`,
    chooserLabel: "Account type",
    consumerTitle: "Personal account",
    // Not "Buy for yourself": whether a product can be ordered on a personal
    // account is a channel its supplier sets per product, and on production no
    // live product had it on. The product page's specifications state it, so
    // this points there instead of promising a purchase the catalogue may not
    // allow. (The wishlist needs no account at all — it is browser storage —
    // so it is not offered as the reason to register either.)
    consumerBody:
      "For individuals. A product can be ordered on a personal account only where its supplier sells to individuals; the product page says which.",
    businessTitle: "Business account",
    businessBody: "Buy on behalf of a company. Needs a commercial registration number.",
    changeType: "Change account type",
    firstName: "First name",
    lastName: "Last name",
    email: "Email address",
    emailPlaceholder: "you@example.com",
    password: "Password",
    passwordHint: "At least 8 characters, with an uppercase letter and a number.",
    phone: "Phone",
    phoneHint: "Optional. International format, including the country code.",
    submit: "Create account",
    hasAccount: "Already have an account?",
    signIn: "Sign in",
    failed: "Registration failed.",
  },
  forgot: {
    eyebrow: "Password reset",
    title: "Forgot your password?",
    subtitle: "Enter your email address and we will send a link to choose a new one.",
    note: (ttl) => `A reset link is valid for ${ttl} from the moment it is requested.`,
    formLabel: "Request a password reset",
    email: "Email address",
    submit: "Send reset link",
    sent: (ttl) =>
      `If an account exists for that address, a reset link has been sent. It expires in ${ttl}.`,
    remembered: "Remembered it?",
    signIn: "Sign in",
    genericError: "Something went wrong. Please try again.",
  },
  reset: {
    eyebrow: "Password reset",
    title: "Choose a new password",
    subtitle: "Pick something you have not used on this account before.",
    note: (ttl) => `Reset links expire ${ttl} after they are requested.`,
    formLabel: "Choose a new password",
    password: "New password",
    passwordHint: "At least 8 characters, with an uppercase letter and a number.",
    confirm: "Confirm password",
    confirmHint: "Type the same password again.",
    mismatch: "The two passwords do not match.",
    weak: "Choose a stronger password.",
    submit: "Update password",
    done: "Your password has been updated. Sign in with the new one.",
    signIn: "Sign in",
    signInSeller: "Sign in to the seller portal",
    missingToken:
      "This page needs the link from your reset email — the reset code is missing from the address.",
    deadToken: "This reset link is invalid or has expired.",
    usedToken: "This reset link is invalid, has expired, or has already been used.",
    noSecret: "Password reset is not available from this environment.",
    requestNew: "Request a new reset link",
    backTo: "Back to",
    genericError: "Something went wrong. Please try again.",
  },
  confirmEmail: {
    eyebrow: "Company access",
    title: "Confirm your email address",
    subtitle: "One click confirms we can reach you here. It does not yet give you access.",
    note: (ttl) => `A confirmation link is valid for ${ttl} from the moment it is sent.`,
    submit: "Confirm my email address",
    done: (company) =>
      `Your address is confirmed. Your request is now with the administrators at ${company}, who decide whether to admit you. You will be able to sign in once one of them approves it.`,
    doneNoAdmins: (company) =>
      `Your address is confirmed. ${company} currently has no active administrator to review the request, so it will wait until one is available. Contact your colleague at the company directly.`,
    whatNext:
      "Nothing on this platform is visible to you until an administrator at the company approves the request.",
    signIn: "Sign in",
    missingToken:
      "This page needs the link from your confirmation email \u2014 the confirmation code is missing from the address.",
    deadToken: "This confirmation link is invalid or has expired.",
    noSecret: "Email confirmation is not available from this environment.",
    applyAgain: "Apply to join the company again",
    backTo: "Back to",
    genericError: "Something went wrong. Please try again.",
  },
};

const AR: IdentityDictionary = {
  brand: {
    eyebrow: "الحساب",
    ledger: "ما يصل إليه الحساب",
    provenance: "كل سطر أعلاه سجلٌّ يحتفظ به هذا الحساب — لا تقدير ولا موعد تسليم ولا زمن ردّ",
  },
  surfaces: [
    {
      label: "الطلبات",
      body: "كل طلب قُدّم على هذا الحساب، مع الحالة المسجّلة عليه حالياً.",
      basis: "الحالة هي ما سجّله البائع، وليست تقديراً.",
    },
    {
      label: "المرتجعات",
      body: "اطلب إرجاع طلب تم تسليمه، ثم تابع مراجعة البائع له.",
      basis: "يُراجَع الإرجاع قبل إصدار أي مبلغ مُستردّ. لا نتيجة موعودة مسبقاً.",
    },
    {
      label: "الدعم",
      body: "افتح تذكرة وتابع الحالة المسجّلة عليها.",
      basis: "تحمل التذكرة موضوعاً وتصنيفاً وحالة. لا وعد بزمن ردّ.",
    },
    {
      label: "مشتريات الشركة",
      body: "أوامر الشراء وحدود الاعتماد وحدود الإنفاق لكل مشترٍ، على حساب شركة.",
      basis: "يُفتح بعد التحقق من السجل التجاري للشركة.",
    },
  ],
  passwordReveal: {
    label: "إظهار كلمة المرور",
  },
  login: {
    eyebrow: "تسجيل دخول آمن",
    title: "اختر نوع حسابك",
    subtitle: "اختر ما إذا كنت تسجّل الدخول لنفسك أو للعمل نيابة عن شركة.",
    subtitleRegistered:
      "تم استلام طلب التسجيل. سجّل الدخول بهذا البريد الإلكتروني — وإن كان مسجّلاً من قبل، فاستخدم كلمة المرور الحالية.",
    subtitleQuote: "سجّل الدخول لمتابعة طلب عرض السعر.",
    formLabel: "تسجيل الدخول",
    email: "البريد الإلكتروني",
    emailPlaceholder: "you@example.com",
    password: "كلمة المرور",
    forgot: "نسيت كلمة المرور؟",
    submit: "تسجيل الدخول",
    noAccount: "ليس لديك حساب؟",
    register: "إنشاء حساب",
    genericError: "حدث خطأ غير متوقع. حاول مرة أخرى.",
    errorInvalid: "بيانات الدخول غير صحيحة.",
    errorThrottled: "محاولات تسجيل دخول كثيرة. انتظر بضع دقائق ثم حاول مرة أخرى.",
    accountTypeLabel: "إلى أين تريد المتابعة؟",
    individualTitle: "حساب فردي",
    individualBody: "طلباتك الشخصية والمرتجعات والدعم.",
    individualAction: "استخدام الحساب الفردي",
    companyTitle: "حساب شركة",
    companyBody: "مساحة المشتري وطلبات عروض الأسعار والاعتمادات وطلبات الشركة.",
    companyAction: "استخدام حساب الشركة",
    companyNoAccount: "ليس لديك حساب شركة؟",
    companyRegister: "تسجيل شركة",
    selected: "محدد",
    individualFormTitle: "تسجيل الدخول إلى حسابك الفردي",
    companyFormTitle: "تسجيل الدخول إلى حساب الشركة",
    individualSubmit: "الدخول إلى الحساب الفردي",
    companySubmit: "الدخول إلى حساب الشركة",
    destinationB2B:
      "سنفتح مساحة عمل المشتري عندما تكون عضويتك في الشركة نشطة؛ وإلا فسترى حالة التسجيل أو المراجعة.",
  },
  invite: {
    eyebrow: "دعوة إلى فريق",
    title: "عيّن كلمة المرور",
    subtitle: (company) => `تمت دعوتك للشراء نيابة عن ${company}. اختر كلمة مرور لإتمام الانضمام.`,
    subtitleUnusable: "تحتاج هذه الصفحة إلى رابط دعوة صالح.",
    note: (until) => `يظل رابط الدعوة صالحاً حتى ${until}.`,
    joining: "أنت تنضم إلى",
    companyLabel: "الشركة",
    roleLabel: "الدور",
    roleSetByAdmin: "حدّد المديرُ الذي دعاك دورَك وحدَّ الإنفاق الخاص بك، ولا يُغيَّران من هنا.",
    subtitleSeller: (supplier) => `تمت دعوتك للعمل نيابة عن المورّد ${supplier}. اختر كلمة مرور لإتمام الانضمام.`,
    supplierLabel: "المورّد",
    roleSetByOwner: "حدّد مالكُ حساب المورّد الذي دعاك صلاحياتِك، ولا تُغيَّر من هنا.",
    rulesTitle: "يجب أن تكون كلمة المرور:",
    ruleLength: "من 8 إلى 128 حرفاً",
    ruleUpper: "تحتوي حرفاً لاتينياً كبيراً واحداً على الأقل",
    ruleDigit: "تحتوي رقماً واحداً على الأقل",
    formLabel: "تعيين كلمة المرور",
    password: "كلمة المرور",
    passwordHint: "من 8 إلى 128 حرفاً، مع حرف لاتيني كبير ورقم.",
    confirm: "تأكيد كلمة المرور",
    confirmHint: "أعد كتابة كلمة المرور نفسها.",
    mismatch: "كلمتا المرور غير متطابقتين.",
    weak: "اختر كلمة مرور أقوى: من 8 إلى 128 حرفاً، مع حرف لاتيني كبير ورقم.",
    submit: "تعيين كلمة المرور والانضمام",
    done: (company) =>
      `تم تعيين كلمة المرور وانضممت إلى ${company}. سجّل الدخول ببريدك الإلكتروني وكلمة المرور التي اخترتها للتو.`,
    signIn: "تسجيل الدخول",
    missingToken:
      "تحتاج هذه الصفحة إلى الرابط الوارد في رسالة الدعوة — رمز الدعوة غير موجود في العنوان.",
    deadToken:
      "لا يمكن استخدام رابط الدعوة هذا. ربما انتهت صلاحيته أو سبق استخدامه أو سُحبت الدعوة.",
    usedToken:
      "لا يمكن استخدام رابط الدعوة هذا. ربما انتهت صلاحيته أو سبق استخدامه أو سُحبت الدعوة.",
    noSecret: "قبول الدعوات غير متاح من هذه البيئة.",
    askAgain: "اطلب من زميلك الذي دعاك إرسال دعوة جديدة.",
    backTo: "العودة إلى",
    genericError: "حدث خطأ غير متوقع. حاول مرة أخرى.",
    roleLabels: {
      COMPANY_ADMIN: "مدير الشركة",
      COMPANY_APPROVER: "معتمِد",
      COMPANY_BUYER: "مشترٍ",
      SELLER_STAFF: "موظف لدى المورّد",
    },
    roleDescriptions: {
      COMPANY_ADMIN: "صلاحية كاملة — يدير الفريق والفوترة والاعتمادات والطلبات.",
      COMPANY_APPROVER: "يراجع ويعتمد أوامر الشراء التي تتجاوز حد إنفاق المشتري.",
      COMPANY_BUYER: "يصدر الطلبات وأوامر الشراء ضمن حد إنفاق مُسنَد إليه.",
      SELLER_STAFF: "يعمل في بوابة البائع بالصلاحيات التي منحها المالك.",
    },
    roleUnknown: "عضو في الشركة",
  },
  register: {
    eyebrow: "حساب جديد",
    title: "إنشاء حساب",
    titleConsumer: "حساب شخصي",
    subtitle: (platform) => `اختر طريقة الشراء على ${platform}.`,
    chooserLabel: "نوع الحساب",
    consumerTitle: "حساب شخصي",
    consumerBody:
      "للأفراد. لا يُطلب المنتج بحساب شخصي إلا إذا كان مورّده يبيع للأفراد، وتوضح صفحة المنتج ذلك.",
    businessTitle: "حساب تجاري",
    businessBody: "الشراء نيابة عن شركة. يتطلب رقم سجل تجاري.",
    changeType: "تغيير نوع الحساب",
    firstName: "الاسم الأول",
    lastName: "اسم العائلة",
    email: "البريد الإلكتروني",
    emailPlaceholder: "you@example.com",
    password: "كلمة المرور",
    passwordHint: "8 أحرف على الأقل، مع حرف لاتيني كبير ورقم.",
    phone: "رقم الهاتف",
    phoneHint: "اختياري. بالصيغة الدولية، مع رمز الدولة.",
    submit: "إنشاء الحساب",
    hasAccount: "لديك حساب بالفعل؟",
    signIn: "تسجيل الدخول",
    failed: "تعذّر إتمام التسجيل.",
  },
  forgot: {
    eyebrow: "إعادة تعيين كلمة المرور",
    title: "نسيت كلمة المرور؟",
    subtitle: "أدخل بريدك الإلكتروني وسنرسل إليه رابطاً لاختيار كلمة مرور جديدة.",
    note: (ttl) => `يبقى رابط إعادة التعيين صالحاً لمدة ${ttl} من لحظة طلبه.`,
    formLabel: "طلب إعادة تعيين كلمة المرور",
    email: "البريد الإلكتروني",
    submit: "إرسال رابط إعادة التعيين",
    sent: (ttl) =>
      `إذا كان هناك حساب مرتبط بهذا العنوان، فقد أُرسل إليه رابط إعادة التعيين. تنتهي صلاحيته خلال ${ttl}.`,
    remembered: "تذكّرتها؟",
    signIn: "تسجيل الدخول",
    genericError: "حدث خطأ غير متوقع. حاول مرة أخرى.",
  },
  reset: {
    eyebrow: "إعادة تعيين كلمة المرور",
    title: "اختر كلمة مرور جديدة",
    subtitle: "اختر كلمة لم تستخدمها من قبل على هذا الحساب.",
    note: (ttl) => `تنتهي صلاحية روابط إعادة التعيين بعد ${ttl} من طلبها.`,
    formLabel: "اختيار كلمة مرور جديدة",
    password: "كلمة المرور الجديدة",
    passwordHint: "8 أحرف على الأقل، مع حرف لاتيني كبير ورقم.",
    confirm: "تأكيد كلمة المرور",
    confirmHint: "أعد كتابة كلمة المرور نفسها.",
    mismatch: "كلمتا المرور غير متطابقتين.",
    weak: "كلمة المرور لا تستوفي الشرط: 8 أحرف على الأقل، مع حرف لاتيني كبير ورقم.",
    submit: "تحديث كلمة المرور",
    done: "تم تحديث كلمة المرور. سجّل الدخول بالكلمة الجديدة.",
    signIn: "تسجيل الدخول",
    signInSeller: "تسجيل الدخول إلى بوابة الموردين",
    missingToken:
      "تحتاج هذه الصفحة إلى الرابط الوارد في رسالة إعادة التعيين — رمز إعادة التعيين غير موجود في العنوان.",
    deadToken: "رابط إعادة التعيين غير صالح أو انتهت صلاحيته.",
    usedToken: "رابط إعادة التعيين غير صالح أو انتهت صلاحيته أو سبق استخدامه.",
    noSecret: "إعادة تعيين كلمة المرور غير متاحة من هذه البيئة.",
    requestNew: "اطلب رابط إعادة تعيين جديداً",
    backTo: "العودة إلى",
    genericError: "حدث خطأ غير متوقع. حاول مرة أخرى.",
  },
  confirmEmail: {
    eyebrow: "الوصول إلى حساب الشركة",
    title: "أكّد بريدك الإلكتروني",
    subtitle: "نقرة واحدة تُثبت أننا نصل إليك على هذا العنوان، وهي لا تمنحك صلاحية الدخول بعد.",
    note: (ttl) => `يبقى رابط التأكيد صالحاً لمدة ${ttl} من لحظة إرساله.`,
    submit: "تأكيد بريدي الإلكتروني",
    done: (company) =>
      `تم تأكيد عنوانك. طلبك الآن لدى مديري ${company}، وهم من يقرّرون قبولك. ستتمكّن من تسجيل الدخول بمجرد موافقة أحدهم.`,
    doneNoAdmins: (company) =>
      `تم تأكيد عنوانك. لا يوجد لدى ${company} حالياً مدير نشط لمراجعة الطلب، فسيبقى الطلب معلَّقاً حتى يتوفّر مدير. تواصل مع زميلك في الشركة مباشرة.`,
    whatNext: "لا يظهر لك شيء على المنصّة حتى يوافق أحد مديري الشركة على الطلب.",
    signIn: "تسجيل الدخول",
    missingToken:
      "تحتاج هذه الصفحة إلى الرابط الوارد في رسالة التأكيد — رمز التأكيد غير موجود في العنوان.",
    deadToken: "رابط التأكيد غير صالح أو انتهت صلاحيته.",
    noSecret: "تأكيد البريد الإلكتروني غير متاح من هذه البيئة.",
    applyAgain: "قدّم طلب الانضمام إلى الشركة من جديد",
    backTo: "العودة إلى",
    genericError: "حدث خطأ غير متوقع. حاول مرة أخرى.",
  },
};

export function identityCopy(locale: IdentityLocale): IdentityDictionary {
  return locale === "ar" ? AR : EN;
}

/**
 * The sentence under "Welcome back", chosen from where the visitor is going.
 *
 * `returnTo` MUST already be the output of safeReturnTo — this chooses words
 * from it and never navigates to it. Order matters: "registration received" is
 * the more urgent fact (it changes which password to use), so it wins over the
 * quote line when a new registrant is also on their way to a quote.
 *
 * Only /b2b/rfq/new counts as a quote request: it is where every storefront
 * "Request a quote" and "Request availability" control points. A return to the
 * RFQ list or to one RFQ is a signed-in visitor resuming work, which the
 * generic line already describes well enough.
 */
export function loginSubtitle(
  t: IdentityDictionary["login"],
  { justRegistered, returnTo }: { justRegistered: boolean; returnTo: string },
): string {
  if (justRegistered) return t.subtitleRegistered;
  if (
    returnTo === "/b2b/rfq/new" ||
    returnTo.startsWith("/b2b/rfq/new?") ||
    returnTo === "/quotes/new" ||
    returnTo.startsWith("/quotes/new?")
  )
    return t.subtitleQuote;
  return t.subtitle;
}
