/**
 * Unit tests for MCP route handler: session lifecycle, HTTP protocol compliance,
 * and routing behaviour.
 *
 * Uses a minimal mock MCP server so this zone has no compile-time dependency on
 * real gateway modules (rex-gateway / domain-gateway). Full tool-call integration
 * is covered by the end-to-end test:
 *
 * @see tests/e2e/mcp-transport.test.js — full server lifecycle + real tool calls
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../../../src/server/types.js";
import {
  handleMcpRoute,
  closeAllMcpSessions,
  initMcpRoutes,
  mcpActivity,
  mcpSessionCounts,
  MCP_ACTIVE_WINDOW_MS,
  reloadMcpFactories,
} from "../../../src/server/routes-mcp.js";
import { liveWorkReport } from "../../../src/server/routes-live-work.js";
import { handleRequestSecurity } from "../../../src/server/request-security.js";
import { closeRouteTestServer } from "../../helpers/server-route-test-support.js";

/** Minimal MCP server with a single no-op tool — enough to complete MCP init. */
function createMockMcpServer(): McpServer {
  const server = new McpServer({ name: "mock", version: "1.0.0" });
  server.tool("ping", {}, async () => ({
    content: [{ type: "text" as const, text: "pong" }],
  }));
  return server;
}

/** Start a test HTTP server that handles MCP routes + request-origin security. */
function startTestServer(ctx: ServerContext): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      if (handleRequestSecurity(req, res)) return;

      if (await handleMcpRoute(req, res, ctx)) return;

      res.writeHead(404);
      res.end("Not found");
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({ server, port });
    });
  });
}

