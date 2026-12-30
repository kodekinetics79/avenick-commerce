/**
 * The ZATCA API client against a fake fetch: the request of each endpoint and
 * how every kind of answer is read. Nothing here reaches a network.
 */
import { describe, expect, it } from "vitest";
import { ZatcaClient, type ZatcaVerdict } from "../zatca/api";

const BASE = {
  SANDBOX: "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
  SIMULATION: "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
  PRODUCTION: "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
} as const;

const credential = { token: "dG9rZW4=", secret: "not-a-real-secret" };
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
/** As much of a document as names it: the extensions come first and have an ID of their own. */
const invoiceXml = (number: string, uuid: string, note: string) =>
  "<Invoice><ext:UBLExtensions><ext:UBLExtension><cbc:ID>urn:example:signature</cbc:ID></ext:UBLExtension></ext:UBLExtensions>" +
  `<cbc:ProfileID>reporting:1.0</cbc:ProfileID><cbc:ID>${number}</cbc:ID><cbc:UUID>${uuid}</cbc:UUID><cbc:Note>${note}</cbc:Note></Invoice>`;
const submission = { invoiceHash: "aGFzaA==", uuid: UUID, xml: invoiceXml("INV-1", UUID, "تجربة") };
const CLEARED_XML = invoiceXml("INV-1", UUID, "cleared");
const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

type Call = { url: string; init: RequestInit & { headers: Record<string, string> } };

function fake(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: Call[] = [];
  const fetcher = (async (url: unknown, init: unknown) => {
    calls.push({ url: String(url), init: init as Call["init"] });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers });
  }) as typeof fetch;
  return { calls, fetcher };
}

const results = (status: "PASS" | "WARNING" | "ERROR", warnings: unknown[] = [], errors: unknown[] = []) => ({
  infoMessages: [],
  warningMessages: warnings,
  errorMessages: errors,
  status,
});

const csidBody = {
  requestID: 1234567890123,
  dispositionMessage: "ISSUED",
  binarySecurityToken: base64("Q0VSVElGSUNBVEU="),
  secret: "the-secret",
};

function expectCommonHeaders(call: Call) {
  expect(call.init.method).toBe("POST");
  expect(call.init.redirect).toBe("manual");
  expect(call.init.signal).toBeInstanceOf(AbortSignal);
  expect(call.init.headers).toMatchObject({
    "Accept-Version": "V2",
    "Accept-Language": "en",
    Accept: "application/json",
    "Content-Type": "application/json",
  });
}

const basic = `Basic ${base64(`${credential.token}:${credential.secret}`)}`;
const sent = (call: Call) => JSON.parse(String(call.init.body)) as Record<string, string>;

