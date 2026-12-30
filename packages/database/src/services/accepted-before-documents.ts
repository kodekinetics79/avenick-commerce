/**
 * Whether a row accepted before documents existed still offers its XML to the
 * buyer. Pure, so that a page offers the link exactly when the download serves it.
 */
export function acceptedBeforeDocuments(
  invoice: { submissionStatus: string; invoiceType: string; signedXml: string | null },
  documentCount: number,
): boolean {
  if (documentCount > 0 || !invoice.signedXml) return false;
  // A standard invoice reported back then was never cleared, and nothing records why.
  return invoice.submissionStatus === "CLEARED" || (invoice.submissionStatus === "REPORTED" && invoice.invoiceType === "SIMPLIFIED");
}
