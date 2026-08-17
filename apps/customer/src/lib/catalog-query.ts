const DECIMAL_PRICE = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const POSITIVE_INTEGER = /^[1-9]\d*$/;
const MAX_PRICE = 1_000_000_000;

export type CatalogQueryResult =
  | { ok: true; page: number; limit: number; minPrice?: number; maxPrice?: number; search?: string }
  | { ok: false; error: string };

export function parseCatalogQuery(searchParams: URLSearchParams): CatalogQueryResult {
  const pageParam = searchParams.get("page") ?? "1";
  const limitParam = searchParams.get("limit") ?? "24";
  if (!POSITIVE_INTEGER.test(pageParam) || !POSITIVE_INTEGER.test(limitParam)) {
    return { ok: false, error: "Invalid catalog query" };
  }

  const page = Number(pageParam);
  const limit = Number(limitParam);
  if (!Number.isSafeInteger(page) || page > 10_000 || !Number.isSafeInteger(limit) || limit > 100) {
    return { ok: false, error: "Invalid catalog query" };
  }

  const minPriceParam = searchParams.get("minPrice");
  const maxPriceParam = searchParams.get("maxPrice");
  if (
    (minPriceParam !== null && !DECIMAL_PRICE.test(minPriceParam)) ||
    (maxPriceParam !== null && !DECIMAL_PRICE.test(maxPriceParam))
  ) {
    return { ok: false, error: "Invalid catalog query" };
  }

  const minPrice = minPriceParam === null ? undefined : Number(minPriceParam);
  const maxPrice = maxPriceParam === null ? undefined : Number(maxPriceParam);
  if (
    (minPrice !== undefined && minPrice > MAX_PRICE) ||
    (maxPrice !== undefined && (maxPrice <= 0 || maxPrice > MAX_PRICE)) ||
    (minPrice !== undefined && maxPrice !== undefined && minPrice >= maxPrice)
  ) {
    return { ok: false, error: "Invalid catalog query" };
  }

  const search = searchParams.get("search")?.trim() || undefined;
  if (search && search.length > 200) return { ok: false, error: "Search query is too long" };

  return { ok: true, page, limit, minPrice, maxPrice, search };
}
