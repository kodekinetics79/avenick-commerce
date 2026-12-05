import { NextResponse } from "next/server";
import { platformContacts, selfOrigin } from "@avenick/utils/portal-config";

export const dynamic = "force-dynamic";

export async function GET() {
  const contact = platformContacts().support;
  if (!contact) {
    return new NextResponse("Security contact is not configured.\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const origin = selfOrigin("customer");
  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const lines = [
    `Contact: mailto:${contact}`,
    `Expires: ${expires}`,
    "Preferred-Languages: en, ar",
    ...(origin ? [`Canonical: ${origin}/.well-known/security.txt`, `Policy: ${origin}/privacy`] : []),
  ];

  return new NextResponse(`${lines.join("\n")}\n`, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
