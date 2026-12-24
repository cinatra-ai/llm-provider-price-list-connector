// The provider is read here the way the host reads it: from what register(ctx)
// publishes. `fetch` is replaced in every test, so nothing reaches the network.

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { register } from "../register";

type Row = Record<string, unknown>;
type Registration = { packageName: string; impl: { readPriceList(): Promise<Row[]> } };

// Entries of the public list as it stood on 2026-12-24, unchanged.
const SAMPLE: Record<string, unknown> = JSON.parse(
  readFileSync(new URL("./fixtures/price-list-sample.json", import.meta.url), "utf8"),
);

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function registrations(): Array<[string, Registration]> {
  const calls: Array<[string, Registration]> = [];
  register({
    capabilities: {
      registerProvider: (capability: string, provider: Registration) => calls.push([capability, provider]),
    },
  } as never);
  return calls;
}

const read = async () => registrations()[0][1].impl.readPriceList();
const answer = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

describe("register", () => {
  it("registers one provider, under the literal capability id, and downloads nothing", () => {
    const calls = registrations();
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("model-price-list");
    expect(calls[0][1].packageName).toBe("@cinatra-ai/llm-provider-price-list-connector");
    expect(calls[0][1].impl.readPriceList).toBeTypeOf("function");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("readPriceList: the rows", () => {
  it("maps the entries of the list to prices per million tokens", async () => {
    answer(SAMPLE);
    const near = (value: number) => expect.closeTo(value, 8);
    // toStrictEqual: a row without a cached-input price has no such key at all.
    expect(await read()).toStrictEqual([
      { provider: "openai", model: "gpt-5.4", inputPerMillion: near(2.5), outputPerMillion: near(15), cachedInputPerMillion: near(0.25) },
      // The provider prefix is not part of the model name.
      { provider: "gemini", model: "gemini-2.5-flash", inputPerMillion: near(0.3), outputPerMillion: near(2.5), cachedInputPerMillion: near(0.03) },
      { provider: "openai", model: "gpt-4", inputPerMillion: near(30), outputPerMillion: near(60) },
      // An output price of zero is a stated price.
      { provider: "openai", model: "text-embedding-3-small", inputPerMillion: near(0.02), outputPerMillion: 0 },
    ]);
  });

  it("leaves out the documentation entry and a model without an output price per token", async () => {
    expect(Object.keys(SAMPLE)).toEqual(expect.arrayContaining(["sample_spec", "gpt-image-1"]));
    answer(SAMPLE);
    const models = (await read()).map((row) => row.model);
    expect(models).not.toContain("sample_spec");
    expect(models).not.toContain("gpt-image-1");
  });

  it("leaves out a malformed entry and keeps the others", async () => {
    const prices = { litellm_provider: "x", input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 };
    answer({
      "null-entry": null,
      "text-entry": "x",
      "list-entry": [1],
      "text-price": { ...prices, input_cost_per_token: "0.000001" },
      "text-cached-price": { ...prices, cache_read_input_token_cost: "0.0000001" },
      good: prices,
    });
    expect((await read()).map((row) => row.model)).toEqual(["good"]);
  });

  it("takes the provider from the prefix when the entry names none, and only the first part is the prefix", async () => {
    const prices = { input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 };
    answer({ "host/vendor/model": prices, model: prices, "a/b": { ...prices, litellm_provider: "stated" } });
    expect((await read()).map((row) => [row.provider, row.model])).toEqual([
      ["host", "vendor/model"],
      ["unknown", "model"],
      ["stated", "b"],
    ]);
  });
});

describe("readPriceList: the download", () => {
  it("asks for the public list once, without a credential", async () => {
    answer(SAMPLE);
    await read();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json");
    expect(Object.keys(init ?? {})).toEqual(["signal"]);
  });

  it("throws when the download fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(read()).rejects.toThrow("could not be downloaded: fetch failed");
  });

  it.each([203, 204, 404, 500])("throws on status %i", async (status) => {
    fetchMock.mockResolvedValue(new Response(status === 204 ? null : JSON.stringify(SAMPLE), { status }));
    await expect(read()).rejects.toThrow(`status ${status}`);
  });

  it("throws when the time is up, also while the body is read", async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    // A server that sends the headers and then hangs.
    fetchMock.mockImplementation(async (_url, init) => {
      const body = new ReadableStream({
        start: (stream) => init?.signal?.addEventListener("abort", () => stream.error(init.signal?.reason)),
      });
      return new Response(body, { status: 200 });
    });
    const pending = expect(read()).rejects.toThrow("could not be downloaded: too late");
    limit.abort(new Error("too late"));
    await pending;
    expect(timeout).toHaveBeenCalledWith(30_000);
  });

  it.each([
    ["not JSON", "<html></html>", "could not be downloaded"],
    ["empty", "", "could not be downloaded"],
    ["null", null, "expected structure"],
    ["a list", [SAMPLE], "expected structure"],
    ["an object without models", {}, "expected structure"],
    ["an object of another kind", { message: "Not found" }, "expected structure"],
    ["only entries without token prices", { "gpt-image-1": SAMPLE["gpt-image-1"] }, "expected structure"],
  ])("throws on a body that is %s", async (_name, body, message) => {
    answer(body);
    await expect(read()).rejects.toThrow(message);
  });
});

describe("the manifest", () => {
  const { cinatra } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

  it("asks for the capabilities port only, and declares no screen, tool, table or connection", () => {
    expect(cinatra.requestedHostPorts).toEqual(["capabilities"]);
    expect(Object.keys(cinatra).sort()).toEqual([
      "apiVersion",
      "consumes",
      "dependencies",
      "displayName",
      "kind",
      "requestedHostPorts",
      "sdkAbiRange",
      "serverEntry",
      "vendor",
    ]);
  });
});
