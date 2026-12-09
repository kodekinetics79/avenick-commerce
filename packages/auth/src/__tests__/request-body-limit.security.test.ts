import { describe, expect, it, vi } from "vitest";

import {
  InvalidJsonBodyError,
  RequestBodyTooComplexError,
  RequestBodyTooLargeError,
  readJsonBodyLimited,
} from "../request-body";

function streamedRequest(chunks: Uint8Array[], headers?: HeadersInit) {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    request: new Request("https://example.test/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
      // Node's Request requires this for a streaming request body. It is not a
      // header and does not change the web/Edge implementation under test.
      duplex: "half",
    } as RequestInit & { duplex: "half" }),
    wasCancelled: () => cancelled,
  };
}

describe("readJsonBodyLimited", () => {
  it("parses a bounded chunked JSON body", async () => {
    const encoder = new TextEncoder();
    const { request } = streamedRequest([
      encoder.encode('{"items":['),
      encoder.encode('{"id":"one"}]}'),
    ]);

    await expect(readJsonBodyLimited(request, { maxBytes: 64 })).resolves.toEqual({
      items: [{ id: "one" }],
    });
  });

  it("cancels a chunked body at the byte boundary before a schema can run", async () => {
    const parse = vi.fn();
    const encoder = new TextEncoder();
    const { request, wasCancelled } = streamedRequest([
      encoder.encode('{"items":['),
      encoder.encode('"12345678901234567890"'),
      encoder.encode("]}"),
    ]);

    const readThenParse = async () => parse(await readJsonBodyLimited(request, { maxBytes: 20 }));

    await expect(readThenParse()).rejects.toBeInstanceOf(RequestBodyTooLargeError);
    expect(parse).not.toHaveBeenCalled();
    expect(wasCancelled()).toBe(true);
  });

  it("does not trust a false low Content-Length", async () => {
    const parse = vi.fn();
    const encoder = new TextEncoder();
    const { request, wasCancelled } = streamedRequest(
      [
        encoder.encode('{"items":["this streamed body'),
        encoder.encode(' exceeds the cap"]}'),
      ],
      { "content-length": "2" },
    );
    const readThenParse = async () => parse(await readJsonBodyLimited(request, { maxBytes: 20 }));

    await expect(readThenParse()).rejects.toBeInstanceOf(RequestBodyTooLargeError);
    expect(parse).not.toHaveBeenCalled();
    expect(wasCancelled()).toBe(true);
  });

  it("rejects an oversized declared length without reading the stream", async () => {
    const encoder = new TextEncoder();
    const { request, wasCancelled } = streamedRequest([encoder.encode("{}")], {
      "content-length": "500",
    });

    await expect(readJsonBodyLimited(request, { maxBytes: 100 })).rejects.toBeInstanceOf(
      RequestBodyTooLargeError,
    );
    expect(wasCancelled()).toBe(true);
  });

  it("normalizes malformed JSON without returning parser internals", async () => {
    const encoder = new TextEncoder();
    const { request } = streamedRequest([encoder.encode('{"items":')]);

    await expect(readJsonBodyLimited(request)).rejects.toEqual(new InvalidJsonBodyError());
  });

  it("rejects a compact pathological collection before a schema can allocate one issue per item", async () => {
    const parse = vi.fn();
    const request = new Request("https://example.test/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: Array.from({ length: 1_001 }, () => 0) }),
    });

    const readThenParse = async () => parse(await readJsonBodyLimited(request));

    await expect(readThenParse()).rejects.toBeInstanceOf(RequestBodyTooComplexError);
    expect(parse).not.toHaveBeenCalled();
  });

  it("rejects excessive nesting before a downstream recursive validator runs", async () => {
    let value: unknown = "leaf";
    for (let depth = 0; depth < 33; depth += 1) value = [value];
    const request = new Request("https://example.test/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(value),
    });

    await expect(readJsonBodyLimited(request)).rejects.toBeInstanceOf(RequestBodyTooComplexError);
  });
});
