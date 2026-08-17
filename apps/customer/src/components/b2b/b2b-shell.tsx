"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Building2, Plus } from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { B2BDesktopNav, B2BMobileNav } from "./b2b-nav";

export function B2BShell({
  children,
  title,
  description,
  actions,
}: {
  children: ReactNode;
  title?: string;
  description?: string;
  actions?: ReactNode;
}) {
  const t = useTranslations("b2b");

  return (
    <MainLayout>
      <div className="relative min-h-screen overflow-hidden bg-background">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-grid mask-fade-b opacity-40" />
        <div className="relative mx-auto max-w-7xl px-4 py-5 sm:py-7">
          <header className="commerce-glass mb-5 flex flex-wrap items-center justify-between gap-3 rounded-3xl border px-4 py-3 shadow-elevated sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary-500 to-accent-600 text-white shadow-glow-sm">
                <Building2 aria-hidden="true" className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">{t("portalEyebrow")}</p>
                <p className="truncate text-sm font-bold sm:text-base">{t("portalName")}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <B2BMobileNav />
              <Link href="/b2b/rfq/new" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-[background-color,box-shadow,transform] hover:bg-primary/90 hover:shadow-glow-sm active:scale-[0.98] motion-reduce:transform-none">
                <Plus aria-hidden="true" className="h-4 w-4" />
                <span className="hidden min-[380px]:inline">{t("newRfq")}</span>
              </Link>
            </div>
          </header>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
            <B2BDesktopNav />
            <div className="min-w-0">
              {(title || actions) && (
                <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    {title && <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>}
                    {description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>}
                  </div>
                  {actions}
                </div>
              )}
              {children}
            </div>
          </div>
        </div>
      </div>
    </MainLayout>
  );
}
