import Link from "next/link";
import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";
import { Button, Eyebrow, StatusPill } from "@avenick/ui";
import { db } from "@avenick/database";
import { MainLayout } from "@/components/layout/main-layout";
import { auth } from "@/lib/auth-instance";
import { CompanyCompletionForm } from "./company-completion-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Complete company profile" };

export default async function CompleteCompanyPage() {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) redirect("/login?callbackUrl=%2Fb2b%2Fcompany%2Fcomplete");
  const member = await db.companyMember.findUnique({
    where: { userId },
    include: { company: true, user: { select: { role: true, status: true, deletedAt: true } } },
  });
  if (
    !member ||
    !member.isActive ||
    member.role !== "COMPANY_ADMIN" ||
    !["CONSUMER", "COMPANY_ADMIN", "COMPANY_BUYER", "COMPANY_APPROVER"].includes(
      member.user.role,
    ) ||
    member.user.status !== "ACTIVE" ||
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
            <Building2 className="h-3.5 w-3.5" aria-hidden="true" /> Company onboarding
          </Eyebrow>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="u-h2 text-ink-1">Complete {member.company.nameEn}</h1>
            <StatusPill tone="warning" dot>
              Information needed
            </StatusPill>
          </div>
          <p className="u-lead mt-3 max-w-prose text-ink-2">
            Confirm the company’s legal details. Submitting sends the profile to the platform
            administrator for verification; it does not activate purchasing yet.
          </p>
        </header>
        <CompanyCompletionForm company={member.company} />
        <Button asChild variant="ghost">
          <Link href="/b2b/register">Back to account status</Link>
        </Button>
      </main>
    </MainLayout>
  );
}
