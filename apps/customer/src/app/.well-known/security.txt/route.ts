import { NextResponse } from "next/server";
import { platformContacts, selfOrigin } from "@avenick/utils/portal-config";

export const dynamic = "force-dynamic";

export async function GET() {
  const contacts = platformContacts();
  // Security reports have one public intake even when a separate support
  // mailbox is not configured. Legal/privacy addresses are not security
  // contacts and are deliberately not substituted here.
  const contact = contacts.support;
  const origin = selfOrigin("customer");
  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const lines = [
    // RFC 9116 requires Contact and Expires. The public support mailbox is the
    // configured security intake; when it is absent, the canonical reporting
    // page remains a valid contact URL rather than making the discovery file
    // disappear from every deployment.
    `Contact: ${contact ? `mailto:${contact}` : `${origin ?? ""}/support`}`,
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
