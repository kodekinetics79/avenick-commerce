export interface DashboardReorderSource {
  id: string;
  nameEn: string;
  nameAr: string;
  quantity: number;
  sku: string;
  product: { slug: string; status: string } | null;
}

export function toDashboardReorderItem(item: DashboardReorderSource) {
  return {
    id: item.id,
    nameEn: item.nameEn,
    nameAr: item.nameAr,
    quantity: item.quantity,
    sku: item.sku,
    product: item.product ? { slug: item.product.slug, status: item.product.status } : null,
  };
}
