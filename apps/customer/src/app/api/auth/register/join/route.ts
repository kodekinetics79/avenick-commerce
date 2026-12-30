import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { CompanyStatus, db, releaseUnacceptedInvite } from "@avenick/database";
import { RegisterJoinSchema, TERMS_VERSION } from "@avenick/types";
import { checkRateLimit, clientIpFrom, RATE_LIMITS, readJsonBodyResult } from "@avenick/auth/rate-limit";
import { log } from "@avenick/observability";
import { domainMatchesCompany, emailDomainOf } from "@avenick/utils";
import { selfOrigin } from "@avenick/utils/portal-config";
import {
  mailDeliveryConfigured,
  sendAlreadyRegisteredNotice,
  sendJoinVerificationEmail,
} from "@/lib/email";
import { mintEmailVerificationToken } from "@/lib/email-verification";
import { resolvePasswordResetSecret } from "@/lib/password-reset";

// node:crypto (token signing) and bcrypt have no edge build; pin the runtime
// so a future default change cannot silently move this handler.
export const runtime = "nodejs";

const PATH = "/api/auth/register/join";

/** The page that consumes the confirmation link this route sends. */
const VERIFY_PAGE_PATH = "/auth/confirm-email";

/**
 * The one answer for every successful application, and for every branch that
 * must be indistinguishable from one.
 *
 * It promises exactly two things, both of which are true in every branch that
 * returns it: a mail may have been sent, and no access has been granted. It
 * does NOT say "we have created your account", because in the
 * already-registered branch nothing was created.
 */
const NEUTRAL_OUTCOME = {
  success: true,
  message:
    "If that company can accept an application from this address, a confirmation email is on its way. Confirm it, and an administrator at the company decides the rest.",
} as const;

/**
 * Something for the branches that send no mail to spend, so the response time
 * is not the oracle the response body refuses to be. Mirrors the password-reset
 * request route: bcrypt at cost 12 is roughly what the outbound provider call
 * costs the branch that does send.
 */
async function spendAsIfSending(): Promise<void> {
  await bcrypt.hash("company-join-timing-equaliser", 12);
}

/** The one answer for every address-independent precondition that failed. */
function unavailable() {
  return NextResponse.json(
    {
      success: false,
      error: "Applications to join a company are not available from this environment.",
    },
    { status: 500 },
  );
}

