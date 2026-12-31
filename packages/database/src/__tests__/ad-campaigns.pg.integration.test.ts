import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite, integrationDbEnabled } from "../testing/integration-db";
import {
  createAdCampaign,
  listActiveAdCampaigns,
  recordAdEvent,
  setAdCampaignActive,
} from "../services/ad-campaigns";

const run = integrationSuite();
const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;

const booking = (startsOn: string, endsOn: string) => ({
  advertiserName: `Advertiser ${stamp}`,
  videoUrl: "https://cdn.example.com/spot.mp4",
  clickUrl: "",
  headlineEn: "Headline",
  headlineAr: "عنوان",
  startsOn,
  endsOn,
});

run("video ad campaigns", () => {
  let adminId = "";
  let buyerId = "";

  beforeAll(async () => {
    const make = (role: "ADMIN" | "CONSUMER") =>
      db.user.create({
        data: { email: `ad-${role}-${stamp}@test.invalid`, firstName: "Ad", lastName: role, role, status: "ACTIVE" },
        select: { id: true },
      });
    adminId = (await make("ADMIN")).id;
    buyerId = (await make("CONSUMER")).id;
  });

  afterAll(async () => {
    if (!integrationDbEnabled()) return;
    const rows = await db.adCampaign.findMany({ where: { createdById: adminId }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { entityId: { in: rows.map((row) => row.id) } } });
    await db.adCampaign.deleteMany({ where: { createdById: adminId } });
    await db.user.deleteMany({ where: { id: { in: [adminId, buyerId] } } });
  });

  const activeIds = async (at: string) => (await listActiveAdCampaigns(new Date(at))).map((ad) => ad.id);

  it("only an admin can book an ad", async () => {
    await expect(createAdCampaign(booking("2027-03-01", "2027-03-02"), buyerId)).rejects.toThrow(/admin authority/i);
  });

  it("serves an ad inside its booked days, stops when paused, and audits both", async () => {
    const { id } = await createAdCampaign(booking("2027-03-01", "2027-03-02"), adminId);

    expect(await activeIds("2027-02-28T20:00:00Z")).not.toContain(id);
    expect(await activeIds("2027-03-02T12:00:00Z")).toContain(id);
    expect(await activeIds("2027-03-02T21:00:00Z")).not.toContain(id);

    await setAdCampaignActive(id, false, adminId);
    expect(await activeIds("2027-03-02T12:00:00Z")).not.toContain(id);

    expect(await db.auditLog.count({ where: { entityType: "AdCampaign", entityId: id } })).toBe(2);
  });

  it("counts views and clicks only while the ad is running", async () => {
    const { id } = await createAdCampaign(booking("2027-04-01", "2027-04-30"), adminId);
    const during = new Date("2027-04-10T00:00:00Z");

    expect(await recordAdEvent(id, "view", during)).toBe(true);
    expect(await recordAdEvent(id, "view", during)).toBe(true);
    expect(await recordAdEvent(id, "click", during)).toBe(true);
    expect(await recordAdEvent(id, "view", new Date("2027-06-01T00:00:00Z"))).toBe(false);
    expect(await recordAdEvent("no-such-ad", "view", during)).toBe(false);

    const row = await db.adCampaign.findUniqueOrThrow({ where: { id } });
    expect([row.viewCount, row.clickCount]).toEqual([2, 1]);
  });
});
