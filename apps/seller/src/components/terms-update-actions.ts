"use server";
import { revalidatePath } from "next/cache";
import { acceptCurrentTerms } from "@avenick/auth/terms-acceptance";
import { auth } from "@/lib/auth-instance";

export async function acceptTermsAction(): Promise<boolean> {
  const accepted = await acceptCurrentTerms(await auth(), ["SELLER_OWNER", "SELLER_STAFF"]);
  if (accepted) revalidatePath("/", "layout");
  return accepted;
}
