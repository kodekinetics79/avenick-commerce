/** Next allows repeated query keys. Treat filters as single, bounded strings. */
export function normalizeSearchParams<T extends Record<string, string | string[] | undefined>>(params: T): { [K in keyof T]: string | undefined } {
  return Object.fromEntries(Object.entries(params).map(([key, value]) => {
    const first = Array.isArray(value) ? value[0] : value;
    if (key === "page" || key === "settledPage") {
      const page = Number(first);
      return [key, String(Number.isFinite(page) ? Math.max(1, Math.min(10_000, Math.floor(page))) : 1)];
    }
    return [key, first?.trim().slice(0, 200) || undefined];
  })) as { [K in keyof T]: string | undefined };
}
