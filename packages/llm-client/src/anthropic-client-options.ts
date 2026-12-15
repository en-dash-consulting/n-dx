/**
 * Constructor options for every Anthropic SDK client n-dx builds.
 *
 * SDK 1.x sends the API key as `Authorization: Bearer`. The Anthropic API
 * accepts that, but a gateway configured as `claude.api_endpoint` may read
 * only `x-api-key`, so a custom endpoint keeps the header it always received
 * and gets no `Authorization` at all (the SDK migration guide's form).
 */

import type { ClientOptions } from "@anthropic-ai/sdk";
import { resolveApiEndpoint } from "./config.js";

/**
 * The key, base URL and auth headers for an Anthropic client.
 *
 * Callers spread their own options (`maxRetries`, `timeout`) beside these.
 * The endpoint is read through {@link resolveApiEndpoint}, so the same
 * configured-endpoint rule applies at every construction site.
 */
export function claudeApiClientOptions(
  apiKey: string,
  claudeConfig: { api_endpoint?: string } | undefined,
): ClientOptions {
  const baseURL = resolveApiEndpoint(claudeConfig, undefined);
  if (!baseURL) return { apiKey };
  return {
    apiKey,
    baseURL,
    defaultHeaders: { "X-Api-Key": apiKey, Authorization: null },
  };
}
