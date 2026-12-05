import type { GuideLocale, SourcingGuide } from "@/content/sourcing-guides";

export function guideArticle(guide: SourcingGuide, locale: GuideLocale, origin: string, publisher: string) {
  const copy = guide.copy[locale];
  const url = new URL(`/guides/${guide.slug}`, origin).href;
  return {
    "@type": "Article",
    "@id": `${url}#article`,
    url,
    mainEntityOfPage: url,
    headline: copy.title,
    description: copy.description,
    inLanguage: locale,
    publisher: { "@type": "Organization", name: publisher, url: new URL("/", origin).href },
    citation: guide.sources.map(source => source.url),
  };
}

function xml(value: string) {
  return value.replace(/[<>&"']/g, char => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char]!);
}

/** An English excerpt feed for voluntary syndication; full articles remain canonical on the site. */
export function guideFeed(guides: SourcingGuide[], origin: string, publisher: string): string {
  const at = (path: string) => xml(new URL(path, origin).href);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${xml(publisher)} sourcing guides</title><link>${at("/guides")}</link>
<description>Practical industrial sourcing checklists and buying guides.</description><language>en</language>
<atom:link href="${at("/guides/feed.xml")}" rel="self" type="application/rss+xml"/>
${guides.map(guide => `<item><title>${xml(guide.copy.en.title)}</title><link>${at(`/guides/${guide.slug}`)}</link><guid isPermaLink="true">${at(`/guides/${guide.slug}`)}</guid><description>${xml(guide.copy.en.description)}</description></item>`).join("\n")}
</channel></rss>`;
}
