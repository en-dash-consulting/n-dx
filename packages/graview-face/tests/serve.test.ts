/**
 * `bin/serve.js` as the hub runs it: `PORT` in the environment, probed on
 * 127.0.0.1, every request forwarded with `/x/graview-face` stripped. The
 * page it serves must ask for everything under the mount, and each of those
 * requests, stripped or not, must answer. Run by hand with only an ambient
 * `PORT`, it serves at the root. Started for real, with Vite.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { underMount } from "../dev/hub-mount.js";
import { removeTempDirSync } from "../../../tests/temp-dir.mjs";

const BIN = resolve(import.meta.dirname, "../bin/serve.js");
const MOUNT = "/x/graview-face/";

/**
 * A port free on `host` a moment ago. Probed on the host serve.js will bind:
 * `localhost` is `::1` on macOS, and a port free on 127.0.0.1 can be held
 * there. macOS hands out ephemeral ports in sequence, so a 127.0.0.1 probe
 * kept returning the very port an earlier serve.js had just taken on `::1`
 * (CI runs 42170022634, 42149471914, 42135226016).
 */
function freePort(host: string): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, host, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolves with the port serve.js prints in its URL on `host`, which it does
 * only after Vite's listen() resolved; rejects if it exits first. No deadline
 * of its own: the beforeAll hook timeout is the hang guardrail.
 */
function listening(child: ChildProcess, host: string): Promise<number> {
  let output = "";
  const url = new RegExp(`${escapeRegExp(host)}:(\\d+)`);
  return new Promise((done, fail) => {
    const onData = (chunk: Buffer) => {
      // Vite bolds the port, so drop the colour codes before matching.
      output += String(chunk).replace(/\x1b\[[0-9;]*m/g, "");
      const match = url.exec(output);
      if (match) done(Number(match[1]));
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", (code) => fail(new Error(`serve.js exited ${code} before listening:\n${output}`)));
  });
}

describe("the mount the hub serves the face at", () => {
  it("puts the stripped prefix back on a forwarded path, query and all", () => {
    expect(underMount(MOUNT, "/")).toBe(MOUNT);
    expect(underMount(MOUNT, "/src/main.tsx?v=1")).toBe(`${MOUNT}src/main.tsx?v=1`);
    expect(underMount(MOUNT, "/?token=abc")).toBe(`${MOUNT}?token=abc`);
  });

  it("leaves a path already under the mount alone", () => {
    expect(underMount(MOUNT, MOUNT)).toBe(MOUNT);
    expect(underMount(MOUNT, `${MOUNT}src/main.tsx?v=1`)).toBe(`${MOUNT}src/main.tsx?v=1`);
    expect(underMount(MOUNT, "/x/graview-face")).toBe("/x/graview-face");
    expect(underMount(MOUNT, "/x/graview-face?tab=2")).toBe("/x/graview-face?tab=2");
    // A sibling that merely shares the prefix is not under the mount.
    expect(underMount(MOUNT, "/x/graview-faces/a")).toBe(`${MOUNT}x/graview-faces/a`);
  });
});

/**
 * Starts serve.js with `env` and resolves with its origin once it listens on
 * `host`. The origin uses the port serve.js reports: by hand, an ambient
 * `PORT` someone took in the meantime moves it to the next one.
 */
async function startServe(env: NodeJS.ProcessEnv, host: string): Promise<{ child: ChildProcess; origin: string }> {
  const child = spawn(process.execPath, [BIN], { env: { ...env, PORT: String(await freePort(host)) }, stdio: ["pipe", "pipe", "pipe"] });
  const port = await listening(child, host);
  return { child, origin: `http://${host}:${port}` };
}

describe("bin/serve.js by hand, with an ambient PORT", () => {
  let child: ChildProcess;
  let origin: string;

  beforeAll(async () => {
    const env = { ...process.env };
    delete env["NDX_EXTENSION_NAME"];
    ({ child, origin } = await startServe(env, "localhost"));
  }, 90_000);

  afterAll(() => {
    child?.kill();
  });

  it("serves the page at the root and its modules where it asks for them", async () => {
    const html = await (await fetch(`${origin}/`)).text();
    expect(html).toContain(`src="/src/main.tsx"`);
    expect(html).not.toContain(MOUNT);
    const main = await fetch(`${origin}/src/main.tsx`);
    expect(main.status).toBe(200);
    expect(await main.text()).toContain(`from "/src/app.ts"`);
    expect((await fetch(`${origin}/@vite/client`)).status).toBe(200);
  });
});

/**
 * Holds a port on `localhost`, as another checkout's face would. The OS picks
 * it, so there is no window between choosing the port and holding it.
 */
function hold(): Promise<{ server: ReturnType<typeof createServer>; port: number }> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "localhost", () => done({ server, port: (server.address() as { port: number }).port }));
  });
}

