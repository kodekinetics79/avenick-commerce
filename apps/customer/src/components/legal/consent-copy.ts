/**
 * Copy for the acceptance checkbox and the privacy notice. Local, like
 * identity-copy, and in a module with no "use client" so server actions can
 * read the same sentences the forms show.
 */
const terms = {
  en: {
    before: "I accept the ",
    terms: "Terms of Service",
    and: " and the ",
    privacy: "Privacy Policy",
    newTab: "(opens in a new tab)",
    error: "You must accept the Terms and Privacy Policy",
  },
  ar: {
    before: "أوافق على ",
    terms: "شروط الخدمة",
    and: " و",
    privacy: "سياسة الخصوصية",
    newTab: "(تفتح في علامة تبويب جديدة)",
    error: "يجب الموافقة على شروط الخدمة وسياسة الخصوصية",
  },
};

const notice = {
  en: {
    text: "We use the details you submit to provide this service.",
    link: "Read our Privacy Policy",
    newTab: "(opens in a new tab)",
  },
  ar: {
    text: "نستخدم البيانات التي ترسلها لتقديم هذه الخدمة.",
    link: "اطّلع على سياسة الخصوصية",
    newTab: "(تفتح في علامة تبويب جديدة)",
  },
};

export const termsCopy = (locale?: string) => terms[locale === "ar" ? "ar" : "en"];
export const privacyNoticeCopy = (locale?: string) => notice[locale === "ar" ? "ar" : "en"];
