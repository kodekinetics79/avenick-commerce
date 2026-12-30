"use server";

import { revalidatePath } from "next/cache";
import { requireAdminSession } from "@/lib/auth";
import { backfillTaxDocuments } from "@avenick/database";
import { log } from "@avenick/observability";

export type BackfillState = {
  result?: { orders: number; issued: number; credited: number; failed: number };
  error?: boolean;
};

export async function backfillTaxDocumentsAction(_previous: BackfillState): Promise<BackfillState> {
  const { userId } = await requireAdminSession();
  try {
    const result = await backfillTaxDocuments(userId);
    revalidatePath("/vat");
    return { result };
  } catch (error) {
    log.error("Tax document backfill failed", error);
    return { error: true };
  }
}
