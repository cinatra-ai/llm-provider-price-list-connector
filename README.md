# LLM provider price list

Keeps the model prices in Cinatra current. The connector downloads a public list of LLM model prices and hands it to Cinatra, which uses it to work out what a call costs.

**Install**: add the connector from the Cinatra marketplace on your Extensions page.

**Configuration**: none. The connector needs no account and no key, and it has no settings page.

**Usage**: Cinatra asks for the list every week, and when a person selects "Refresh price list" on the page with the model prices. A price that a person entered is never replaced.

**The list**: the connector reads `model_prices_and_context_window.json` of the open source project LiteLLM from `raw.githubusercontent.com`. It hands over the provider, the model name and the prices for input, output and cached input, in US dollars per million tokens. A model without a price per token, for example one that is billed per image, is left out.

**When the list cannot be read**: the connector reports an error, and the prices stored in Cinatra stay as they are. This holds for a failed download, a download that takes longer than 30 seconds and a file that does not have the expected structure.

**Development**: `src/register.ts` registers the provider of the capability `model-price-list`, and `src/provider.ts` holds the download and the mapping. Run `npm install` and then `npm test`. The tests do not use the network.

## Works with

- The model prices page of Cinatra
- The public LiteLLM list of model prices

## Capabilities

- Download the current list of model prices
- State input, output and cached-input prices per million tokens for each model
