/**
 * The ZATCA (Fatoora) API: one call per endpoint, and every answer reduced to a
 * verdict. It keeps nothing and logs nothing, and it removes the OTP and the
 * credential from any message the authority sends back.
 *
 * Only a 200 or 202 carrying the expected status, and a 400 with a JSON body,
 * say anything about a document. Everything else leaves its outcome unknown, so
 * the same signed bytes are sent again. A clearance whose cleared copy does not
 * name itself as the invoice sent is neither: a person has to look at it.
 */
import type { ZatcaEnvironmentName } from "./csr";

export const ZATCA_BASE_URLS: Record<ZatcaEnvironmentName, string> = {
  SANDBOX: "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
  SIMULATION: "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
  PRODUCTION: "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
};

export type ZatcaMessage = { code: string; message: string };

export type ZatcaVerdict = {
  outcome: "accepted" | "rejected" | "retry" | "auth" | "use_reporting" | "mismatch";
  httpStatus: number | null;
  warnings: ZatcaMessage[];
  errors: ZatcaMessage[];
  clearedXml?: string;
  retryAfterSeconds?: number;
};

/** A CSID: the binary security token and its secret. */
export type ZatcaCredential = { token: string; secret: string };

export type ZatcaSubmission = { invoiceHash: string; uuid: string; xml: string };

export type ZatcaCsid = ZatcaCredential & {
  requestId: string;
  /** Base64 DER, as it goes into the signed document. */
  certificate: string;
};

export type ZatcaCsidResult = { ok: true; csid: ZatcaCsid } | { ok: false; verdict: ZatcaVerdict };

type Call = "csid" | "compliance" | "clearance" | "reporting";
type Json = Record<string, unknown>;

/** Per call, unless the caller allows less. */
export const ZATCA_TIMEOUT_MS = 30_000;
const MAX_MESSAGES = 50;
const MAX_RETRY_AFTER_SECONDS = 86_400;
/** Far more than an answer with a cleared invoice in it runs to. */
const MAX_ANSWER_BYTES = 5 * 1024 * 1024;

export class ZatcaClient {
  private readonly baseUrl: string;

  constructor(
    environment: ZatcaEnvironmentName,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
    private readonly timeoutMs = ZATCA_TIMEOUT_MS,
  ) {
    const baseUrl = ZATCA_BASE_URLS[environment];
    if (!baseUrl) throw new Error("Unknown ZATCA environment");
    this.baseUrl = baseUrl;
  }

  /** `csr` is the PEM text; `otp` comes from the taxpayer's Fatoora portal and is used once. */
  requestComplianceCsid(input: { csr: string; otp: string }): Promise<ZatcaCsidResult> {
    return this.csid("/compliance", { OTP: input.otp }, { csr: base64(input.csr) }, [input.otp]);
  }

  requestProductionCsid(compliance: ZatcaCredential, complianceRequestId: string): Promise<ZatcaCsidResult> {
    return this.csid(
      "/production/csids",
      { Authorization: basic(compliance) },
      { compliance_request_id: complianceRequestId },
      secretsOf(compliance),
    );
  }

  checkCompliance(compliance: ZatcaCredential, document: ZatcaSubmission): Promise<ZatcaVerdict> {
    return this.submit("compliance", "/compliance/invoices", {}, compliance, document);
  }

  clearance(production: ZatcaCredential, document: ZatcaSubmission): Promise<ZatcaVerdict> {
    return this.submit("clearance", "/invoices/clearance/single", { "Clearance-Status": "1" }, production, document);
  }

  reporting(production: ZatcaCredential, document: ZatcaSubmission): Promise<ZatcaVerdict> {
    return this.submit("reporting", "/invoices/reporting/single", { "Clearance-Status": "0" }, production, document);
  }

  private async submit(
    call: Call,
    path: string,
    headers: Record<string, string>,
    credential: ZatcaCredential,
    document: ZatcaSubmission,
  ): Promise<ZatcaVerdict> {
    const answer = await this.post(
      path,
      { ...headers, Authorization: basic(credential) },
      { invoiceHash: document.invoiceHash, uuid: document.uuid, invoice: base64(document.xml) },
    );
    return verdict(call, answer, document, secretsOf(credential));
  }

  private async csid(
    path: string,
    headers: Record<string, string>,
    body: Json,
    secrets: string[],
  ): Promise<ZatcaCsidResult> {
    const answer = await this.post(path, headers, body);
    const { json, status, text } = answer;
    if (status === 200 && json && json.dispositionMessage === "ISSUED") {
      const token = string(json.binarySecurityToken);
      const secret = string(json.secret);
      const certificate = token && Buffer.from(token, "base64").toString("utf8").replace(/\s/g, "");
      // Read from the text: a request id can be longer than a number holds.
      const requestId = /"requestID"\s*:\s*"?([^",}\s]+)/.exec(text)?.[1];
      if (token && secret && requestId && certificate && /^[A-Za-z0-9+/]+={0,2}$/.test(certificate)) {
        return { ok: true, csid: { requestId, token, secret, certificate } };
      }
    }
    return { ok: false, verdict: verdict("csid", answer, undefined, secrets) };
  }

  private async post(path: string, headers: Record<string, string>, body: Json) {
    try {
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: {
          "Accept-Version": "V2",
          "Accept-Language": "en",
          Accept: "application/json",
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
        // A 303 means something here, and a credential never follows a redirect.
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await readText(response);
      return { status: response.status, text, json: asObject(text), retryAfter: response.headers.get("retry-after") };
    } catch {
      // No answer at all. The error is dropped: it could quote the request.
      return { status: null, text: "", json: null, retryAfter: null };
    }
  }
}

