import Link from "next/link";
import { requireDurableSessionGate } from "@avenick/auth/durable-session-gate";
import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";
import { Button, Eyebrow, StatusPill } from "@avenick/ui";
import { db } from "@avenick/database";
import { MainLayout } from "@/components/layout/main-layout";
import { auth } from "@/lib/auth-instance";
import { b2bMetadata, getB2BT } from "@/components/b2b/i18n";
import { CompanyCompletionForm } from "./company-completion-form";
import { CompanyDocumentsPanel } from "../documents/documents-panel";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return b2bMetadata("meta.companyComplete");
}

export default async function CompleteCompanyPage() {
  const t = await getB2BT();
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) redirect("/login?callbackUrl=%2Fb2b%2Fcompany%2Fcomplete");
  const member = await db.companyMember.findUnique({
    where: { userId },
    include: { company: true, user: { select: { role: true, status: true, deletedAt: true, sessionsValidAfter: true } } },
  });
  if (
    !member ||
    !member.isActive ||
    member.role !== "COMPANY_ADMIN" ||
    !["CONSUMER", "COMPANY_ADMIN", "COMPANY_BUYER", "COMPANY_APPROVER"].includes(
      member.user.role,
    ) ||
    !requireDurableSessionGate(session, member.user) ||
    member.user.deletedAt ||
    member.company.deletedAt
  )
    redirect("/b2b/register");
  if (member.company.status !== "INFO_REQUESTED") redirect("/b2b/register");

  return (
    <MainLayout>
      <main className="mx-auto max-w-3xl space-y-block px-4 py-block lg:py-section">
        <header>
          <Eyebrow className="flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" aria-hidden="true" /> {t("companyComplete.eyebrow")}
          </Eyebrow>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="u-h2 text-ink-1">
              {t("companyComplete.title", { company: member.company.nameEn })}
            </h1>
            <StatusPill tone="warning" dot>
              {t("companyComplete.status")}
            </StatusPill>
          </div>
          <p className="u-lead mt-3 max-w-prose text-ink-2">
            {t("companyComplete.description")}
          </p>
        </header>
        <CompanyDocumentsPanel companyId={member.companyId} userId={userId} vatNumber={member.company.vatNumber} />
        <CompanyCompletionForm company={member.company} />
        <Button asChild variant="ghost">
          <Link href="/b2b/register">{t("companyComplete.back")}</Link>
        </Button>
      </main>
    </MainLayout>
  );
}
