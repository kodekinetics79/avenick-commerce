import Link from "next/link";
import { requireSellerPermission } from "@/lib/auth";
import { SellerLayout } from "@/components/layout/seller-layout";
import { platformName } from "@avenick/utils/portal-config";
import { getTranslations } from "next-intl/server";
import { Button, EmptyState, PageHeader } from "@avenick/ui";
import { MessageSquare } from "lucide-react";

export async function generateMetadata() {
  const t = await getTranslations("sellerRelations.supportContact");
  return { title: t("metaTitle") };
}

export default async function ContactAdminPage() {
  const { seller, membership } = await requireSellerPermission("support.view");
  const t = await getTranslations("sellerRelations.supportContact");

  return (
    <SellerLayout
      sellerName={seller.businessNameEn}
      tier={seller.tier}
      permissions={membership.permissions}
    >
      <div className="max-w-3xl space-y-block">
        <PageHeader
          className="mb-0"
          eyebrow={t("eyebrow")}
          title={t("title")}
          description={t("description", { platform: platformName() })}
        />

        <EmptyState
          variant="certificate"
          glyph={<MessageSquare />}
          eyebrow={t("supportEyebrow")}
          headline={t("headline")}
          body={t("body")}
          action={
            <Button variant="primary" size="sm" asChild>
              <Link href="/support/tickets">{t("action")}</Link>
            </Button>
          }
        />
      </div>
    </SellerLayout>
  );
}
