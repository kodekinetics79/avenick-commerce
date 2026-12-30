-- Paid video spots on the storefront. New table only; nothing existing changes.
CREATE TABLE "AdCampaign" (
    "id" TEXT NOT NULL,
    "advertiserName" TEXT NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "clickUrl" TEXT,
    "headlineEn" TEXT NOT NULL,
    "headlineAr" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "clickCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdCampaign_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdCampaign_isActive_startsAt_endsAt_idx" ON "AdCampaign"("isActive", "startsAt", "endsAt");
