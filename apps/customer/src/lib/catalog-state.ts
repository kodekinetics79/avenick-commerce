export const CATALOG_SORTS = ["newest", "name_asc"] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];
export type CatalogRawValue = string | string[] | undefined;

export interface CatalogState {
  search?: string;
  category?: string;
  inStock?: "1";
  minPrice?: string;
  maxPrice?: string;
  sort?: CatalogSort;
  page?: string;
}

const PRICE = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const PAGE = /^[1-9]\d*$/;
const ORDER: (keyof CatalogState)[] = ["search", "category", "inStock", "minPrice", "maxPrice", "sort", "page"];

export function normalizeCatalogState(raw: Partial<Record<keyof CatalogState, CatalogRawValue>>): CatalogState {
  const scalar = (value: CatalogRawValue) => Array.isArray(value) ? value[0] : value;
  const rawSearch = scalar(raw.search);
  const rawCategory = scalar(raw.category);
  const rawMin = scalar(raw.minPrice);
  const rawMax = scalar(raw.maxPrice);
  const rawSort = scalar(raw.sort);
  const rawPage = scalar(raw.page);
  const search = rawSearch?.trim().slice(0, 200) || undefined;
  const category = rawCategory?.trim().slice(0, 200) || undefined;
  let minPrice = rawMin && PRICE.test(rawMin) && Number(rawMin) <= 1_000_000_000 ? rawMin : undefined;
  let maxPrice = rawMax && PRICE.test(rawMax) && Number(rawMax) > 0 && Number(rawMax) <= 1_000_000_000 ? rawMax : undefined;
  if (minPrice !== undefined && maxPrice !== undefined && Number(minPrice) >= Number(maxPrice)) {
    minPrice = undefined;
    maxPrice = undefined;
  }
  const sort = CATALOG_SORTS.includes(rawSort as CatalogSort) && rawSort !== "newest" ? rawSort as CatalogSort : undefined;
  const pageNumber = rawPage && PAGE.test(rawPage) ? Number(rawPage) : 1;

  return {
    search,
    category,
    inStock: scalar(raw.inStock) === "1" ? "1" : undefined,
    minPrice,
    maxPrice,
    sort,
    page: Number.isSafeInteger(pageNumber) && pageNumber > 1 && pageNumber <= 10_000 ? String(pageNumber) : undefined,
  };
}

export function catalogHref(state: CatalogState, patch: Partial<CatalogState>): string {
  const next: CatalogState = { ...state, ...patch };
  if (!(Object.keys(patch).length === 1 && Object.prototype.hasOwnProperty.call(patch, "page"))) next.page = undefined;
  const params = new URLSearchParams();
  for (const key of ORDER) {
    const value = next[key];
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `/products?${query}` : "/products";
}

export function legacySearchHref(query: CatalogRawValue): string | undefined {
  const search = normalizeCatalogState({ search: query }).search;
  return search ? catalogHref({}, { search }) : undefined;
}

export function toCatalogApiQuery(state: CatalogState, limit = 24): string {
  const params = new URLSearchParams({
    page: state.page ?? "1",
    limit: String(limit),
    b2c: "true",
  });
  if (state.search) params.set("search", state.search);
  if (state.category) params.set("categorySlug", state.category);
  if (state.inStock === "1") params.set("inStock", "true");
  if (state.minPrice) params.set("minPrice", state.minPrice);
  if (state.maxPrice) params.set("maxPrice", state.maxPrice);
  if (state.sort) params.set("sort", state.sort);
  return params.toString();
}

export function activeCatalogFilterCount(state: CatalogState): number {
  return Number(Boolean(state.category)) + Number(Boolean(state.minPrice || state.maxPrice)) + Number(state.inStock === "1");
}

export type PaginationItem = number | "ellipsis-start" | "ellipsis-end";

export function paginationItems(current: number, total: number): PaginationItem[] {
  if (total <= 1) return [];
  const pages = new Set([1, total, current - 1, current, current + 1].filter((page) => page >= 1 && page <= total));
  const ordered = [...pages].sort((a, b) => a - b);
  const result: PaginationItem[] = [];
  ordered.forEach((page, index) => {
    const previous = ordered[index - 1];
    if (previous && page - previous > 1) result.push(previous === 1 ? "ellipsis-start" : "ellipsis-end");
    result.push(page);
  });
  return result;
}