describe("requests", () => {
  it("asks for a compliance CSID with the OTP and the CSR, and no credential", async () => {
    const { calls, fetcher } = fake(200, csidBody);
    const pem = "-----BEGIN CERTIFICATE REQUEST-----\nAAAA\n-----END CERTIFICATE REQUEST-----\n";
    const result = await new ZatcaClient("SIMULATION", fetcher).requestComplianceCsid({ csr: pem, otp: "123345" });

    expect(calls[0]!.url).toBe(`${BASE.SIMULATION}/compliance`);
    expectCommonHeaders(calls[0]!);
    expect(calls[0]!.init.headers.OTP).toBe("123345");
    expect(calls[0]!.init.headers.Authorization).toBeUndefined();
    expect(sent(calls[0]!)).toEqual({ csr: base64(pem) });
    expect(result).toEqual({
      ok: true,
      csid: {
        requestId: "1234567890123",
        token: csidBody.binarySecurityToken,
        secret: "the-secret",
        certificate: "Q0VSVElGSUNBVEU=",
      },
    });
  });

  it("keeps a request id too large for a number exactly", async () => {
    const text = JSON.stringify(csidBody).replace("1234567890123", "12345678901234567890");
    const { fetcher } = fake(200, text);
    const result = await new ZatcaClient("SANDBOX", fetcher).requestComplianceCsid({ csr: "x", otp: "123345" });
    expect(result).toMatchObject({ ok: true, csid: { requestId: "12345678901234567890" } });
  });

  it("asks for a production CSID with the compliance credential", async () => {
    const { calls, fetcher } = fake(200, csidBody);
    await new ZatcaClient("PRODUCTION", fetcher).requestProductionCsid(credential, "1234567890123");

    expect(calls[0]!.url).toBe(`${BASE.PRODUCTION}/production/csids`);
    expectCommonHeaders(calls[0]!);
    expect(calls[0]!.init.headers.Authorization).toBe(basic);
    expect(sent(calls[0]!)).toEqual({ compliance_request_id: "1234567890123" });
  });

  it.each([
    ["checkCompliance", "/compliance/invoices", undefined],
    ["clearance", "/invoices/clearance/single", "1"],
    ["reporting", "/invoices/reporting/single", "0"],
  ] as const)("%s posts the hash, uuid and base64 XML to %s", async (method, path, clearanceStatus) => {
    const { calls, fetcher } = fake(200, {});
    await new ZatcaClient("SANDBOX", fetcher)[method](credential, submission);

    expect(calls[0]!.url).toBe(`${BASE.SANDBOX}${path}`);
    expectCommonHeaders(calls[0]!);
    expect(calls[0]!.init.headers.Authorization).toBe(basic);
    expect(calls[0]!.init.headers["Clearance-Status"]).toBe(clearanceStatus);
    expect(calls[0]!.init.headers.OTP).toBeUndefined();
    expect(sent(calls[0]!)).toEqual({
      invoiceHash: submission.invoiceHash,
      uuid: submission.uuid,
      invoice: base64(submission.xml),
    });
  });

  it("refuses an environment it does not know", () => {
    expect(() => new ZatcaClient("LIVE" as never)).toThrow(/environment/i);
  });
});

