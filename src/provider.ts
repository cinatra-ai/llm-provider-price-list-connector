// The provider this connector registers for the capability `model-price-list`
// (cinatra-ai/cinatra#5066): it downloads a public list of model prices and
// answers it in US dollars per million tokens. It only answers. The host
// decides when to ask, checks every row (the largest rate it can store
// included), stores the prices and computes every cost.
//
// The two types are declared here and not taken from the host SDK: the SDK has
// them since ABI 2.15.0 only, and the declared `sdkAbiRange` starts below it.

/** The prices of one model, in US dollars per million tokens. */
export type PriceListRow = {
  provider: string;
  model: string;
  inputPerMillion: number;
  outputPerMillion: number;
  /** Absent when the list states no separate price for cached input. */
  cachedInputPerMillion?: number;
};

export type PriceListProvider = {
  /** The whole list as it stands now. Throws when the list cannot be read. */
  readPriceList(): Promise<PriceListRow[]>;
};

const PRICE_LIST_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

/** Covers the whole download, the body included. */
const DOWNLOAD_TIMEOUT_MS = 30_000;

/** The entry that documents the format of the list. It is no model. */
const DOCUMENTATION_KEY = "sample_spec";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One entry of the list as a row, or `null` when it states no usable token prices. */
function toRow(key: string, entry: unknown): PriceListRow | null {
  if (key === DOCUMENTATION_KEY || !isRecord(entry)) return null;

  // Without both prices there is no price per token, for example for a model
  // that is billed per image.
  const input = entry.input_cost_per_token;
  const output = entry.output_cost_per_token;
  if (typeof input !== "number" || typeof output !== "number") return null;

  const cached = entry.cache_read_input_token_cost ?? undefined;
  if (cached !== undefined && typeof cached !== "number") return null;

  // A key is a model name, with or without a provider prefix before the first
  // slash. The provider that the entry names comes before that prefix.
  const slash = key.indexOf("/");
  const prefix = slash === -1 ? "unknown" : key.slice(0, slash);
  const stated = entry.litellm_provider;

  return {
    provider: typeof stated === "string" ? stated : prefix,
    model: key.slice(slash + 1),
    inputPerMillion: input * 1_000_000,
    outputPerMillion: output * 1_000_000,
    ...(cached === undefined ? {} : { cachedInputPerMillion: cached * 1_000_000 }),
  };
}

async function readPriceList(): Promise<PriceListRow[]> {
  let body: unknown;
  try {
    const response = await fetch(PRICE_LIST_URL, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (response.status !== 200) throw new Error(`the server answered with status ${response.status}`);
    body = await response.json();
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`The model price list could not be downloaded: ${reason}`, { cause });
  }

  if (!isRecord(body)) {
    throw new Error("The model price list does not have the expected structure: it is not an object of models.");
  }
  const rows = Object.entries(body).flatMap(([key, entry]) => toRow(key, entry) ?? []);
  // An empty answer would read as a list without prices. The real list has thousands.
  if (rows.length === 0) {
    throw new Error("The model price list does not have the expected structure: no entry states token prices.");
  }
  return rows;
}

export const priceListProvider: PriceListProvider = { readPriceList };
