import { AuditAction } from "@prisma/client";
import { db } from "../client";
import { requireCurrentAdminActor } from "./checkout-invariants";

/** A refusal the admin screen can name: `field` is the input that was wrong. */
export class AdCampaignInputError extends Error {
  constructor(readonly field: string) {
    super(`Invalid ad campaign field: ${field}`);
    this.name = "AdCampaignInputError";
  }
}

export interface AdCampaignForm {
  advertiserName: string;
  videoUrl: string;
  clickUrl: string;
  headlineEn: string;
  headlineAr: string;
  /** YYYY-MM-DD, a Riyadh day. */
  startsOn: string;
  /** YYYY-MM-DD, a Riyadh day, included in the booking. */
  endsOn: string;
}

function text(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120) throw new AdCampaignInputError(field);
  return trimmed;
}

function httpsUrl(value: string, field: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AdCampaignInputError(field);
  }
  if (url.protocol !== "https:" || url.username || url.password) throw new AdCampaignInputError(field);
  return url;
}

function riyadhDay(value: string, time: string, field: string): Date {
  const date = new Date(`${value}T${time}+03:00`);
  // Date rolls 31 February over into March; a booking must name a real day.
  const real = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime())
    && new Date(date.getTime() + 3 * 3_600_000).toISOString().startsWith(value);
  if (!real) throw new AdCampaignInputError(field);
  return date;
}

export function parseAdCampaignInput(form: AdCampaignForm) {
  const videoUrl = httpsUrl(form.videoUrl.trim(), "videoUrl");
  // A YouTube or landing page address would render as a blank box.
  if (!/\.(mp4|webm)$/i.test(videoUrl.pathname)) throw new AdCampaignInputError("videoUrl");

  const link = form.clickUrl.trim();
  // A path inside the storefront, or an advertiser's https page. `//host` and
  // `/\host` are other sites wearing a leading slash.
  const clickUrl = !link ? null : /^\/(?![/\\])/.test(link) ? link : httpsUrl(link, "clickUrl").href;

  const startsAt = riyadhDay(form.startsOn, "00:00:00.000", "startsOn");
  const endsAt = riyadhDay(form.endsOn, "23:59:59.999", "endsOn");
  if (endsAt <= startsAt) throw new AdCampaignInputError("endsOn");

  return {
    advertiserName: text(form.advertiserName, "advertiserName"),
    videoUrl: videoUrl.href,
    clickUrl,
    headlineEn: text(form.headlineEn, "headlineEn"),
    headlineAr: text(form.headlineAr, "headlineAr"),
    startsAt,
    endsAt,
  };
}

export async function createAdCampaign(form: AdCampaignForm, actorId: string): Promise<{ id: string }> {
  const data = parseAdCampaignInput(form);
  return db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, actorId);
    const row = await tx.adCampaign.create({ data: { ...data, createdById: actorId }, select: { id: true } });
    await tx.auditLog.create({
      data: {
        actorId,
        entityType: "AdCampaign",
        entityId: row.id,
        action: AuditAction.CREATE,
        after: { ...data, startsAt: data.startsAt.toISOString(), endsAt: data.endsAt.toISOString() },
      },
    });
    return row;
  });
}

export async function setAdCampaignActive(id: string, isActive: boolean, actorId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, actorId);
    await tx.adCampaign.update({ where: { id }, data: { isActive } });
    await tx.auditLog.create({
      data: { actorId, entityType: "AdCampaign", entityId: id, action: AuditAction.UPDATE, after: { isActive } },
    });
  });
}

export function listAdCampaigns() {
  return db.adCampaign.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
}

const running = (now: Date) => ({ isActive: true, startsAt: { lte: now }, endsAt: { gte: now } });

/** Everything booked for `now`, with only the fields a visitor's browser needs. */
export function listActiveAdCampaigns(now = new Date()) {
  return db.adCampaign.findMany({
    where: running(now),
    orderBy: { createdAt: "asc" },
    take: 20,
    select: { id: true, advertiserName: true, videoUrl: true, clickUrl: true, headlineEn: true, headlineAr: true },
  });
}

/** Counts one showing or click. False when the ad is not running. */
export async function recordAdEvent(id: string, type: "view" | "click", now = new Date()): Promise<boolean> {
  const { count } = await db.adCampaign.updateMany({
    where: { id, ...running(now) },
    data: type === "view" ? { viewCount: { increment: 1 } } : { clickCount: { increment: 1 } },
  });
  return count === 1;
}