export async function POST(req: NextRequest) {
  try {
    // Misconfiguration is checked BEFORE anything depends on the input, so a
    // 500 here is the same for every caller and says nothing about companies or
    // addresses. All three are loud on purpose: an application whose
    // confirmation mail can never be sent, or whose token can never be signed,
    // is an account stuck at PENDING_EMAIL_VERIFICATION forever with a cheerful
    // "check your email" on screen.
    if (!resolvePasswordResetSecret()) {
      log.error(
        "register.join refused: no signing secret (AUTH_SECRET or NEXTAUTH_SECRET)",
        undefined,
        { path: PATH },
      );
      return unavailable();
    }
    const origin = selfOrigin("customer");
    if (!origin) {
      log.error("register.join refused: customer portal origin is not configured", undefined, {
        path: PATH,
      });
      return unavailable();
    }
    const mail = mailDeliveryConfigured();
    if (!mail.ok) {
      log.error("register.join refused: this deployment cannot send mail", undefined, {
        path: PATH,
        reason: mail.reason,
      });
      return unavailable();
    }

    // Tighter than plain registration on purpose: this route takes a commercial
    // registration number and reveals whether a company is registered under it,
    // so an unthrottled version is a way to walk the public CR registry against
    // this platform's customer list.
    const rl = await checkRateLimit(RATE_LIMITS.companyJoinRequest, clientIpFrom(req.headers));
    if (!rl.ok) {
      return NextResponse.json(
        { success: false, error: "Too many attempts. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(Math.ceil((rl.resetAt - Date.now()) / 1000)) },
        },
      );
    }

    const bodyResult = await readJsonBodyResult(req, { maxBytes: 32 * 1024, maxArrayItems: 50, maxTotalNodes: 500 });
    if (!bodyResult.ok) {
      return NextResponse.json({ success: false, error: bodyResult.error }, { status: bodyResult.status });
    }
    const body: unknown = bodyResult.data;
    const parsed = RegisterJoinSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message ?? "Invalid input" },
        { status: 400 },
      );
    }
    const {
      crNumber,
      country,
      firstName,
      lastName,
      email,
      phone,
      password,
      requestedRole,
      department,
      language,
    } = parsed.data;

    const normalisedEmail = email.trim().toLowerCase();
    const crn = crNumber.trim();
    const domain = emailDomainOf(normalisedEmail);

    // (country, crNumber), NOT crNumber alone.
    //
    // A commercial registration number is issued by ONE national registry and
    // says nothing about the other five markets — the schema carries
    // @@unique([country, crNumber]) for exactly that reason. Looking up by the
    // number alone would hand a Saudi applicant to whichever company happened to
    // hold the same string in Bahrain, and the domain gate below would then be
    // checked against the WRONG company's domains. This is the same correction
    // /api/auth/register/business already carries; the applicant states their
    // country on the form for the same reason the registration form asks.
    const company = await db.company.findUnique({
      where: { country_crNumber: { country, crNumber: crn } },
      select: { id: true, nameEn: true, status: true, emailDomains: true },
    });

    // Answered truthfully, exactly as the business registration route answers
    // the mirror-image question. A CR number is a public registry identifier and
    // the applicant is holding it; "no company here" is what they need to hear,
    // and inventing a neutral success would send them away believing an email
    // was coming that never will.
    if (!company) {
      return NextResponse.json(
        {
          success: false,
          code: "cr-not-registered",
          error:
            "No company is registered with that commercial registration number. Check the number, or register the company instead.",
        },
        { status: 404 },
      );
    }

    if (company.status === CompanyStatus.SUSPENDED) {
      return NextResponse.json(
        {
          success: false,
          code: "company-suspended",
          error: "That company account is suspended and cannot take on new members.",
        },
        { status: 403 },
      );
    }

    // The two ways the domain gate says no are NOT the same sentence, because
    // the two situations have different remedies. "Your address is at the wrong
    // domain" is fixed by using your work address. "This company has no
    // recognised domain" cannot be fixed by the applicant at all, and telling
    // them to check their address would send them round a loop forever — the
    // only thing that works is an invitation from inside.
    if (company.emailDomains.length === 0) {
      return NextResponse.json(
        {
          success: false,
          code: "company-has-no-domain",
          error:
            "That company has not registered an email domain, so it can only add members by invitation. Ask an administrator there to invite you.",
        },
        { status: 403 },
      );
    }
    if (!domain || !domainMatchesCompany(normalisedEmail, company.emailDomains)) {
      return NextResponse.json(
        {
          success: false,
          code: "domain-mismatch",
          error: `That email address is not at a domain registered to this company. Apply with your work address (${company.emailDomains.map((d) => `@${d}`).join(", ")}).`,
          fieldErrors: { email: "Use your work email address at this company." },
        },
        { status: 403 },
      );
    }

    // The one sender of the link, for a new application and a repeated one.
    const postConfirmation = async (userId: string, recipientFirstName: string) => {
      const token = mintEmailVerificationToken(userId);
      const verifyUrl = `${origin}${VERIFY_PAGE_PATH}?token=${encodeURIComponent(token)}`;
      const outcome = await sendJoinVerificationEmail({
        to: normalisedEmail,
        companyName: company.nameEn,
        verifyUrl,
        firstName: recipientFirstName,
      });
      // Configuration was proven at the top, so a miss here is the provider
      // refusing, and the mail layer has already logged which. The row exists
      // either way and applying again with the same password posts another
      // link; what must not happen is a different SHAPE of answer, which would
      // reopen the oracle the neutral branch below exists to close.
      if (!outcome.sent) {
        log.error(
          "register.join: application waiting but confirmation mail was not sent",
          undefined,
          { path: PATH, userId, reason: outcome.reason },
        );
      }
    };

    // An address that already has an account is NOT confirmed here. The 409
    // this route could return would be a free membership oracle for anyone who
    // knows a company's CR and can guess at its staff directory — which is
    // exactly the population this endpoint is reachable by. The address's real
    // owner is told out of band instead, which also tells them somebody tried.
    const existingUser = await db.user.findUnique({
      where: { email: normalisedEmail },
      select: {
        id: true,
        passwordHash: true,
        status: true,
        deletedAt: true,
        firstName: true,
        companyJoinRequest: { select: { companyId: true, status: true } },
      },
    });

    // Exactly one bcrypt operation on every path, so the branches below cost
    // the same (see the consumer route).
    let passwordHash = "";
    let passwordMatches = false;
    if (existingUser?.passwordHash) {
      passwordMatches = await bcrypt.compare(password, existingUser.passwordHash);
    } else {
      passwordHash = await bcrypt.hash(password, 12);
    }

    // A row with no password may be an invitation nobody accepted; the
    // transaction below decides that. A row with one is a real account.
    if (existingUser?.passwordHash) {
      // A lost or expired confirmation mail would otherwise strand the address.
      // Post the link again, but only to an application for THIS company that is
      // still waiting on it, and only for someone who knows its password. The
      // account itself is never written: this route is public, and storing the
      // submitted password would hand the account to whoever typed it.
      const awaitingConfirmation =
        passwordMatches &&
        !existingUser.deletedAt &&
        existingUser.status === "PENDING" &&
        existingUser.companyJoinRequest?.status === "PENDING_EMAIL_VERIFICATION" &&
        existingUser.companyJoinRequest.companyId === company.id;
      if (awaitingConfirmation) {
        await postConfirmation(existingUser.id, existingUser.firstName);
      } else {
        log.info("register.join: address already registered", { path: PATH });
        await sendAlreadyRegisteredNotice({ to: normalisedEmail, source: "business" });
      }
      return NextResponse.json(NEUTRAL_OUTCOME);
    }

    // The user and the application are created together and neither is a
    // membership. The account is PENDING and holds no CompanyMember row, so
    // getB2BContext returns null for it and sign-in refuses it outright: until
    // an administrator approves, this person can see nothing of the company
    // whose CR they typed.
    const created = await db.$transaction(async (tx) => {
      // An invitation nobody accepted does not hold the address, unless it came
      // from this company: that invitee already holds its link.
      if (existingUser && !(await releaseUnacceptedInvite(tx, normalisedEmail, company.id))) return null;

      const user = await tx.user.create({
        data: {
          email: normalisedEmail,
          passwordHash,
          firstName,
          lastName,
          phone: phone ?? null,
          // Personal identity stays consumer-grade. The requested business
          // authority is only a proposal on CompanyJoinRequest; an admin's
          // eventual CompanyMember decision is the scoped source of truth.
          role: "CONSUMER",
          status: "PENDING",
          language,
          termsVersion: TERMS_VERSION,
          termsAcceptedAt: new Date(),
        },
        select: { id: true },
      });

      await tx.companyJoinRequest.create({
        data: {
          companyId: company.id,
          userId: user.id,
          status: "PENDING_EMAIL_VERIFICATION",
          requestedRole,
          department: department ?? null,
          emailDomain: domain,
        },
      });

      return user;
    });

    if (!created) {
      log.info("register.join: address already registered", { path: PATH });
      await sendAlreadyRegisteredNotice({ to: normalisedEmail, source: "business" });
      return NextResponse.json(NEUTRAL_OUTCOME);
    }

    await postConfirmation(created.id, firstName);
    return NextResponse.json(NEUTRAL_OUTCOME);
  } catch (e) {
    // Two applications for the same new address racing past the existence check
    // must answer exactly like the pre-check branch, or the race is the oracle.
    if (e && typeof e === "object" && "code" in e && (e as { code?: string }).code === "P2002") {
      await spendAsIfSending();
      return NextResponse.json(NEUTRAL_OUTCOME);
    }
    log.error("register.join failed", e, { path: PATH });
    return NextResponse.json(
      { success: false, error: "Could not submit the application" },
      { status: 500 },
    );
  }
}
