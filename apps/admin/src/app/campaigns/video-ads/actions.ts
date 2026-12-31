"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AdCampaignInputError, createAdCampaign, setAdCampaignActive } from "@avenick/database";
import { requireAdminSession } from "@/lib/auth";

const PATH = "/campaigns/video-ads";

export async function createVideoAd(form: FormData) {
  const { userId } = await requireAdminSession();
  const text = (key: string) => String(form.get(key) ?? "");
  try {
    await createAdCampaign(
      {
        advertiserName: text("advertiserName"),
        videoUrl: text("videoUrl"),
        clickUrl: text("clickUrl"),
        headlineEn: text("headlineEn"),
        headlineAr: text("headlineAr"),
        startsOn: text("startsOn"),
        endsOn: text("endsOn"),
      },
      userId,
    );
  } catch (error) {
    if (error instanceof AdCampaignInputError) redirect(`${PATH}?error=${error.field}`);
    throw error;
  }
  revalidatePath(PATH);
  redirect(`${PATH}?saved=1`);
}

export async function setVideoAdActive(id: string, isActive: boolean) {
  const { userId } = await requireAdminSession();
  await setAdCampaignActive(id, isActive, userId);
  revalidatePath(PATH);
}
