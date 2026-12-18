/**
 * Loaded through NODE_OPTIONS=--import. When NDX_TEST_FETCH_LOG is set, this
 * process (and, through NODE_OPTIONS, every node child) cannot reach the
 * network: each attempt is appended to that file and fails, so a test can
 * assert that a command made no network request.
 *
 * Two layers:
 * - `fetch` to a non-loopback URL is refused with the URL recorded. A
 *   loopback fetch follows its redirects one hop at a time, and a hop off
 *   loopback is refused and recorded the same way.
 * - `net.Socket#connect` (so node:http, https, net, tls and undici) to a
 *   non-loopback host fails before DNS, recorded as `connect <host>:<port>`.
 *   The unit-tier guard patches the same method in test workers.
 *
 * Loopback (localhost, 127.0.0.0/8, ::1) and IPC paths pass through
 * unrecorded: the hub, `ndx start` and the MCP bridge talk to their own local
 * servers, and that is not the network.
 *
 * Every spawn env tests/hermetic-harness.mjs builds loads it, with a log that
 * tests/setup-hermetic-env.js checks after each test, unless the test passed
 * `{ network: true }`.
 */
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connectTarget, isLocalConnect, isLoopbackUrl as isLoopback } from "./loopback.mjs";

const log = process.env.NDX_TEST_FETCH_LOG;

/** Fetch's limit (WHATWG fetch, "HTTP-redirect fetch" step 5). */
const MAX_REDIRECTS = 20;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Record `url` and return the error the refused fetch rejects with. */
function refuseFetch(url) {
  appendFileSync(log, `${url}\n`);
  return new TypeError(`fetch refused by the test's fetch recorder: ${url}`);
}

/**
 * A loopback fetch with redirect "follow", followed hop by hop with the
 * fetch spec's method rules so no hop leaves loopback. A body is cloned
 * before each send so a 307/308 can replay it.
 *
 * @param {typeof fetch} realFetch
 * @param {Request} first
 */
async function followLoopback(realFetch, first) {
  let request = new Request(first, { redirect: "manual" });
  for (let hops = 0; ; hops++) {
    const replay = request.body ? request.clone() : request;
    const response = await realFetch(request);
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || location === null) return response;
    if (hops === MAX_REDIRECTS) throw new TypeError(`fetch failed: more than ${MAX_REDIRECTS} redirects from ${first.url}`);
    const target = new URL(location, request.url).href;
    if (!isLoopback(target)) throw refuseFetch(target);
    await response.body?.cancel();
    const toGet = response.status === 303 ? !["GET", "HEAD"].includes(replay.method)
      : [301, 302].includes(response.status) && replay.method === "POST";
    if (toGet) {
      const headers = new Headers(replay.headers);
      for (const name of ["content-type", "content-length", "content-encoding", "content-language", "content-location"]) {
        headers.delete(name);
      }
      request = new Request(target, { method: "GET", headers, redirect: "manual", signal: replay.signal });
    } else {
      request = new Request(target, replay);
    }
  }
}

if (log) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? String(input);
    if (!isLoopback(url)) throw refuseFetch(url);
    const request = new Request(input, init);
    return request.redirect === "follow" ? followLoopback(realFetch, request) : realFetch(request);
  };

  const net = createRequire(import.meta.url)("node:net");
  const realConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    if (isLocalConnect(args)) return realConnect.apply(this, args);
    const { host, port } = connectTarget(args);
    const where = `${host}:${port}`;
    appendFileSync(log, `connect ${where}\n`);
    const error = Object.assign(new Error(`connect refused by the test's fetch recorder: ${where}`), {
      code: "ECONNREFUSED",
    });
    // Fail the way an unreachable host does: asynchronously, on the socket.
    process.nextTick(() => this.destroy(error));
    return this;
  };
}
