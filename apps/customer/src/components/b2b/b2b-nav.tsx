"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  LayoutDashboard, FileQuestion, FileCheck2, ClipboardList, CheckSquare,
  ListChecks, Receipt, BarChart3, Users, Building2, ShieldCheck, MapPin, Menu,
} from "lucide-react";
import { cn } from "@avenick/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@avenick/ui";
import { activeB2BNavKey, visibleB2BNavItems, type B2BNavKey } from "@/lib/b2b-navigation";
import { useB2BRole } from "./b2b-workspace-context";

const ICONS: Record<B2BNavKey, React.ComponentType<{ className?: string }>> = {
  overview: LayoutDashboard,
  purchaseOrders: FileCheck2,
  newRfq: FileQuestion,
  quotes: ClipboardList,
  approvals: CheckSquare,
  approvalPolicies: ShieldCheck,
  lists: ListChecks,
  billing: Receipt,
  analytics: BarChart3,
  team: Users,
  addresses: MapPin,
  company: Building2,
};

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const t = useTranslations("b2b.nav");
  const activeKey = activeB2BNavKey(pathname);
  const role = useB2BRole();

  return visibleB2BNavItems(role).map(({ key, href }) => {
    const Icon = ICONS[key];
    const active = activeKey === key;
    return (
      <Link
        key={key}
        href={href}
        aria-current={active ? "page" : undefined}
        onClick={onNavigate}
        className={cn(
          "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-[background-color,color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active ? "bg-primary text-primary-foreground shadow-glow-sm" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
        )}
      >
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span>{t(key)}</span>
      </Link>
    );
  });
}

export function B2BDesktopNav() {
  const t = useTranslations("b2b");
  return (
    <aside className="hidden h-max lg:sticky lg:top-24 lg:block">
      <nav aria-label={t("workspaceNavigation")} className="commerce-surface flex w-60 flex-col gap-1 rounded-2xl p-2">
        <NavLinks />
      </nav>
    </aside>
  );
}

export function B2BMobileNav() {
  const [open, setOpen] = React.useState(false);
  const t = useTranslations("b2b");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background/90 px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden">
          <Menu aria-hidden="true" className="h-4 w-4" />
          {t("workspaceMenu")}
        </button>
      </DialogTrigger>
      <DialogContent closeLabel={t("closeMenu")} className="!bottom-0 !left-0 !right-0 !top-auto !max-h-[88dvh] !max-w-none !translate-x-0 !translate-y-0 !rounded-b-none !rounded-t-3xl p-0">
        <div className="border-b border-border px-5 py-4 pe-14">
          <DialogTitle>{t("workspaceMenu")}</DialogTitle>
          <DialogDescription className="mt-1">{t("workspaceNavigation")}</DialogDescription>
        </div>
        <nav aria-label={t("workspaceNavigation")} className="grid overflow-y-auto px-3 py-3 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:grid-cols-2">
          <NavLinks onNavigate={() => setOpen(false)} />
        </nav>
      </DialogContent>
    </Dialog>
  );
}
