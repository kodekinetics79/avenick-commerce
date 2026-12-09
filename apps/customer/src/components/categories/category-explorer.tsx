"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowRight, BatteryCharging, CircuitBoard, Cog, Filter, FolderTree, Gauge, Search, Settings2, Wrench, X } from "lucide-react";
import type { CategoryNode } from "@/lib/category-tree";
import { categoryMatches, discoveryLabel } from "./category-discovery";

function iconFor(name: string) {
  if (/batter|power|energy/i.test(name)) return BatteryCharging;
  if (/instrument|sensor|pressure|measurement/i.test(name)) return Gauge;
  if (/electri|automat|cable|connect/i.test(name)) return CircuitBoard;
  if (/filtr|water|filter/i.test(name)) return Filter;
  if (/valve|flow/i.test(name)) return Settings2;
  if (/mechan|compress|hydraulic/i.test(name)) return Cog;
  if (/tool|test/i.test(name)) return Wrench;
  return FolderTree;
}

export function CategoryExplorer({ nodes, locale }: { nodes: CategoryNode[]; locale: string }) {
  const t = useTranslations("categoryDiscovery");
  const [query, setQuery] = React.useState("");
  const inputId = React.useId();
  const matches = React.useMemo(() => categoryMatches(nodes, query, locale), [nodes, query, locale]);
  return (
    <div className="category-explorer">
      <div className="category-explorer-toolbar">
        <div>
          <h2 className="u-h2">{t("browseTitle")}</h2>
          <p className="u-ui mt-2 text-ink-2">{t("browseDescription")}</p>
        </div>
        <div className="category-search-wrap">
          <label htmlFor={inputId} className="u-meta mb-2 block font-medium text-ink-2">{t("searchLabel")}</label>
          <div className="category-search-field">
            <Search aria-hidden="true" size={18} />
            <input id={inputId} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} className="u-focus min-w-0 flex-1 bg-transparent py-3 text-sm outline-none" />
            {query && <button type="button" onClick={() => setQuery("")} aria-label={t("clearSearch")} className="u-focus grid h-11 w-11 shrink-0 place-items-center rounded-nested"><X size={16} aria-hidden="true" /></button>}
          </div>
        </div>
      </div>
      <p role="status" className="sr-only">{query ? t("searchResults", { count: matches.length }) : t("browseTitle")}</p>
      {matches.length > 0 ? (
        <div className="category-card-grid">
          {matches.map(({ node, ancestors }, index) => {
            const Icon = iconFor(node.nameEn);
            const name = discoveryLabel(node, locale);
            return (
              <Link key={node.id} data-scroll-reveal={index % 4} href={`/categories/${encodeURIComponent(node.slug)}`} className="category-discovery-card u-focus group">
                <div className="category-card-art" aria-hidden="true">
                  <div className="category-card-orbit" />
                  <Icon strokeWidth={1.2} className="category-card-glyph" />
                  <ArrowRight size={20} className="category-card-arrow rtl:rotate-180" />
                </div>
                <div className="category-card-body">
                  {ancestors.length > 0 && <p className="u-meta mb-2 text-ink-3">{ancestors.map(n => discoveryLabel(n, locale)).join(" / ")}</p>}
                  <h3>{name}</h3>
                  <p className="category-card-preview">{node.children.length ? node.children.slice(0, 3).map(child => discoveryLabel(child, locale)).join(" · ") : t("leafHint")}</p>
                  <span className="category-card-action">{node.children.length ? t("browseCategory") : t("viewProducts")}<ArrowRight size={15} aria-hidden="true" className="rtl:rotate-180" /></span>
                </div>
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="category-empty rounded-surface border border-border p-8 text-center">
          <FolderTree size={32} aria-hidden="true" className="mx-auto mb-4 text-ink-3" />
          <h3 className="u-h3">{query ? t("noMatchTitle") : t("emptyTitle")}</h3>
          <p className="u-body mx-auto mt-3 max-w-prose text-ink-2">{query ? t("noMatchBody") : t("emptyBody")}</p>
          {query ? <button type="button" className="u-focus mt-5 min-h-11 rounded-nested px-4 font-medium text-primary-ink" onClick={() => setQuery("")}>{t("clearSearch")}</button> : <Link className="u-focus mt-5 inline-flex min-h-11 items-center rounded-nested px-4 font-medium text-primary-ink" href="/b2b/rfq/new">{t("requestQuote")}</Link>}
        </div>
      )}
    </div>
  );
}
