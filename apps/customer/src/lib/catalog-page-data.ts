import {
  type CatalogSearchOutcome,
  listProducts,
} from "@avenick/database";

import { toCatalogListDto, type CatalogListSource } from "./catalog-list-dto";

/**
 * The catalogue a server-rendered page needs, without calling this deployment's
 * own public API.
 *
 * `/products`, `/search`, `/deals` and category pages previously fetched
 * `/api/products`. That route correctly has a per-IP scrape throttle, but a page
 * render is not an external scrape: every visitor behind one proxy IP could
 * exhaust the bucket and turn a normal listing into a 500. These pages now take
 * the same service result — and the same redaction DTO — directly.
 */
export interface CatalogPageQuery {
  params: Parameters<typeof listProducts>[0];
  channel: "B2C" | "B2B";
  currency?: string;
}

export interface CatalogPageResult {
  products: ReturnType<typeof toCatalogListDto>[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  search: CatalogSearchOutcome;
}

export async function readCatalogPage(input: CatalogPageQuery): Promise<CatalogPageResult> {
  const result = await listProducts(input.params);
  return {
    ...result,
    products: result.products.map((product) =>
      toCatalogListDto(product as unknown as CatalogListSource, input.channel, input.currency),
    ),
  };
}