/** Stops serve.js and waits for it to let go of its port. */
function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    child.once("exit", () => done());
    child.kill();
  });
}

/** The port serve.js says it listens on, or the error it exits with. */
function outcome(child: ChildProcess): Promise<{ port?: number; code?: number | null; output: string }> {
  let output = "";
  return new Promise((done) => {
    const onData = (chunk: Buffer) => {
      output += String(chunk).replace(/\x1b\[[0-9;]*m/g, "");
      const match = /localhost:(\d+)/.exec(output);
      if (match) done({ port: Number(match[1]), output });
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", (code) => done({ code, output }));
  });
}

describe("bin/serve.js when another checkout's face holds the port", () => {
  const children: ChildProcess[] = [];
  const held: Array<ReturnType<typeof createServer>> = [];
  const env = { ...process.env };
  delete env["NDX_EXTENSION_NAME"];
  delete env["PORT"];

  // Each test's serve.js and held port go before the next test starts, so
  // one test's server can never be holding the port the next one picks.
  afterEach(async () => {
    await Promise.all(children.splice(0).map(stop));
    await Promise.all(held.splice(0).map((server) => new Promise((done) => server.close(done))));
  });

  it("takes the next free port when the default one is held", async () => {
    const { server, port } = await hold();
    held.push(server);
    // An ambient PORT is a starting point, like the 5188 default.
    const child = spawn(process.execPath, [BIN], { env: { ...env, PORT: String(port) }, stdio: ["pipe", "pipe", "pipe"] });
    children.push(child);
    const result = await outcome(child);
    expect(result.port, result.output).toBeGreaterThan(port);
  }, 90_000);

  it("refuses a port --port names when it is held, rather than serving somewhere else", async () => {
    const { server, port } = await hold();
    held.push(server);
    const child = spawn(process.execPath, [BIN, "--port", String(port)], { env, stdio: ["pipe", "pipe", "pipe"] });
    children.push(child);
    const result = await outcome(child);
    expect(result.port, result.output).toBeUndefined();
    expect(result.code).not.toBe(0);
  }, 90_000);
});

const sidecarFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set("X-Ndx-Sidecar-Secret", "test-launch-secret");
  return fetch(input, { ...init, headers });
};

describe("bin/serve.js with an explicitly injected project projection", () => {
  let child: ChildProcess;
  let origin: string;
  let scratch: string;

  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "graview-face-serve-"));
    writeFileSync(join(scratch, "document.json"), JSON.stringify({ name: "hub-mounted" }));
    const env: NodeJS.ProcessEnv = { ...process.env, NDX_EXTENSION_NAME: "graview-face", NDX_SIDECAR_SECRET: "test-launch-secret", NDX_GRAVIEW_DIR: scratch };
    delete env["NDX_REX_MCP_URL"];
    ({ child, origin } = await startServe(env, "127.0.0.1"));
  }, 90_000);

  afterAll(() => {
    child?.kill();
    removeTempDirSync(scratch);
  });

  it("listens on 127.0.0.1, where the hub probes, and answers the bare mount with the page", async () => {
    const response = await sidecarFetch(`${origin}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
  });

  it("writes every script the page loads under the mount", async () => {
    const html = await (await sidecarFetch(`${origin}/`)).text();
    expect(html).toContain(`src="${MOUNT}@vite/client"`);
    expect(html).toContain(`src="${MOUNT}src/main.tsx"`);
    expect(html).not.toMatch(/src="\/(?!x\/graview-face\/)/);
  });

  it("answers those scripts, stripped as the hub forwards them, and the modules they import ask under the mount too", async () => {
    const main = await sidecarFetch(`${origin}/src/main.tsx`);
    expect(main.status).toBe(200);
    const code = await main.text();
    expect(code).toContain(`from "${MOUNT}src/app.ts"`);
    expect(code).toContain(`from "${MOUNT}src/base.ts"`);
    expect((await sidecarFetch(`${origin}/@vite/client`)).status).toBe(200);
    const base = await (await sidecarFetch(`${origin}/src/base.ts`)).text();
    expect(base).toContain(JSON.stringify(MOUNT));
  });

  it("answers requests that already carry the mount, as the URL it prints sends them", async () => {
    const page = await sidecarFetch(`${origin}${MOUNT}`);
    expect(await page.text()).toContain(`src="${MOUNT}src/main.tsx"`);
    const main = await sidecarFetch(`${origin}${MOUNT}src/main.tsx`);
    expect(main.status).toBe(200);
    expect(main.headers.get("content-type")).not.toContain("text/html");
    const client = await sidecarFetch(`${origin}${MOUNT}@vite/client`);
    expect(client.status).toBe(200);
    expect(client.headers.get("content-type")).not.toContain("text/html");
  });

  it("serves the door's data and sync routes under the mount", async () => {
    const document = await sidecarFetch(`${origin}/data/document.json`);
    expect(document.status).toBe(200);
    expect(await document.json()).toEqual({ name: "hub-mounted" });
    const info = (await (await sidecarFetch(`${origin}/ndx/sync-info`)).json()) as { live: boolean };
    expect(info.live).toBe(true);
  });

  it("answers 404 for a code map the projection does not have, never the face's own page, and marks one it does", async () => {
    for (const path of ["/data/iso-map.html", `${MOUNT}data/iso-map.html`]) {
      const missing = await sidecarFetch(`${origin}${path}`);
      expect(missing.status).toBe(404);
      expect(await missing.text()).not.toContain("ndx-door");
    }
    writeFileSync(join(scratch, "iso-map.html"), '<!doctype html>\n<html lang="en" class="embed"><body>map</body></html>');
    try {
      const map = await sidecarFetch(`${origin}${MOUNT}data/iso-map.html`);
      expect(map.status).toBe(200);
      expect(map.headers.get("x-ndx-iso-map")).toBe("1");
      // Framed by this origin only: the hub's DENY would otherwise stand, and no other site may frame it.
      expect(map.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(map.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
      expect(await map.text()).toContain('class="embed"');
    } finally {
      rmSync(join(scratch, "iso-map.html"), { force: true });
    }
  });

  it("hands POST /ndx/mcp to the MCP door, stripped or under the mount", async () => {
    const html = await (await sidecarFetch(`${origin}/`)).text();
    const key = /<meta name="ndx-door" content="([0-9a-f]+)"/.exec(html)?.[1];
    expect(key).toBeTruthy();
    for (const path of ["/ndx/mcp", `${MOUNT}ndx/mcp`]) {
      const response = await sidecarFetch(`${origin}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-ndx-door": key! },
        body: JSON.stringify({ name: "get_item", arguments: { id: "x" } }),
      });
      expect(response.status).toBe(200);
      // No rex endpoint is set, so the door reached the call and reports sync off.
      const body = (await response.json()) as { ok: boolean; error: string };
      expect(body).toMatchObject({ ok: false });
      expect(body.error).toContain("sync is off");
    }
  });
});


