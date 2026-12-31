import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import type { FakeServer } from "../../tests/fake/server.js";

/*
 * THE BUILT SITE OVER THE FAKE SERVER, mounted as the hub mounts it: a link or
 * a request that is not relative to the page only goes wrong there.
 */
const PROJECT = "/p/trailnotes";
export const MOUNT = `${PROJECT}/app`;
const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2",
};

export type Answer = (path: string, init?: RequestInit) => Promise<Response>;

/** Answers as packages/web/src/server/routes-app-pages.ts does: one page for every address, its files linked from where it is. */
export function answerFrom(dist: string, server: FakeServer): Answer {
  const names = /^assets\/([\w-][\w.-]*)$/;
  return async (path, init) => {
    if (path.startsWith("/api/hub/") || path.startsWith(`${PROJECT}/api/`)) return server.fetch(path, init);
    if (!path.startsWith(`${MOUNT}/`)) return new Response("", { status: 404 });
    const below = path.slice(MOUNT.length + 1);
    if (below.startsWith("assets/")) {
      const file = names.exec(below)?.[1], body = file && await readFile(join(dist, "assets", file)).catch(() => undefined);
      if (!file || !body) return new Response("", { status: 404 });
      return new Response(new Uint8Array(body), { headers: { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" } });
    }
    const up = "../".repeat(below.split("/").length - 1) || "./";
    const html = (await readFile(join(dist, "index.html"), "utf-8")).replaceAll('"./assets/', `"${up}assets/`);
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  };
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const part of request.setEncoding("utf-8")) body += part;
  return body;
}

export interface Site { origin: string; close: () => Promise<void> }

/** Serves it on a free port, to this computer alone. */
export async function serve(answer: Answer, server: FakeServer): Promise<Site> {
  const http = createServer((request, response) => {
    const reply = async () => {
      const { method = "GET" } = request, tag = request.headers["if-none-match"], body = await bodyOf(request);
      const said = await answer(new URL(request.url ?? "/", "http://site").pathname, {
        method, headers: tag ? { "If-None-Match": tag } : {}, ...(body ? { body } : {}),
      });
      const bytes = Buffer.from(await said.arrayBuffer());
      response.writeHead(said.status, Object.fromEntries(said.headers));
      response.end(bytes);
    };
    reply().catch((why: unknown) => {
      // The fake server throws while it is away, as `fetch` does. The browser finds nobody there.
      if (server.down) return void request.socket.destroy();
      console.error(why);
      response.writeHead(500).end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    close: () => new Promise((resolve, reject) => {
      http.close((why) => (why ? reject(why) : resolve()));
      http.closeAllConnections();
    }),
  };
}
