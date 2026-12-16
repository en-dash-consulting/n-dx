import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claudeApiClientOptions } from "../../src/anthropic-client-options.js";
import { createApiClient } from "../../src/api-provider.js";
import { validateApiKey } from "../../src/auth.js";

// Wire-level: these read the headers the SDK actually sends through fetch,
// not the options handed to a mocked constructor.

const KEY = "sk-ant-wire-fixture";
const GATEWAY = "https://gateway.example/anthropic";

const message = () => new Response(JSON.stringify({
  id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-4-6",
  content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
}), { headers: { "Content-Type": "application/json" } });

interface Sent { url: string; headers: Headers }

function captureFetch(sent: Sent[]) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), headers: new Headers(init?.headers) });
    return message();
  });
}

const ENV_GATEWAY = "https://env-gateway.example/anthropic";
const gatewayHeaders = (h: Headers) => { expect(h.get("x-api-key")).toBe(KEY); expect(h.get("authorization")).toBeNull(); };
const bearerHeaders = (h: Headers) => { expect(h.get("authorization")).toBe(`Bearer ${KEY}`); expect(h.get("x-api-key")).toBeNull(); };

const cases: Array<{ name: string; config: { api_key: string; api_endpoint?: string }; baseUrlEnv?: string; url: string; expectHeaders: (h: Headers) => void }> = [
  { name: "custom endpoint", config: { api_key: KEY, api_endpoint: GATEWAY }, url: `${GATEWAY}/v1/messages`, expectHeaders: gatewayHeaders },
  { name: "default endpoint", config: { api_key: KEY }, url: "https://api.anthropic.com/v1/messages", expectHeaders: bearerHeaders },
  { name: "ANTHROPIC_BASE_URL gateway", config: { api_key: KEY }, baseUrlEnv: ` ${ENV_GATEWAY} `,
    url: `${ENV_GATEWAY}/v1/messages`, expectHeaders: gatewayHeaders },
  { name: "blank ANTHROPIC_BASE_URL", config: { api_key: KEY }, baseUrlEnv: "  ",
    url: "https://api.anthropic.com/v1/messages", expectHeaders: bearerHeaders },
  { name: "api_endpoint over ANTHROPIC_BASE_URL", config: { api_key: KEY, api_endpoint: GATEWAY }, baseUrlEnv: ENV_GATEWAY,
    url: `${GATEWAY}/v1/messages`, expectHeaders: gatewayHeaders },
];

function setBaseUrlEnv(value: string | undefined) {
  if (value !== undefined) process.env.ANTHROPIC_BASE_URL = value;
}

describe("claudeApiClientOptions on the wire", () => {
  const originalEnv = process.env;
  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    delete process.env.ANTHROPIC_BASE_URL;
  });
  afterEach(() => {
    process.env = originalEnv;
    vi.unstubAllGlobals();
  });

  it.each(cases)("an SDK client built from the options ($name)", async ({ config, baseUrlEnv, url, expectHeaders }) => {
    setBaseUrlEnv(baseUrlEnv);
    const sent: Sent[] = [];
    const client = new Anthropic({ ...claudeApiClientOptions(KEY, config), fetch: captureFetch(sent), maxRetries: 0 });
    await client.messages.create({ model: "claude-sonnet-4-6", max_tokens: 1, messages: [{ role: "user", content: "hi" }] });
    expect(sent.map(s => s.url)).toEqual([url]);
    expectHeaders(sent[0].headers);
  });

  it.each(cases)("createApiClient ($name)", async ({ config, baseUrlEnv, url, expectHeaders }) => {
    setBaseUrlEnv(baseUrlEnv);
    const sent: Sent[] = [];
    vi.stubGlobal("fetch", captureFetch(sent));
    await createApiClient({ claudeConfig: config, maxRetries: 0 }).complete({ prompt: "hi", model: "claude-sonnet-4-6" });
    expect(sent.map(s => s.url)).toEqual([url]);
    expectHeaders(sent[0].headers);
  });

  it.each(cases)("validateApiKey ($name)", async ({ config, baseUrlEnv, url, expectHeaders }) => {
    setBaseUrlEnv(baseUrlEnv);
    const sent: Sent[] = [];
    vi.stubGlobal("fetch", captureFetch(sent));
    expect(await validateApiKey({ claudeConfig: config })).toBe(true);
    expect(sent.map(s => s.url)).toEqual([url]);
    expectHeaders(sent[0].headers);
  });
});