describe("the projectless environment supplied by the hub", () => {
  let child: ChildProcess;
  let origin: string;
  beforeAll(async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, NDX_EXTENSION_NAME: "graview-face", NDX_SIDECAR_SECRET: "test-launch-secret" };
    delete env["NDX_GRAVIEW_DIR"];
    delete env["NDX_REX_MCP_URL"];
    ({ child, origin } = await startServe(env, "127.0.0.1"));
  });
  afterAll(() => child?.kill());
  it("rejects direct access and explains the project command through an authenticated request", async () => {
    expect((await fetch(origin)).status).toBe(403);
    const page = await sidecarFetch(origin);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("ndx graview serve &lt;project-directory&gt;");
    expect((await sidecarFetch(`${origin}/data/document.json`)).status).toBe(404);
  });
  it("exits when its hub lifetime pipe closes", async () => {
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.stdin!.end();
    await exited;
    expect(child.exitCode).toBe(0);
  });
});

describe("bin/serve.js under the keyed mount the hub announces", () => {
  const KEYED = "/x/graview-face/~testmountkey0123456789/";
  let child: ChildProcess;
  let origin: string;
  let scratch: string;

  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "graview-face-keyed-"));
    writeFileSync(join(scratch, "document.json"), JSON.stringify({ name: "hub-mounted" }));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NDX_EXTENSION_NAME: "graview-face",
      NDX_SIDECAR_SECRET: "test-launch-secret",
      NDX_GRAVIEW_DIR: scratch,
      NDX_BASE_PATH: KEYED,
    };
    delete env["NDX_REX_MCP_URL"];
    ({ child, origin } = await startServe(env, "127.0.0.1"));
  }, 90_000);

  afterAll(() => {
    child?.kill();
    removeTempDirSync(scratch);
  });

  it("asks for every script under the key, since a browser's script requests carry no header", async () => {
    const html = await (await sidecarFetch(`${origin}/`)).text();
    expect(html).toContain(`src="${KEYED}src/main.tsx"`);
    const main = await sidecarFetch(`${origin}/src/main.tsx`);
    expect(main.status).toBe(200);
    expect(await main.text()).toContain(`from "${KEYED}src/app.ts"`);
  });
});
