import type { Metadata } from "next";
import React, { cache } from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { platformName, selfOrigin } from "@avenick/utils/portal-config";
import { JsonLd } from "@/components/seo/json-ld";
import {
  isUnservable,
  productMetadata,
  productStructuredData,
  readProductMeta,
  readProductSeoOffer,
} from "./product-meta";

type Params = { params: Promise<{ slug: string }> };

/**
 * The server half of the product page: its document head and its HTTP status.
 * See product-meta.ts for why this layout exists and what it will not do.
 *
 * `cache` makes generateMetadata and the layout body one database read per
 * request rather than two. It lives here rather than in product-meta.ts because
 * it is a server-renderer API: the module stays importable by a plain unit test.
 */
const read = cache(readProductMeta);
const readOffer = cache(readProductSeoOffer);

/**
 * NOT notFound() here, on purpose; the layout body below refuses the URL. When
 * generateMetadata throws a not-found, Next 14.2 resolves the head a second
 * time for the not-found view over the SAME segment tree, which runs this
 * function again, which throws again, and the second failure leaves the 404
 * with no head at all: no <title>, only the framework's noindex. Measured on
 * /products/<unknown>: the soft 404 this replaced at least said the platform's
 * name, and the first version of this layout said nothing.
 *
 * So an unservable slug gets a noindex head from here, and the layout body's
 * notFound() supplies the plate and the 404.
 */
export async function generateMetadata(props: Params): Promise<Metadata> {
  const params = await props.params;
  const result = await read(params.slug);
  if (isUnservable(result)) return { robots: { index: false, follow: false } };
  if (result.kind !== "found") return {};

  const locale = (await cookies()).get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en";
  const t = await getTranslations("pdp");
  return productMetadata(result.product, {
    locale,
    siteName: platformName(),
    describe: ({ name, brand, sku }) =>
      brand
        ? t("meta.descriptionBrand", { name, brand, sku })
        : t("meta.description", { name, sku }),
  });
}

/**
 * A slug that names nothing is refused HERE, on the server, before the client
 * page has rendered anything — so the 404 status and the noindex arrive in the
 * first response, and the not-found plate's data arrives with them and paints at
 * hydration, without waiting for the client's product fetch. The page's
 * own client-side notFound() stays for what only it can see: a listing this
 * viewer's channel may not open.
 *
 * KNOWN LIMIT, measured on a production build. Next 14.2 answers a notFound()
 * thrown here with its error document: the 404 status and the noindex are
 * right, but the server HTML carries no header, heading or links, and the root
 * not-found page paints only once JavaScript runs. An unmatched top-level path
 * does get the full page in its HTML, because the middleware rewrites it to the
 * not-found route instead of throwing. Before this layout the same URL answered
 * 200 over a loading splash, so the status is the gain and the HTML is the cost.
 */
export default async function ProductLayout(props: Params & { children: React.ReactNode }) {
  const params = await props.params;

  const { children } = props;

  const result = await read(params.slug);
  if (isUnservable(result)) notFound();
  if (result.kind !== "found") return children;

  const origin = selfOrigin("customer");
  if (!origin) return children;
  const locale = (await cookies()).get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en";
  const t = await getTranslations("pdp");
  const seoOffer = await readOffer(params.slug);
  const schema = productStructuredData({ ...result.product, seoOffer }, {
    locale,
    origin,
    describe: ({ name, brand, sku }) =>
      brand
        ? t("meta.descriptionBrand", { name, brand, sku })
        : t("meta.description", { name, sku }),
  });

  if (!schema) return children;

  return (
    <>
      <JsonLd data={schema} />
      {children}
    </>
  );
}
