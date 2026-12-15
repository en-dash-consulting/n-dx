/**
 * Loaded through NODE_OPTIONS=--import. When NDX_TEST_FETCH_LOG is set,
 * replaces `fetch` in this process (and, through NODE_OPTIONS, in every node
 * child) with one that appends the URL to that file and fails, so a test can
 * assert that a command made no network request.
 *
 * Loopback (localhost, 127.0.0.0/8, ::1) passes through unrecorded: the hub,
 * `ndx start` and the MCP bridge talk to their own local servers, and that is
 * not the network.
 *
 * Every spawn env tests/hermetic-harness.mjs builds loads it, with a log that
 * tests/setup-hermetic-env.js checks after each test.
 */
import { appendFileSync } from "node:fs";

const log = process.env.NDX_TEST_FETCH_LOG;

/** @param {string} url */
function isLoopback(url) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return host === "localhost" || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
}

if (log) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? String(input);
    if (isLoopback(url)) return realFetch(input, init);
    appendFileSync(log, `${url}\n`);
    throw new TypeError(`fetch refused by the test's fetch recorder: ${url}`);
  };
}
