type SellerDashboardProfileSource = {
  id: string;
  businessNameEn: string;
  businessNameAr: string | null;
  tier: string;
  status: string;
};

/** Public-to-seller dashboard identity. Never pass the full persisted seller row to an API response. */
export function sellerDashboardProfile(seller: SellerDashboardProfileSource) {
  return {
    id: seller.id,
    businessNameEn: seller.businessNameEn,
    businessNameAr: seller.businessNameAr,
    tier: seller.tier,
    status: seller.status,
  };
}