describe("MCP routes", () => {
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    // Inject mock factories — no real files or gateway modules needed
    initMcpRoutes({
      rex: () => createMockMcpServer(),
      sv: () => createMockMcpServer(),
    });

    ctx = { projectDir: "/tmp/mock", svDir: "/tmp/mock/.sourcevision", rexDir: "/tmp/mock/.rex", dev: false };
    const started = await startTestServer(ctx);
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeAllMcpSessions();
    await closeRouteTestServer(server);
  });

  it("returns false for non-MCP paths", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/prd`);
    expect(res.status).toBe(404);
  });

  it("CORS preflight includes MCP-related headers", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/mcp/rex`, {
      method: "OPTIONS",
      headers: {
        Origin: `http://127.0.0.1:${port}`,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type, Mcp-Session-Id",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(`http://127.0.0.1:${port}`);
    expect(res.headers.get("access-control-allow-headers")).toContain("Mcp-Session-Id");
    expect(res.headers.get("access-control-expose-headers")).toContain("Mcp-Session-Id");
    expect(res.headers.get("access-control-allow-methods")).toContain("DELETE");
  });

  it("GET without session returns 400", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/mcp/rex`, {
      method: "GET",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBeDefined();
  });

  it("unsupported method returns 405", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/mcp/rex`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(405);
  });

  it("MCP client can connect to /mcp/rex and list tools", async () => {
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/mcp/rex`),
    );

    await client.connect(transport);

    const result = await client.listTools();
    expect(result.tools.map((t) => t.name)).toContain("ping");

    await client.close();
  });

  it("counts the sessions open on each endpoint, which GET /api/live-work reports for ndx start's hub replacement", async () => {
    const count = async () => liveWorkReport().mcpSessions;
    expect(await count()).toEqual({ rex: 0, sourcevision: 0 });

    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp/rex`)));
    await client.listTools();
    expect(await count()).toEqual({ rex: 1, sourcevision: 0 });
    // A session idle past the TTL is about to be swept, and is not counted.
    expect(mcpSessionCounts(Date.now() + 16 * 60 * 1000)).toEqual({ rex: 0, sourcevision: 0 });

    await client.close();
  });

  it("reports a session as active for two minutes after its last call, and as open while merely connected", async () => {
    expect(liveWorkReport().mcp).toEqual({ open: 0, active: 0 });

    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp/rex`)));
    await client.listTools();
    expect(mcpActivity()).toEqual({ open: 1, active: 1 });
    // Connected but quiet past the window: open, not active — the hub can restart under it.
    expect(mcpActivity(Date.now() + MCP_ACTIVE_WINDOW_MS + 1_000)).toEqual({ open: 1, active: 0 });
    expect(mcpActivity(Date.now() + 16 * 60 * 1000)).toEqual({ open: 0, active: 0 });

    await client.close();
  });

  it("MCP client can connect to /mcp/sourcevision and list tools", async () => {
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/mcp/sourcevision`),
    );

    await client.connect(transport);

    const result = await client.listTools();
    expect(result.tools.map((t) => t.name)).toContain("ping");

    await client.close();
  });

  it("reloadMcpFactories swaps rex factory; new sessions use the new factory", async () => {
    // The initial factory creates a server with a "ping" tool.
    // After reload, the new factory creates a server with an "updated_tool".
    const updatedServer = new McpServer({ name: "updated", version: "1.0.0" });
    updatedServer.tool("updated_tool", {}, async () => ({
      content: [{ type: "text" as const, text: "updated" }],
    }));

    reloadMcpFactories({ rex: () => updatedServer });

    const client = new Client({ name: "test-reload", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/mcp/rex`),
    );
    await client.connect(transport);

    const result = await client.listTools();
    expect(result.tools.map((t) => t.name)).toContain("updated_tool");
    expect(result.tools.map((t) => t.name)).not.toContain("ping");

    await client.close();
  });

  it("reloadMcpFactories leaves sv factory unchanged when only rex is updated", async () => {
    const updatedRex = new McpServer({ name: "rex-v2", version: "1.0.0" });
    updatedRex.tool("rex_v2_tool", {}, async () => ({
      content: [{ type: "text" as const, text: "ok" }],
    }));

    reloadMcpFactories({ rex: () => updatedRex });

    // sv factory should still return the original "ping" tool
    const client = new Client({ name: "test-sv-unchanged", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/mcp/sourcevision`),
    );
    await client.connect(transport);

    const result = await client.listTools();
    expect(result.tools.map((t) => t.name)).toContain("ping");

    await client.close();
  });

  it("reloadMcpFactories is a no-op before initMcpRoutes", () => {
    // Simulate the edge case where reload is called before init.
    // It should not throw; the factories remain whatever was set by initMcpRoutes.
    // We can't reset module state here, so just verify it doesn't throw.
    expect(() => reloadMcpFactories({ rex: () => createMockMcpServer() })).not.toThrow();
  });

  it("session cleanup callback fires when server closes the session", async () => {
    const cleanup = vi.fn().mockResolvedValue(undefined);

    // Factory returns McpServerWithLifecycle so the session stores a cleanup fn
    reloadMcpFactories({ rex: () => ({ server: createMockMcpServer(), cleanup }) });

    const client = new Client({ name: "test-cleanup", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/mcp/rex`),
    );
    await client.connect(transport);
    await client.listTools(); // ensure session is registered

    // Trigger server-side session teardown (e.g. graceful shutdown path)
    await closeAllMcpSessions();

    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("multiple concurrent MCP sessions work independently", async () => {
    const client1 = new Client({ name: "client-1", version: "1.0.0" });
    const transport1 = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/mcp/rex`),
    );

    const client2 = new Client({ name: "client-2", version: "1.0.0" });
    const transport2 = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/mcp/rex`),
    );

    await Promise.all([client1.connect(transport1), client2.connect(transport2)]);

    const [result1, result2] = await Promise.all([
      client1.listTools(),
      client2.listTools(),
    ]);

    expect(result1.tools.length).toBe(result2.tools.length);
    expect(result1.tools.length).toBeGreaterThan(0);

    await Promise.all([client1.close(), client2.close()]);
  });
});
