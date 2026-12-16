/**
 * Constructor options for every Anthropic SDK client n-dx builds.
 *
 * SDK 1.x sends the API key as `Authorization: Bearer`. The Anthropic API
 * accepts that, but a gateway set as `claude.api_endpoint` or through
 * `ANTHROPIC_BASE_URL` may read only `x-api-key`, so a custom endpoint keeps
 * the header it always received and gets no `Authorization` at all (the SDK
 * migration guide's form).
 */

import type { ClientOptions } from "@anthropic-ai/sdk";
import { resolveApiEndpoint } from "./config.js";

/**
 * The key, base URL and auth headers for an Anthropic client.
 *
 * Callers spread their own options (`maxRetries`, `timeout`) beside these.
 * A configured endpoint is read through {@link resolveApiEndpoint} and wins.
 * Without one, a non-blank `ANTHROPIC_BASE_URL` (read now, trimmed as the SDK
 * trims it) still counts as a gateway; `baseURL` is left out so the SDK keeps
 * resolving the variable itself.
 */
export function claudeApiClientOptions(
  apiKey: string,
  claudeConfig: { api_endpoint?: string } | undefined,
): ClientOptions {
  const gatewayHeaders = { "X-Api-Key": apiKey, Authorization: null };
  const baseURL = resolveApiEndpoint(claudeConfig, undefined);
  if (baseURL) return { apiKey, baseURL, defaultHeaders: gatewayHeaders };
  if (process.env.ANTHROPIC_BASE_URL?.trim()) return { apiKey, defaultHeaders: gatewayHeaders };
  return { apiKey };
}
