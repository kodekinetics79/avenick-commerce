/**
 * A deliberately small, Edge-compatible JSON body reader.
 *
 * `Request.json()` buffers an entire chunked body before callers can inspect
 * its size. That is unsafe for routes which then hand attacker-controlled
 * collections to a validator: the request may omit Content-Length entirely.
 * This reader enforces the actual streamed byte count, cancels as soon as the
 * cap is crossed, and only then decodes/parses JSON.
 */

export const DEFAULT_JSON_BODY_MAX_BYTES = 256 * 1024;
export const DEFAULT_JSON_MAX_ARRAY_ITEMS = 1_000;
export const DEFAULT_JSON_MAX_OBJECT_PROPERTIES = 1_000;
export const DEFAULT_JSON_MAX_TOTAL_NODES = 10_000;
export const DEFAULT_JSON_MAX_DEPTH = 32;

export class RequestBodyTooLargeError extends Error {
  readonly code = "REQUEST_BODY_TOO_LARGE";

  constructor() {
    super("Request body is too large");
    this.name = "RequestBodyTooLargeError";
  }
}

export class InvalidJsonBodyError extends Error {
  readonly code = "INVALID_JSON_BODY";

  constructor() {
    super("Invalid JSON body");
    this.name = "InvalidJsonBodyError";
  }
}

/**
 * The body is byte-bounded but still shaped to make a recursive schema emit an
 * attacker-controlled number of issues (for example, 80,000 invalid scalar
 * array items in less than 256 KiB). This is distinct from malformed JSON and
 * is rejected before any Zod schema sees the value.
 */
export class RequestBodyTooComplexError extends Error {
  readonly code = "REQUEST_BODY_TOO_COMPLEX";

  constructor() {
    super("Request body is too complex");
    this.name = "RequestBodyTooComplexError";
  }
}

export function requestBodyErrorStatus(error: unknown): 400 | 413 | null {
  if (error instanceof RequestBodyTooLargeError) return 413;
  if (error instanceof RequestBodyTooComplexError) return 413;
  if (error instanceof InvalidJsonBodyError) return 400;
  return null;
}

function assertJsonComplexity(
  root: unknown,
  limits: {
    maxArrayItems: number;
    maxObjectProperties: number;
    maxTotalNodes: number;
    maxDepth: number;
  },
) {
  const pending: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];
  let totalNodes = 0;

  while (pending.length > 0) {
    const current = pending.pop()!;
    totalNodes += 1;
    if (totalNodes > limits.maxTotalNodes || current.depth > limits.maxDepth) {
      throw new RequestBodyTooComplexError();
    }

    if (Array.isArray(current.value)) {
      if (current.value.length > limits.maxArrayItems) throw new RequestBodyTooComplexError();
      for (const item of current.value) pending.push({ value: item, depth: current.depth + 1 });
      continue;
    }

    if (current.value && typeof current.value === "object") {
      const values = Object.values(current.value as Record<string, unknown>);
      if (values.length > limits.maxObjectProperties) throw new RequestBodyTooComplexError();
      for (const value of values) pending.push({ value, depth: current.depth + 1 });
    }
  }
}

export async function readJsonBodyLimited(
  request: Request,
  options: {
    maxBytes?: number;
    maxArrayItems?: number;
    maxObjectProperties?: number;
    maxTotalNodes?: number;
    maxDepth?: number;
  } = {},
): Promise<unknown> {
  const maxBytes = options.maxBytes ?? DEFAULT_JSON_BODY_MAX_BYTES;
  const limits = {
    maxArrayItems: options.maxArrayItems ?? DEFAULT_JSON_MAX_ARRAY_ITEMS,
    maxObjectProperties: options.maxObjectProperties ?? DEFAULT_JSON_MAX_OBJECT_PROPERTIES,
    maxTotalNodes: options.maxTotalNodes ?? DEFAULT_JSON_MAX_TOTAL_NODES,
    maxDepth: options.maxDepth ?? DEFAULT_JSON_MAX_DEPTH,
  };
  for (const [name, value] of Object.entries({ maxBytes, ...limits })) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive safe integer`);
    }
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength != null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      // Content-Length is only an early-rejection hint. The streamed count
      // below remains authoritative because chunked requests omit this header
      // and untrusted clients can lie about it.
      await request.body?.cancel().catch(() => undefined);
      throw new RequestBodyTooLargeError();
    }
  }

  const body = request.body;
  if (!body) throw new InvalidJsonBodyError();

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) throw error;
    throw new InvalidJsonBodyError();
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new InvalidJsonBodyError();
  }
  assertJsonComplexity(parsed, limits);
  return parsed;
}

export type JsonBodyReadResult =
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; error: "Invalid JSON body" | "Request body is too large" };

/** A route-friendly envelope that preserves the fail-closed 400/413 mapping. */
export async function readJsonBodyResult(
  request: Request,
  options?: Parameters<typeof readJsonBodyLimited>[1],
): Promise<JsonBodyReadResult> {
  try {
    return { ok: true, data: await readJsonBodyLimited(request, options) };
  } catch (error) {
    const status = requestBodyErrorStatus(error);
    if (!status) throw error;
    return {
      ok: false,
      status,
      error: status === 413 ? "Request body is too large" : "Invalid JSON body",
    };
  }
}

/** Stream a small raw text body without trusting Content-Length. */
export async function readTextBodyLimited(
  request: Request,
  options: { maxBytes?: number } = {},
): Promise<string> {
  const maxBytes = options.maxBytes ?? DEFAULT_JSON_BODY_MAX_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError("maxBytes must be a positive safe integer");
  }
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await request.body?.cancel().catch(() => undefined);
    throw new RequestBodyTooLargeError();
  }
  if (!request.body) throw new InvalidJsonBodyError();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) throw error;
    throw new InvalidJsonBodyError();
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new InvalidJsonBodyError();
  }
}
