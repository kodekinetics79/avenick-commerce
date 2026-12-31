import Link from "next/link";
import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";
import { Button, Eyebrow } from "@avenick/ui";
import { MainLayout } from "@/components/layout/main-layout";
import { auth } from "@/lib/auth-instance";
import { b2bMetadata, getB2BT } from "@/components/b2b/i18n";
import { getCompanyDocumentAccess } from "./access";
import { CompanyDocumentsPanel } from "./documents-panel";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return b2bMetadata("meta.companyDocs");
}

export default async function CompanyDocumentsPage() {
  const access = await getCompanyDocumentAccess();
  if (!access) {
    const session = await auth();
    redirect(session?.user ? "/b2b/register" : "/login?callbackUrl=%2Fb2b%2Fcompany%2Fdocuments");
  }
  const t = await getB2BT();

  return (
    <MainLayout>
      <main className="mx-auto max-w-3xl space-y-block px-4 py-block lg:py-section">
        <header>
          <Eyebrow className="flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" aria-hidden="true" /> {t("companyComplete.eyebrow")}
          </Eyebrow>
          <h1 className="u-h2 mt-2 text-ink-1">{access.company.nameEn}</h1>
        </header>
        <CompanyDocumentsPanel companyId={access.companyId} userId={access.userId} vatNumber={access.company.vatNumber} />
        <Button asChild variant="ghost">
          <Link href="/b2b/register">{t("companyComplete.back")}</Link>
        </Button>
      </main>
    </MainLayout>
  );
}
