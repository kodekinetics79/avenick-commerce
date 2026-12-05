import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "next-intl/server";
import { AdminLayout } from "@/components/layout/admin-layout";
import { requireAdminSession } from "@/lib/auth";
import { Button, PageHeader } from "@avenick/ui";
import { SellerInvitationForm } from "./seller-invitation-form";

export const metadata = { title: "Invite seller" };

export default async function NewSellerPage() {
  await requireAdminSession();
  const locale = await getLocale();
  const ar = locale === "ar";
  return (
    <AdminLayout>
      <div className="space-y-5">
        <PageHeader
          eyebrow={ar ? "إعداد البائع" : "Seller onboarding"}
          title={ar ? "إنشاء بائع قيد المراجعة" : "Create a pending seller"}
          description={ar
            ? "أنشئ هوية النشاط المطلوبة وأرسل إلى المالك رابطاً أحادي الاستخدام لإعداد كلمة المرور. يحمّل المالك مستندات المراجعة في بوابة البائع."
            : "Create the required business identity and email its owner a single-use password setup link. The owner uploads the review documents in the seller portal."}
          actions={
            <Button asChild variant="secondary" size="sm">
              <Link href="/sellers">
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" /> {ar ? "العودة إلى البائعين" : "Back to sellers"}
              </Link>
            </Button>
          }
        />
        <SellerInvitationForm locale={ar ? "ar" : "en"} />
      </div>
    </AdminLayout>
  );
}
