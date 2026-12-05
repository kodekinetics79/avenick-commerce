import { describe, expect, it } from "vitest";
import { integrationSuite } from "../testing/integration-db";
import { db } from "../index";
import { canonicalOrderRequest } from "../services/commerce-governance";
import { getProductBySlug } from "../services/products";
import { setPayoutStatus } from "../services/finance";
import { getSettlementBoard } from "../services/settlements";
import {
  createGovernedApprovalPolicy,
  createGovernedPurchaseOrder,
  placeGovernedPurchaseOrder,
} from "../services/b2b-purchase-orders";

describe("release-board data minimization", () => {
  it("stores an opaque stable checkout digest, never canonical request PII", () => {
    const request = {
      items: [{ productId: "product", quantity: 1 }],
      shippingAddress: { line1: "Private villa 12", city: "Dubai", country: "AE" },
      notes: "Call my private mobile",
      paymentMethod: "BANK_TRANSFER" as const,
      currency: "AED" as const,
      type: "B2C" as const,
    };
    const digest = canonicalOrderRequest(request);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(digest).not.toContain("Private villa");
    expect(digest).toBe(canonicalOrderRequest(request));
  });
});

integrationSuite()("release-board commerce/finance PostgreSQL invariants", () => {
  it("never exposes cross-channel variant prices or inventory topology", async () => {
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const owner = await db.user.create({
      data: {
        email: `privacy-${stamp}@example.test`,
        firstName: "Privacy",
        lastName: "Owner",
        role: "SELLER_OWNER",
        status: "ACTIVE",
      },
    });
    const seller = await db.sellerProfile.create({
      data: {
        userId: owner.id,
        businessNameEn: `Privacy ${stamp}`,
        crNumber: `PRIV-${stamp}`,
        type: "DISTRIBUTOR",
        country: "AE",
        city: "Dubai",
        status: "ACTIVE",
        bankDetails: {
          iban: "SA0380000000608010167519",
          bankName: "Certification Bank",
          accountName: `Payout ${stamp}`,
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    });
    const category = await db.category.create({
      data: { nameEn: `Privacy ${stamp}`, nameAr: "Privacy", slug: `privacy-${stamp}` },
    });
    const product = await db.product.create({
      data: {
        sellerId: seller.id,
        categoryId: category.id,
        sku: `PRIV-${stamp}`,
        slug: `privacy-product-${stamp}`,
        nameEn: "Private topology",
        nameAr: "Private topology",
        status: "ACTIVE",
        prices: {
          create: [
            { type: "B2C", currency: "AED", price: 100 },
            { type: "B2B", currency: "AED", price: 70 },
          ],
        },
        variants: {
          create: {
            sku: `PRIV-V-${stamp}`,
            nameEn: "Variant",
            attributes: {},
            prices: {
              create: [
                { type: "B2C", currency: "AED", price: 110 },
                { type: "B2B", currency: "AED", price: 75 },
              ],
            },
          },
        },
      },
      include: { variants: true },
    });
    const warehouse = await db.warehouse.create({
      data: {
        sellerId: seller.id,
        nameEn: `Secret warehouse ${stamp}`,
        type: "SELLER",
        country: "AE",
        city: "Dubai",
      },
    });
    const location = await db.inventoryLocation.create({
      data: { warehouseId: warehouse.id, code: `SECRET-BIN-${stamp}` },
    });
    await db.inventoryStock.create({
      data: {
        productId: product.id,
        variantId: product.variants[0]!.id,
        locationId: location.id,
        qty: 19,
        reservedQty: 4,
        reorderPoint: 17,
      },
    });
    try {
      const publicProduct = await getProductBySlug(product.slug, "B2C", "AED");
      expect(publicProduct?.prices.map((price) => price.type)).toEqual(["B2C"]);
      expect(publicProduct?.variants[0]?.prices.map((price) => price.type)).toEqual(["B2C"]);
      expect(publicProduct?.inventory).toEqual([
        { variantId: product.variants[0]!.id, available: 15 },
      ]);
      expect(JSON.stringify(publicProduct)).not.toContain("Secret warehouse");
      expect(JSON.stringify(publicProduct)).not.toContain("SECRET-BIN");
      expect(JSON.stringify(publicProduct)).not.toContain("reorderPoint");
    } finally {
      await db.inventoryStock.deleteMany({ where: { productId: product.id } });
      await db.inventoryLocation.deleteMany({ where: { warehouseId: warehouse.id } });
      await db.warehouse.delete({ where: { id: warehouse.id } });
      await db.product.delete({ where: { id: product.id } });
      await db.category.delete({ where: { id: category.id } });
      await db.sellerProfile.delete({ where: { id: seller.id } });
      await db.user.delete({ where: { id: owner.id } });
    }
  });

  it("serializes competing terminal payout decisions and requires settlement evidence", async () => {
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const [actor, owner] = await Promise.all([
      db.user.create({
        data: {
          email: `payout-actor-${stamp}@example.test`,
          firstName: "Payout",
          lastName: "Admin",
          role: "ADMIN",
          status: "ACTIVE",
        },
      }),
      db.user.create({
        data: {
          email: `payout-owner-${stamp}@example.test`,
          firstName: "Payout",
          lastName: "Owner",
          role: "SELLER_OWNER",
          status: "ACTIVE",
        },
      }),
    ]);
    const seller = await db.sellerProfile.create({
      data: {
        userId: owner.id,
        businessNameEn: `Payout ${stamp}`,
        crNumber: `PAY-${stamp}`,
        type: "DISTRIBUTOR",
        country: "AE",
        city: "Dubai",
        status: "ACTIVE",
        bankDetails: {
          iban: "SA0380000000608010167519",
          bankName: "Certification Bank",
          accountName: `Payout ${stamp}`,
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    });
    const payout = await db.sellerPayout.create({
      data: {
        sellerId: seller.id,
        amount: 100,
        currency: "AED",
        status: "PENDING",
        periodFrom: new Date("2026-01-01"),
        periodTo: new Date("2026-01-31"),
      },
    });
    try {
      await setPayoutStatus({ payoutId: payout.id, status: "PROCESSING", actorId: actor.id });
      await expect(
        setPayoutStatus({ payoutId: payout.id, status: "PAID", actorId: actor.id }),
      ).rejects.toThrow(/settlement reference/i);
      const outcomes = await Promise.allSettled([
        setPayoutStatus({
          payoutId: payout.id,
          status: "PAID",
          actorId: actor.id,
          reference: `BANK-${stamp}`,
        }),
        setPayoutStatus({ payoutId: payout.id, status: "FAILED", actorId: actor.id }),
      ]);
      expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
      expect(
        await db.auditLog.count({ where: { entityType: "SellerPayout", entityId: payout.id } }),
      ).toBe(2);
    } finally {
      await db.auditLog.deleteMany({ where: { entityType: "SellerPayout", entityId: payout.id } });
      await db.sellerPayout.delete({ where: { id: payout.id } });
      await db.sellerProfile.delete({ where: { id: seller.id } });
      await db.user.deleteMany({ where: { id: { in: [actor.id, owner.id] } } });
    }
  });

  it("requires a payout to enter transfer before it can be marked paid", async () => {
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const [actor, owner] = await Promise.all([
      db.user.create({
        data: {
          email: `payout-chain-actor-${stamp}@example.test`,
          firstName: "Payout",
          lastName: "Admin",
          role: "ADMIN",
          status: "ACTIVE",
        },
      }),
      db.user.create({
        data: {
          email: `payout-chain-owner-${stamp}@example.test`,
          firstName: "Payout",
          lastName: "Owner",
          role: "SELLER_OWNER",
          status: "ACTIVE",
        },
      }),
    ]);
    const seller = await db.sellerProfile.create({
      data: {
        userId: owner.id,
        businessNameEn: `Payout Chain ${stamp}`,
        crNumber: `PAY-CHAIN-${stamp}`,
        type: "DISTRIBUTOR",
        country: "AE",
        city: "Dubai",
        status: "ACTIVE",
      },
    });
    const payout = await db.sellerPayout.create({
      data: {
        sellerId: seller.id,
        amount: 100,
        currency: "AED",
        status: "PENDING",
        periodFrom: new Date("2026-02-01"),
        periodTo: new Date("2026-02-28"),
      },
    });
    try {
      await expect(
        setPayoutStatus({
          payoutId: payout.id,
          status: "PAID",
          actorId: actor.id,
          reference: `BANK-${stamp}`,
        }),
      ).rejects.toThrow(/cannot move a pending payout to paid/i);
      await expect(
        db.sellerPayout.findUniqueOrThrow({ where: { id: payout.id } }),
      ).resolves.toMatchObject({ status: "PENDING", reference: null, processedAt: null });

      await expect(
        setPayoutStatus({ payoutId: payout.id, status: "PROCESSING", actorId: actor.id }),
      ).rejects.toThrow(/bank details|beneficiary/i);
      const heldBoard = await getSettlementBoard({ page: 1, limit: 1000 });
      expect(heldBoard.payouts.find((row) => row.id === payout.id)).toMatchObject({
        beneficiaryReady: false,
      });
      await db.sellerProfile.update({
        where: { id: seller.id },
        data: {
          bankDetails: {
            iban: "SA0380000000608010167519",
            bankName: "Certification Bank",
            accountName: `Payout Chain ${stamp}`,
            updatedAt: "2026-02-01T00:00:00.000Z",
          },
        },
      });
      await expect(
        setPayoutStatus({ payoutId: payout.id, status: "PROCESSING", actorId: actor.id }),
      ).resolves.toMatchObject({ status: "PROCESSING" });
      const processing = await db.sellerPayout.findUniqueOrThrow({ where: { id: payout.id } });
      const snapshot = (processing as unknown as { beneficiarySnapshot: unknown }).beneficiarySnapshot;
      expect(snapshot).toMatchObject({ version: 1, rail: "IBAN", ibanLast4: "7519" });
      expect(JSON.stringify(snapshot)).not.toContain("SA0380000000608010167519");
      expect(JSON.stringify(snapshot)).not.toContain(`Payout Chain ${stamp}`);
      const readyBoard = await getSettlementBoard({ page: 1, limit: 1000 });
      const boardPayout = readyBoard.payouts.find((row) => row.id === payout.id);
      expect(boardPayout).toMatchObject({ beneficiaryReady: true });
      expect(boardPayout?.seller).not.toHaveProperty("bankDetails");
      expect(boardPayout).not.toHaveProperty("beneficiarySnapshot");
      expect(boardPayout).not.toHaveProperty("referenceKey");
      expect(JSON.stringify(boardPayout)).not.toContain("SA0380000000608010167519");
      expect(JSON.stringify(boardPayout)).not.toContain(
        (snapshot as { beneficiaryFingerprint: string }).beneficiaryFingerprint,
      );
      await expect(
        setPayoutStatus({
          payoutId: payout.id,
          status: "PAID",
          actorId: actor.id,
          reference: `BANK-${stamp}`,
        }),
      ).resolves.toMatchObject({ status: "PAID", reference: `BANK-${stamp}` });
    } finally {
      await db.auditLog.deleteMany({ where: { entityType: "SellerPayout", entityId: payout.id } });
      await db.sellerPayout.delete({ where: { id: payout.id } });
      await db.sellerProfile.delete({ where: { id: seller.id } });
      await db.user.deleteMany({ where: { id: { in: [actor.id, owner.id] } } });
    }
  });

  it("refuses a transfer reference already used by another payout", async () => {
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const [actor, owner] = await Promise.all([
      db.user.create({
        data: {
          email: `payout-ref-actor-${stamp}@example.test`,
          firstName: "Payout",
          lastName: "Admin",
          role: "ADMIN",
          status: "ACTIVE",
        },
      }),
      db.user.create({
        data: {
          email: `payout-ref-owner-${stamp}@example.test`,
          firstName: "Payout",
          lastName: "Owner",
          role: "SELLER_OWNER",
          status: "ACTIVE",
        },
      }),
    ]);
    const seller = await db.sellerProfile.create({
      data: {
        userId: owner.id,
        businessNameEn: `Payout Ref ${stamp}`,
        crNumber: `PAY-REF-${stamp}`,
        type: "DISTRIBUTOR",
        country: "SA",
        city: "Riyadh",
        status: "ACTIVE",
        bankDetails: {
          iban: "SA0380000000608010167519",
          bankName: "Certification Bank",
          accountName: `Payout Ref ${stamp}`,
          updatedAt: "2026-02-01T00:00:00.000Z",
        },
      },
    });
    const payouts = await Promise.all([0, 1].map((index) => db.sellerPayout.create({
      data: {
        sellerId: seller.id,
        amount: 100 + index,
        currency: "SAR",
        status: "PENDING",
        periodFrom: new Date("2026-02-01"),
        periodTo: new Date("2026-02-28"),
      },
    })));
    try {
      await Promise.all(payouts.map((payout) => setPayoutStatus({
        payoutId: payout.id,
        status: "PROCESSING",
        actorId: actor.id,
      })));
      await setPayoutStatus({
        payoutId: payouts[0]!.id,
        status: "PAID",
        actorId: actor.id,
        reference: `bank  ref-${stamp}`,
      });
      await expect(setPayoutStatus({
        payoutId: payouts[1]!.id,
        status: "PAID",
        actorId: actor.id,
        reference: ` BANK REF-${stamp} `,
      })).rejects.toThrow(/reference.*already|already.*reference/i);
      await expect(db.sellerPayout.findUniqueOrThrow({ where: { id: payouts[1]!.id } }))
        .resolves.toMatchObject({ status: "PROCESSING", reference: null });
    } finally {
      await db.auditLog.deleteMany({ where: { entityType: "SellerPayout", entityId: { in: payouts.map((p) => p.id) } } });
      await db.sellerPayout.deleteMany({ where: { id: { in: payouts.map((p) => p.id) } } });
      await db.sellerProfile.delete({ where: { id: seller.id } });
      await db.user.deleteMany({ where: { id: { in: [actor.id, owner.id] } } });
    }
  });

  it("recaptures the current beneficiary on retry and preserves it through paid", async () => {
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const [actor, owner] = await Promise.all([
      db.user.create({
        data: {
          email: `payout-retry-actor-${stamp}@example.test`,
          firstName: "Payout",
          lastName: "Admin",
          role: "ADMIN",
          status: "ACTIVE",
        },
      }),
      db.user.create({
        data: {
          email: `payout-retry-owner-${stamp}@example.test`,
          firstName: "Payout",
          lastName: "Owner",
          role: "SELLER_OWNER",
          status: "ACTIVE",
        },
      }),
    ]);
    const bankA = {
      iban: "SA0380000000608010167519",
      bankName: "Bank A",
      accountName: `Retry ${stamp}`,
      updatedAt: "2026-02-01T00:00:00.000Z",
    };
    const bankB = {
      iban: "GB82WEST12345698765432",
      bankName: "Bank B",
      accountName: `Retry ${stamp}`,
      updatedAt: "2026-02-02T00:00:00.000Z",
    };
    const seller = await db.sellerProfile.create({
      data: {
        userId: owner.id,
        businessNameEn: `Payout Retry ${stamp}`,
        crNumber: `PAY-RETRY-${stamp}`,
        type: "DISTRIBUTOR",
        country: "SA",
        city: "Riyadh",
        status: "ACTIVE",
        bankDetails: bankA,
      },
    });
    const payout = await db.sellerPayout.create({
      data: {
        sellerId: seller.id,
        amount: 100,
        currency: "SAR",
        status: "PENDING",
        periodFrom: new Date("2026-02-01"),
        periodTo: new Date("2026-02-28"),
      },
    });
    try {
      await setPayoutStatus({
        payoutId: payout.id,
        status: "PROCESSING",
        actorId: actor.id,
      });
      const firstAttempt = await db.sellerPayout.findUniqueOrThrow({
        where: { id: payout.id },
      });
      const snapshotA = firstAttempt.beneficiarySnapshot as {
        beneficiaryFingerprint: string;
        ibanCountry: string;
        ibanLast4: string;
      };
      expect(snapshotA).toMatchObject({ ibanCountry: "SA", ibanLast4: "7519" });

      await setPayoutStatus({ payoutId: payout.id, status: "FAILED", actorId: actor.id });
      await db.sellerProfile.update({
        where: { id: seller.id },
        data: { bankDetails: bankB },
      });
      await setPayoutStatus({
        payoutId: payout.id,
        status: "PROCESSING",
        actorId: actor.id,
      });
      const retry = await db.sellerPayout.findUniqueOrThrow({ where: { id: payout.id } });
      const snapshotB = retry.beneficiarySnapshot as {
        beneficiaryFingerprint: string;
        ibanCountry: string;
        ibanLast4: string;
      };
      expect(snapshotB).toMatchObject({ ibanCountry: "GB", ibanLast4: "5432" });
      expect(snapshotB.beneficiaryFingerprint).not.toBe(snapshotA.beneficiaryFingerprint);

      // A settings change while the transfer is in flight must not change the
      // beneficiary that the paid record proves was selected for this attempt.
      await db.sellerProfile.update({
        where: { id: seller.id },
        data: { bankDetails: bankA },
      });
      await setPayoutStatus({
        payoutId: payout.id,
        status: "PAID",
        actorId: actor.id,
        reference: `BANK-RETRY-${stamp}`,
      });
      const paid = await db.sellerPayout.findUniqueOrThrow({ where: { id: payout.id } });
      expect(paid.beneficiarySnapshot).toEqual(retry.beneficiarySnapshot);
      expect(paid.beneficiarySnapshot).toMatchObject({ ibanCountry: "GB", ibanLast4: "5432" });
    } finally {
      await db.auditLog.deleteMany({ where: { entityType: "SellerPayout", entityId: payout.id } });
      await db.sellerPayout.delete({ where: { id: payout.id } });
      await db.sellerProfile.delete({ where: { id: seller.id } });
      await db.user.deleteMany({ where: { id: { in: [actor.id, owner.id] } } });
    }
  });

  it("linearizes governed placement against a concurrent policy mutation", async () => {
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    const requester = await db.user.create({
      data: {
        email: `po-requester-${stamp}@example.test`,
        firstName: "PO",
        lastName: "Requester",
        role: "COMPANY_BUYER",
        status: "ACTIVE",
      },
    });
    const sellerOwner = await db.user.create({
      data: {
        email: `po-seller-${stamp}@example.test`,
        firstName: "PO",
        lastName: "Seller",
        role: "SELLER_OWNER",
        status: "ACTIVE",
      },
    });
    const seller = await db.sellerProfile.create({
      data: {
        userId: sellerOwner.id,
        businessNameEn: `PO Seller ${stamp}`,
        crNumber: `PO-S-${stamp}`,
        type: "DISTRIBUTOR",
        country: "AE",
        city: "Dubai",
        status: "ACTIVE",
      },
    });
    const company = await db.company.create({
      data: {
        nameEn: `PO Company ${stamp}`,
        industry: "OTHER",
        size: "SMALL",
        country: "AE",
        city: "Dubai",
        status: "ACTIVE",
        members: { create: { userId: requester.id, role: "COMPANY_BUYER", isActive: true } },
      },
    });
    const category = await db.category.create({
      data: { nameEn: `PO ${stamp}`, nameAr: "PO", slug: `po-${stamp}` },
    });
    const product = await db.product.create({
      data: {
        sellerId: seller.id,
        categoryId: category.id,
        sku: `PO-P-${stamp}`,
        slug: `po-product-${stamp}`,
        nameEn: "Governed product",
        nameAr: "Governed product",
        status: "ACTIVE",
        isB2BEnabled: true,
        prices: { create: { type: "B2B", currency: "AED", price: 100, vatRate: 5 } },
      },
    });
    const warehouse = await db.warehouse.create({
      data: {
        sellerId: seller.id,
        nameEn: `PO warehouse ${stamp}`,
        type: "SELLER",
        country: "AE",
        city: "Dubai",
      },
    });
    const location = await db.inventoryLocation.create({
      data: { warehouseId: warehouse.id, code: `PO-${stamp}` },
    });
    await db.inventoryStock.create({
      data: { productId: product.id, variantId: null, locationId: location.id, qty: 10 },
    });
    const po = await createGovernedPurchaseOrder({
      companyId: company.id,
      requesterId: requester.id,
      currency: "AED",
      items: [{ productId: product.id, quantity: 1 }],
    });
    const crashPo = await createGovernedPurchaseOrder({
      companyId: company.id,
      requesterId: requester.id,
      currency: "AED",
      items: [{ productId: product.id, quantity: 1 }],
    });
    try {
      expect(po.status).toBe("APPROVED");
      // Simulate process death immediately after the durable placement claim.
      await db.purchaseOrder.update({ where: { id: crashPo.id }, data: { status: "PLACING" } });
      const recovered = await placeGovernedPurchaseOrder({
        purchaseOrderId: crashPo.id,
        companyId: company.id,
        actorId: requester.id,
      });
      expect(recovered.purchaseOrderId).toBe(crashPo.id);
      await expect(
        db.purchaseOrder.findUnique({ where: { id: crashPo.id } }),
      ).resolves.toMatchObject({ status: "ORDERED" });
      await Promise.allSettled([
        placeGovernedPurchaseOrder({
          purchaseOrderId: po.id,
          companyId: company.id,
          actorId: requester.id,
        }),
        createGovernedApprovalPolicy({
          companyId: company.id,
          actorId: requester.id,
          name: `Concurrent ${stamp}`,
          thresholdAmount: 1,
          currency: "AED",
          approverRole: "COMPANY_APPROVER",
        }),
      ]);
      const [finalPO, linkedOrder] = await Promise.all([
        db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } }),
        db.order.findFirst({ where: { purchaseOrderId: po.id } }),
      ]);
      expect(
        linkedOrder ? finalPO.status === "ORDERED" : finalPO.status === "PENDING_APPROVAL",
      ).toBe(true);
      expect(finalPO.status === "PENDING_APPROVAL" && linkedOrder !== null).toBe(false);
    } finally {
      await db.auditLog.deleteMany({
        where: { OR: [{ entityId: { in: [po.id, crashPo.id] } }, { actorId: requester.id }] },
      });
      await db.order.deleteMany({ where: { purchaseOrderId: { in: [po.id, crashPo.id] } } });
      await db.purchaseOrder.deleteMany({ where: { id: { in: [po.id, crashPo.id] } } });
      await db.approvalPolicy.deleteMany({ where: { companyId: company.id } });
      await db.companyMember.deleteMany({ where: { companyId: company.id } });
      await db.inventoryStock.deleteMany({ where: { productId: product.id } });
      await db.inventoryLocation.deleteMany({ where: { warehouseId: warehouse.id } });
      await db.warehouse.delete({ where: { id: warehouse.id } });
      await db.product.delete({ where: { id: product.id } });
      await db.category.delete({ where: { id: category.id } });
      await db.company.delete({ where: { id: company.id } });
      await db.sellerProfile.delete({ where: { id: seller.id } });
      await db.user.deleteMany({ where: { id: { in: [requester.id, sellerOwner.id] } } });
    }
  });
});