async function answer(
  method: "clearance" | "reporting" | "checkCompliance",
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<ZatcaVerdict> {
  const { fetcher } = fake(status, body, headers);
  return new ZatcaClient("SIMULATION", fetcher)[method](credential, submission);
}

const reported = { validationResults: results("PASS"), reportingStatus: "REPORTED", clearanceStatus: null };
const cleared = {
  validationResults: results("PASS"),
  reportingStatus: null,
  clearanceStatus: "CLEARED",
  clearedInvoice: base64(CLEARED_XML),
};

describe("verdicts", () => {
  it("accepts a reported and a cleared document", async () => {
    expect(await answer("reporting", 200, reported)).toEqual({
      outcome: "accepted",
      httpStatus: 200,
      warnings: [],
      errors: [],
    });
    expect(await answer("clearance", 200, cleared)).toEqual({
      outcome: "accepted",
      httpStatus: 200,
      warnings: [],
      errors: [],
      clearedXml: CLEARED_XML,
    });
  });

  it("accepts a 202 with its warnings", async () => {
    const warning = { code: "BR-KSA-98", message: "Report it sooner", type: "WARNING" };
    const body = { ...reported, validationResults: results("WARNING", [warning]) };
    expect(await answer("reporting", 202, body)).toMatchObject({
      outcome: "accepted",
      httpStatus: 202,
      warnings: [{ code: "BR-KSA-98", message: "Report it sooner" }],
    });
  });

  it.each([
    ["reporting", { ...reported, reportingStatus: null }],
    ["reporting", { ...cleared }],
    ["clearance", { ...reported }],
    ["clearance", { ...cleared, clearedInvoice: undefined }],
  ] as const)("does not count a 200 without its own status or cleared invoice as accepted by %s", async (method, body) => {
    expect(await answer(method, 200, body)).toMatchObject({ outcome: "retry" });
  });

  it.each([
    ["reporting", { validationResults: results("ERROR"), reportingStatus: "NOT_REPORTED" }],
    ["clearance", { validationResults: results("ERROR"), clearanceStatus: "NOT_CLEARED" }],
  ] as const)("reads an explicit refusal in a 200 from %s as rejected", async (method, body) => {
    expect(await answer(method, 200, body)).toMatchObject({ outcome: "rejected" });
  });

  it("tells the caller to report a document when clearance is switched off", async () => {
    const verdict = await answer("clearance", 303, "", { location: "https://example.test/elsewhere" });
    expect(verdict).toMatchObject({ outcome: "use_reporting", httpStatus: 303 });
    expect(await answer("reporting", 303, "")).toMatchObject({ outcome: "retry" });
  });

  it("reads a 400 with a JSON body as rejected, with its codes", async () => {
    const error = { code: "BR-KSA-37", message: "Wrong building number" };
    const body = { validationResults: results("ERROR", [], [error]), reportingStatus: "NOT_REPORTED" };
    expect(await answer("reporting", 400, body)).toMatchObject({ outcome: "rejected", httpStatus: 400, errors: [error] });
  });

  it.each([
    [{ code: "Missing-OTP", message: "OTP is missing" }],
    [{ errors: [{ code: "Missing-OTP", message: "OTP is missing" }] }],
  ])("reads the error shape %j", async (body) => {
    expect(await answer("clearance", 400, body)).toMatchObject({
      outcome: "rejected",
      errors: [{ code: "Missing-OTP", message: "OTP is missing" }],
    });
  });

  it.each([401, 403])("reads %i as a credential problem", async (status) => {
    expect(await answer("reporting", status, "Unauthorized")).toMatchObject({ outcome: "auth", httpStatus: status });
  });

  it("accepts a 409 from reporting as already reported, unless it names another hash", async () => {
    expect(await answer("reporting", 409, {})).toMatchObject({ outcome: "accepted", httpStatus: 409 });
    expect(await answer("reporting", 409, { invoiceHash: submission.invoiceHash })).toMatchObject({
      outcome: "accepted",
    });
    expect(await answer("reporting", 409, { invoiceHash: "b3RoZXI=" })).toMatchObject({ outcome: "retry" });
    expect(await answer("clearance", 409, {})).toMatchObject({ outcome: "retry" });
  });

  it("accepts a 208 from clearance with the originally cleared invoice", async () => {
    expect(await answer("clearance", 208, { clearedInvoice: base64(CLEARED_XML) })).toMatchObject({
      outcome: "accepted",
      httpStatus: 208,
      clearedXml: CLEARED_XML,
    });
    expect(await answer("clearance", 208, {})).toMatchObject({ outcome: "retry" });
  });

  it.each([
    ["another UUID", invoiceXml("INV-1", "7c9e6679-7425-40de-944b-e07fc1f90ae7", "cleared")],
    ["another number", invoiceXml("INV-2", UUID, "cleared")],
    ["no number or UUID", "<Invoice>cleared</Invoice>"],
  ])("does not take a cleared copy with %s", async (_label, copy) => {
    for (const status of [200, 208]) {
      const verdict = await answer("clearance", status, { ...cleared, clearedInvoice: base64(copy) });
      expect(verdict).toMatchObject({ outcome: "mismatch", errors: [{ code: "CLEARED_COPY_MISMATCH" }] });
      expect(verdict.clearedXml).toBeUndefined();
    }
  });

  it("reads an answer of a couple of MB, and gives up on a much larger one", async () => {
    const large = (megabytes: number) => ({ ...reported, padding: "x".repeat(megabytes * 1024 * 1024) });
    expect(await answer("reporting", 200, large(2))).toMatchObject({ outcome: "accepted" });
    expect(await answer("reporting", 200, large(9))).toMatchObject({ outcome: "retry", httpStatus: null });
  });

  it.each([400, 404, 429, 500, 502, 503, 504])("retries a %i without a JSON body", async (status) => {
    const verdict = await answer("reporting", status, "<html>Gateway</html>");
    expect(verdict).toMatchObject({ outcome: "retry", httpStatus: status });
    expect(JSON.stringify(verdict)).not.toContain("<html>");
  });

  it.each([429, 500, 503])("retries a %i with a JSON body", async (status) => {
    expect(await answer("clearance", status, { code: "Busy", message: "Try later" })).toMatchObject({
      outcome: "retry",
      errors: [{ code: "Busy", message: "Try later" }],
    });
  });

  it("retries an unreadable 200", async () => {
    expect(await answer("reporting", 200, "OK")).toMatchObject({ outcome: "retry", httpStatus: 200 });
  });

  it("honours Retry-After in seconds and as a date", async () => {
    expect(await answer("reporting", 429, "", { "retry-after": "120" })).toMatchObject({ retryAfterSeconds: 120 });
    const at = new Date(Date.now() + 3600_000).toUTCString();
    const { retryAfterSeconds } = await answer("reporting", 503, "", { "retry-after": at });
    expect(retryAfterSeconds).toBeGreaterThan(3500);
    expect(retryAfterSeconds).toBeLessThanOrEqual(3600);
  });

  it("turns a network failure into a retry with no status", async () => {
    const fetcher = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const client = new ZatcaClient("SIMULATION", fetcher);
    expect(await client.reporting(credential, submission)).toMatchObject({ outcome: "retry", httpStatus: null });
    expect(await client.requestComplianceCsid({ csr: "x", otp: "123345" })).toMatchObject({
      ok: false,
      verdict: { outcome: "retry" },
    });
  });

  it("passes a compliance check on PASS or WARNING and fails it on any error", async () => {
    expect(await answer("checkCompliance", 200, { validationResults: results("PASS") })).toMatchObject({
      outcome: "accepted",
    });
    expect(await answer("checkCompliance", 202, { validationResults: results("WARNING") })).toMatchObject({
      outcome: "accepted",
    });
    const error = { code: "BR-01", message: "Bad" };
    expect(await answer("checkCompliance", 200, { validationResults: results("ERROR", [], [error]) })).toMatchObject({
      outcome: "rejected",
      errors: [error],
    });
    expect(await answer("checkCompliance", 200, { validationResults: results("PASS", [], [error]) })).toMatchObject({
      outcome: "rejected",
    });
    expect(await answer("checkCompliance", 200, {})).toMatchObject({ outcome: "retry" });
  });

  it("refuses a CSID answer that does not issue one", async () => {
    for (const body of [{ ...csidBody, dispositionMessage: "REJECTED" }, { ...csidBody, secret: undefined }, "OK"]) {
      const { fetcher } = fake(200, body);
      expect(await new ZatcaClient("SIMULATION", fetcher).requestProductionCsid(credential, "1")).toMatchObject({
        ok: false,
      });
    }
  });

  it("never repeats the OTP or the credential in a message", async () => {
    const echoed = { code: "Invalid-OTP", message: `OTP 987654 and ${credential.secret} ${credential.token} refused` };
    const { fetcher } = fake(400, { errors: [echoed] });
    const client = new ZatcaClient("SIMULATION", fetcher);
    const otp = await client.requestComplianceCsid({ csr: "x", otp: "987654" });
    expect(JSON.stringify(otp)).not.toContain("987654");
    const verdict = await client.reporting(credential, submission);
    expect(JSON.stringify(verdict)).not.toContain(credential.secret);
    expect(JSON.stringify(verdict)).not.toContain(credential.token);
  });

  it("removes the encoded credential from a message that echoes the header", async () => {
    const echoed = { validationResults: results("ERROR", [], [{ code: "BR-01", message: `Header was ${basic}` }]) };
    const verdict = await new ZatcaClient("SIMULATION", fake(400, echoed).fetcher).reporting(credential, submission);
    expect(verdict.errors).toEqual([{ code: "BR-01", message: "Header was Basic [removed]" }]);
    const csid = await new ZatcaClient("SIMULATION", fake(400, { errors: [`Header was ${basic}`] }).fetcher)
      .requestProductionCsid(credential, "1");
    expect(JSON.stringify(csid)).not.toContain(basic.slice(6));
  });
});

it("gives up after the timeout it was given", async () => {
  const hanging = ((_url: unknown, init: RequestInit) =>
    new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
  const verdict = await new ZatcaClient("SIMULATION", hanging, 20).reporting(credential, submission);
  expect(verdict).toMatchObject({ outcome: "retry", httpStatus: null });
}, 2_000);
