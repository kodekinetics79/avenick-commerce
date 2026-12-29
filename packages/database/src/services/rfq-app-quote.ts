// Pure and dependency-free so the v1 projection and the decision rule share it.
import type { Prisma } from "@prisma/client";

/**
 * The installed app has no quote fields: for a line it renders the name, unit
 * price and note, plus the total. Whatever else a buyer would agree to goes in
 * the note. Null when the note cannot hold it, which makes the quote portal-only.
 */
export function appQuoteLineNotes(
  lines: Array<{ id: string; nameEn: string; notes: string | null }>,
  quote: {
    currency: string; leadTimeDays: number; paymentTermsDays: number; validUntil: Date; notes: string | null;
    items: Array<{ rfqItemId: string; sku: string; nameEn: string; unitPrice: Prisma.Decimal }>;
  },
): Map<string, string> | null {
  const limit = 500; // RfqItemSchema.notes
  const quoted = new Map(quote.items.map((item) => [item.rfqItemId, item]));
  const notes = new Map<string, string>();
  for (const line of lines) {
    const item = quoted.get(line.id);
    if (!item) return null;
    const text = [
      `SKU ${item.sku}`,
      item.nameEn !== line.nameEn && `You asked for: ${line.nameEn}`,
      item.unitPrice.decimalPlaces() > 2 && `Exact unit price: ${quote.currency} ${item.unitPrice.toString()}`,
      `Lead time: ${quote.leadTimeDays} days`,
      `Payment terms: ${quote.paymentTermsDays} days`,
      `Valid until: ${quote.validUntil.toISOString().slice(0, 10)}`,
      quote.notes && `Supplier note: ${quote.notes}`,
    ].filter(Boolean).join("\n");
    if (text.length > limit) return null;
    // The buyer's own note agrees to nothing new, so it never blocks an accept.
    const withOwn = line.notes ? `${text}\nYour note: ${line.notes}` : text;
    notes.set(line.id, withOwn.length <= limit ? withOwn : text);
  }
  return notes;
}
