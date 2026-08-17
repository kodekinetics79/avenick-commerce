import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import {
  Building2, CreditCard, FileText, ArrowRight, Plus, RotateCcw,
  ClipboardList, CheckSquare, ShieldCheck, MapPin,
} from "lucide-react";
import { B2BShell } from "@/components/b2b/b2b-shell";
import { MainLayout } from "@/components/layout/main-layout";
import { fetchB2BJson } from "@/lib/b2b";
import { resolveServerB2BAccess } from "@/lib/b2b-server";

export const metadata = { title: "B2B Dashboard" };
export const dynamic = "force-dynamic";

type DashboardData = {
  company: { nameEn: string; nameAr: string | null; activeMemberCount: number };
  lifetimeSpend: number;
  spendScope: "COMPANY" | "PERSONAL";
  creditLimit: number | null;
  pendingApprovals: number;
  openRFQs: number;
  ownOrderCount: number;
  capabilities: { canApprove: boolean; canViewCompanyFinancials: boolean };
  recentOrders: Array<{ id: string; orderNumber: string; total: string | number; currency: string; createdAt: string }>;
  reorderItems: Array<{ id: string; nameEn: string; nameAr: string; quantity: number; sku: string; product: { slug: string; status: string } | null }>;
};

export default async function B2BDashboardPage() {
  const access = await resolveServerB2BAccess();
  if (!access.ok) {
    if (access.reason === "UNAUTHENTICATED") redirect("/login?callbackUrl=%2Fb2b");
    if (access.reason === "NO_MEMBERSHIP") redirect("/b2b/register");
    const tAccess = await getTranslations("b2b.access");
    return (
      <MainLayout>
        <div className="mx-auto grid min-h-[70vh] max-w-xl place-items-center px-4 py-16 text-center">
          <div className="commerce-surface rounded-3xl p-8">
            <ShieldCheck aria-hidden="true" className="mx-auto h-10 w-10 text-muted-foreground" />
            <h1 className="mt-4 text-2xl font-bold">{tAccess("restrictedTitle")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{tAccess("restrictedDescription")}</p>
            <Link href="/" className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground">{tAccess("returnHome")}</Link>
          </div>
        </div>
      </MainLayout>
    );
  }

  const data = await fetchB2BJson<DashboardData>("/api/b2b/dashboard");
  const cookieStore = await cookies();
  const locale = cookieStore.get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en";
  const t = await getTranslations("b2b.dashboard");
  const companyName = locale === "ar" && data.company.nameAr ? data.company.nameAr : data.company.nameEn;
  const money = (value: number, currency = "AED") => new Intl.NumberFormat(locale === "ar" ? "ar-AE" : "en-AE", { style: "currency", currency }).format(value);
  const date = (value: string) => new Intl.DateTimeFormat(locale === "ar" ? "ar-AE" : "en-AE", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

  const metrics = [
    { label: data.spendScope === "COMPANY" ? t("companyPaidSpend") : t("yourPaidSpend"), value: money(data.lifetimeSpend), icon: CreditCard, href: data.capabilities.canViewCompanyFinancials ? "/b2b/analytics" : "/account/orders" },
    data.capabilities.canViewCompanyFinancials
      ? { label: t("creditLimit"), value: data.creditLimit === null ? t("notSet") : money(data.creditLimit), icon: Building2, href: "/b2b/billing" }
      : { label: t("yourOrders"), value: String(data.ownOrderCount), icon: ClipboardList, href: "/account/orders" },
    { label: t("openRfqs"), value: String(data.openRFQs), icon: FileText, href: "/b2b/quotes" },
    data.capabilities.canApprove
      ? { label: t("pendingApprovals"), value: String(data.pendingApprovals), icon: CheckSquare, href: "/b2b/approvals" }
      : { label: t("deliverySites"), value: t("openWorkspace"), icon: MapPin, href: "/b2b/addresses" },
  ];

  return (
    <B2BShell>
      <div className="space-y-6">
        <section className="commerce-surface relative overflow-hidden rounded-3xl p-5 sm:p-7">
          <div aria-hidden="true" className="pointer-events-none absolute -end-16 -top-20 h-52 w-52 rounded-full bg-primary/10 blur-3xl" />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{t("eyebrow")}</p>
              <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{t("welcome", { company: companyName })}</h1>
              <p className="mt-2 text-sm text-muted-foreground">{t("summary", { members: data.company.activeMemberCount, orders: data.ownOrderCount })}</p>
            </div>
            <Link href="/b2b/rfq/new" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
              <Plus aria-hidden="true" className="h-4 w-4" /> {t("createRfq")}
            </Link>
          </div>
        </section>

        {data.capabilities.canApprove && data.pendingApprovals > 0 && (
          <Link href="/b2b/approvals" className="flex min-h-14 items-center gap-3 rounded-2xl border border-warning-border bg-warning-soft p-4 text-foreground transition-colors hover:border-warning">
            <CheckSquare aria-hidden="true" className="h-5 w-5 shrink-0 text-warning" />
            <span className="flex-1 text-sm font-semibold">{t("awaitingApproval", { count: data.pendingApprovals })}</span>
            <ArrowRight aria-hidden="true" className="h-4 w-4 text-muted-foreground rtl:rotate-180" />
          </Link>
        )}

        <section aria-label={t("metricsLabel")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {metrics.map(({ label, value, icon: Icon, href }) => (
            <Link key={label} href={href} className="commerce-surface group min-w-0 rounded-2xl p-4 transition-[border-color,box-shadow,transform] hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-card motion-reduce:transform-none">
              <Icon aria-hidden="true" className="mb-3 h-4 w-4 text-muted-foreground" />
              <p className="truncate text-lg font-bold tabular-nums sm:text-xl">{value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{label}</p>
            </Link>
          ))}
        </section>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <section className="commerce-surface overflow-hidden rounded-2xl" aria-labelledby="recent-orders-title">
            <div className="flex min-h-14 items-center justify-between gap-3 border-b border-border px-5">
              <h2 id="recent-orders-title" className="font-semibold">{t("recentOrders")}</h2>
              <Link href="/account/orders" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">{t("allOrders")}</Link>
            </div>
            {data.recentOrders.length === 0 ? (
              <div className="px-5 py-12 text-center"><ClipboardList aria-hidden="true" className="mx-auto h-8 w-8 text-muted-foreground/40" /><p className="mt-3 text-sm text-muted-foreground">{t("noOrders")}</p></div>
            ) : (
              <ul className="divide-y divide-border">
                {data.recentOrders.map((order) => (
                  <li key={order.id} className="flex min-h-16 items-center justify-between gap-3 px-5 py-3">
                    <Link href={`/orders/${order.id}`} className="flex min-h-11 min-w-0 flex-col justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <p className="truncate text-sm font-medium hover:text-primary">{order.orderNumber}</p>
                      <p className="text-xs text-muted-foreground">{date(order.createdAt)}</p>
                    </Link>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{money(Number(order.total), order.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="commerce-surface overflow-hidden rounded-2xl" aria-labelledby="buy-again-title">
            <div className="flex min-h-14 items-center gap-2 border-b border-border px-5"><RotateCcw aria-hidden="true" className="h-4 w-4 text-muted-foreground" /><h2 id="buy-again-title" className="font-semibold">{t("buyAgain")}</h2></div>
            {data.reorderItems.length === 0 ? (
              <div className="px-5 py-12 text-center"><RotateCcw aria-hidden="true" className="mx-auto h-8 w-8 text-muted-foreground/40" /><p className="mt-3 text-sm text-muted-foreground">{t("noReorders")}</p></div>
            ) : (
              <ul className="divide-y divide-border">
                {data.reorderItems.map((item) => (
                  <li key={item.id} className="flex min-h-16 items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0"><p className="truncate text-sm font-medium">{locale === "ar" ? item.nameAr || item.nameEn : item.nameEn}</p><p className="text-xs text-muted-foreground">{t("lastOrdered", { quantity: item.quantity, sku: item.sku })}</p></div>
                    {item.product?.status === "ACTIVE" ? <Link href={`/products/${item.product.slug}`} className="inline-flex min-h-11 shrink-0 items-center rounded-xl border border-primary/30 px-3 text-xs font-semibold text-primary hover:bg-primary/10">{t("reorder")}</Link> : <span className="text-xs text-muted-foreground">{t("unavailable")}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </B2BShell>
  );
}
