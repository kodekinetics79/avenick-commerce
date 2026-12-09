import Link from "next/link";
import { ShieldX } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Button, EmptyState } from "@avenick/ui";
import { SellerLayout } from "@/components/layout/seller-layout";
import { requireSellerSession } from "@/lib/auth";

export default async function ForbiddenPage() {
  const { seller, membership } = await requireSellerSession();
  const t = await getTranslations("sellerRelations.forbidden");

  return (
    <SellerLayout sellerName={seller.businessNameEn} tier={seller.tier} permissions={membership.permissions}>
      <EmptyState
        variant="certificate"
        glyph={<ShieldX />}
        eyebrow={t("eyebrow")}
        headline={t("headline")}
        body={t("body")}
        action={
          <Button variant="secondary" size="sm" asChild>
            <Link href="/">{t("action")}</Link>
          </Button>
        }
      />
    </SellerLayout>
  );
}
