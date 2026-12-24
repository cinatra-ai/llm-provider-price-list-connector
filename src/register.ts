// The `register(ctx)` server entry. The extension loader of the host imports
// this module and calls `register(ctx)`. Registration only: nothing is
// downloaded until the host asks the provider for the list.
//
// `@cinatra-ai/sdk-extensions` is an optional peer that the host provides. The
// import is type-only, and the capability id is an inlined literal.

import type { ExtensionHostContext } from "@cinatra-ai/sdk-extensions";
import { priceListProvider } from "./provider";

export function register(ctx: ExtensionHostContext): void {
  ctx.capabilities.registerProvider("model-price-list", {
    packageName: "@cinatra-ai/llm-provider-price-list-connector",
    impl: priceListProvider,
  });
}
