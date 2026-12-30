import { render } from "@react-email/components";
import { createElement, type ReactElement } from "react";
import { expect, it } from "vitest";
import { DocumentStatusEmail, OrderConfirmationEmail, SellerWelcomeEmail } from "../index";

// The plain-text half goes through an HTML parser that is pinned by an override
// in pnpm-workspace.yaml, so this is what notices if that pin breaks rendering.
const emails: [string, ReactElement, string[]][] = [
  [
    "seller welcome",
    createElement(SellerWelcomeEmail, { sellerName: "Sara", businessName: "Gulf Pumps & Valves", platformName: "Avenick" }),
    ["Sara", "Gulf Pumps & Valves"],
  ],
  [
    "order confirmation",
    createElement(OrderConfirmationEmail, {
      orderNumber: "ORD-1001",
      customerName: "Omar",
      items: [{ nameEn: "Gate valve", nameAr: "صمام", quantity: 2, unitPrice: 50, total: 100 }],
      subtotal: 100,
      vatAmount: 5,
      shippingAmount: 10,
      total: 115,
      currency: "AED",
      platformName: "Avenick",
    }),
    ["Omar", "ORD-1001", "Gate valve"],
  ],
  [
    "document status",
    createElement(DocumentStatusEmail, {
      recipientName: "Layla",
      documentType: "Trade licence",
      status: "REJECTED",
      rejectionReason: "The scan is unreadable",
      platformName: "Avenick",
    }),
    ["Layla", "The scan is unreadable"],
  ],
];

it.each(emails)("renders the %s email as HTML and as plain text", async (_name, email, expected) => {
  const html = await render(email);
  const text = await render(email, { plainText: true });
  expect(html).toContain("<html");
  expect(text).not.toContain("<html");
  for (const value of expected) expect(text).toContain(value);
});
