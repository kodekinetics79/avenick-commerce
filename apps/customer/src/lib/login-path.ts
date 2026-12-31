/** `path` must be a route built here, never a value taken from the request. */
export function loginPath(path: string): string {
  return `/login?callbackUrl=${encodeURIComponent(path)}`;
}
