/** Match URLSearchParams.get: repeated query keys use their first value. */
export type StorefrontSearchParams = Record<string, string | string[] | undefined>;
export function storefrontSearchParams(params: StorefrontSearchParams): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
}
