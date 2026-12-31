/**
 * The names the profile form starts from. While a change awaits approval that is
 * the requested name: submitting the live one would read as withdrawing it.
 */
export function editableNames(seller: {
  businessNameEn: string;
  businessNameAr: string | null;
  pendingBusinessNameEn: string | null;
  pendingBusinessNameAr: string | null;
  nameChangeRequestedAt: Date | null;
}): { businessNameEn: string; businessNameAr: string | null } {
  if (seller.nameChangeRequestedAt && seller.pendingBusinessNameEn) {
    return { businessNameEn: seller.pendingBusinessNameEn, businessNameAr: seller.pendingBusinessNameAr };
  }
  return { businessNameEn: seller.businessNameEn, businessNameAr: seller.businessNameAr };
}