/** The body as text. It throws rather than keep reading an answer that runs past the limit. */
async function readText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel();
      throw new Error("The answer is too large");
    }
    chunks.push(part.value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** The number and UUID a document names itself by. The extensions, with IDs of their own, are set aside. */
function identity(xml: string): { number?: string; uuid?: string } {
  const body = xml.replace(/<((?:[\w.-]+:)?UBLExtensions)[\s>][\s\S]*?<\/\1>/g, "");
  const first = (name: string) => new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^<>]*)?>([^<]*)<`).exec(body)?.[1]?.trim();
  return { number: first("ID"), uuid: first("UUID")?.toLowerCase() };
}

/** Whether a cleared copy names itself as the document that was sent. */
function isCopyOf(copy: string, sent: ZatcaSubmission): boolean {
  const theirs = identity(copy);
  return !!theirs.number && theirs.number === identity(sent.xml).number && theirs.uuid === sent.uuid.toLowerCase();
}

const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const encoded = ({ token, secret }: ZatcaCredential) => base64(`${token}:${secret}`);
const basic = (credential: ZatcaCredential) => `Basic ${encoded(credential)}`;
/** Everything a request carried that an answer must not repeat, as it was sent and as it reads. */
const secretsOf = (credential: ZatcaCredential) => [encoded(credential), credential.secret, credential.token];
const string = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const object = (value: unknown): Json =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};

function asObject(text: string): Json | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/** The authority's words with every secret of the request taken out, and cut to a sane length. */
function clean(value: unknown, secrets: string[], limit: number): string {
  let text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  for (const secret of secrets) if (secret) text = text.split(secret).join("[removed]");
  return text.slice(0, limit);
}

function messages(value: unknown, secrets: string[]): ZatcaMessage[] {
  const list = Array.isArray(value) ? value : [];
  return list
    .slice(0, MAX_MESSAGES)
    .map((item) => ({
      code: clean(object(item).code, secrets, 100),
      message: clean(typeof item === "string" ? item : object(item).message, secrets, 1000),
    }))
    .filter((item) => item.code || item.message);
}

function retryAfterSeconds(header: string | null): number | undefined {
  if (!header?.trim()) return undefined;
  const seconds = /^\d+$/.test(header.trim())
    ? Number(header)
    : Math.round((Date.parse(header) - Date.now()) / 1000);
  return seconds > 0 ? Math.min(seconds, MAX_RETRY_AFTER_SECONDS) : undefined;
}

function decodeXml(value: unknown): string | undefined {
  const xml = string(value) && Buffer.from(value as string, "base64").toString("utf8");
  return xml && xml.trimStart().startsWith("<") ? xml : undefined;
}

function verdict(
  call: Call,
  answer: { status: number | null; json: Json | null; retryAfter: string | null },
  sent: ZatcaSubmission | undefined,
  secrets: string[],
): ZatcaVerdict {
  const { status, json } = answer;
  const results = object(json?.validationResults);
  const errors = [
    ...messages(results.errorMessages, secrets),
    ...messages(json?.errors, secrets),
    ...(json?.code || (json?.message && !json.validationResults) ? messages([json], secrets) : []),
  ];
  const retryAfter = retryAfterSeconds(answer.retryAfter);
  const as = (outcome: ZatcaVerdict["outcome"], clearedXml?: string): ZatcaVerdict => ({
    outcome,
    httpStatus: status,
    warnings: messages(results.warningMessages, secrets),
    errors,
    ...(clearedXml ? { clearedXml } : {}),
    ...(retryAfter && outcome === "retry" ? { retryAfterSeconds: retryAfter } : {}),
  });
  /** The cleared XML is the legal record: without it the document is asked for again, and another's is not taken. */
  const cleared = (value: unknown): ZatcaVerdict => {
    const xml = decodeXml(value);
    if (!xml) return as("retry");
    if (isCopyOf(xml, sent!)) return as("accepted", xml);
    const message = "The cleared copy returned is not of the document that was sent";
    return { ...as("mismatch"), errors: [{ code: "CLEARED_COPY_MISMATCH", message }, ...errors] };
  };

  if (status === 401 || status === 403) return as("auth");
  if (status === 400) return as(json ? "rejected" : "retry");
  if (call === "csid" || status === null) return as("retry");
  if (status === 303) return as(call === "clearance" ? "use_reporting" : "retry");
  if (call === "reporting" && status === 409) {
    // Already reported. If the answer names a hash, it has to be the one sent.
    const theirs = json?.invoiceHash ?? results.invoiceHash;
    return as(theirs === undefined || theirs === sent?.invoiceHash ? "accepted" : "retry");
  }
  if (call === "clearance" && status === 208) return cleared(json?.clearedInvoice);
  if ((status !== 200 && status !== 202) || !json) return as("retry");

  const statuses = [json.clearanceStatus, json.reportingStatus];
  const refused = results.status === "ERROR" || statuses.includes("NOT_CLEARED") || statuses.includes("NOT_REPORTED");
  if (call === "compliance") {
    if (refused || errors.length) return as("rejected");
    const passed =
      results.status === "PASS" || results.status === "WARNING" || statuses.includes("CLEARED") || statuses.includes("REPORTED");
    return as(passed ? "accepted" : "retry");
  }
  if (call === "reporting" && json.reportingStatus === "REPORTED") return as("accepted");
  if (call === "clearance" && json.clearanceStatus === "CLEARED") return cleared(json.clearedInvoice);
  return as(refused ? "rejected" : "retry");
}
