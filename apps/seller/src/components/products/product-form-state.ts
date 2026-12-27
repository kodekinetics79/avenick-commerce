/** Identity of one loaded product draft: values, version and stock baseline together. */
export function productFormSnapshotKey(updatedAt: string, stockQty: string | null | undefined) {
  return `${updatedAt}:${stockQty ?? "no-stock"}`;
}
