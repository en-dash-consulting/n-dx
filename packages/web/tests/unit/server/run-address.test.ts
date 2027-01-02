/**
 * The address an app says, out of output that arrives in pieces.
 *
 * @see src/server/run-address.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddressListener, UNENDED_MS } from "../../../src/server/run-address.js";

const APP = "http://localhost:4755/app";
let found: string[], listener: AddressListener;
beforeEach(() => {
  vi.useFakeTimers();
  found = [];
  listener = new AddressListener((url) => found.push(url));
});
afterEach(() => vi.useRealTimers());

describe("an address in the output", () => {
  it("isn't cut when it arrives in two pieces", () => {
    listener.hear("Ready on http://localhost:47");
    vi.advanceTimersByTime(UNENDED_MS - 1);
    listener.hear("55/ap");
    vi.advanceTimersByTime(UNENDED_MS - 1);
    expect(found).toEqual([]);
    listener.hear("p\n");
    expect(found).toEqual([APP]);
  });

  it("counts after half a second on a line that doesn't end, also while the line grows", () => {
    listener.hear(`Ready on ${APP} `);
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(UNENDED_MS / 5);
      listener.hear(".");
    }
    expect(found).toEqual([APP]);
  });

  it("counts when the output ends with it", () => {
    listener.hear(APP);
    listener.end();
    expect(found).toEqual([APP]);
    vi.advanceTimersByTime(UNENDED_MS);
    expect(found).toEqual([APP]);
  });

  it("is the first one alone", () => {
    listener.hear(`${APP}\nhttp://localhost:1234\n`);
    listener.hear("http://localhost:5678\n");
    expect(found).toEqual([APP]);
  });

  it("is found after a line that a progress bar wrote over", () => {
    listener.hear(`10%\r20%\r${APP}\r\n`);
    expect(found).toEqual([APP]);
  });

  it("is found at the end of a line of any length, and never made from half of another address", () => {
    listener.hear(`https://example.com/${"x".repeat(5_000)}?back=http://localhost:1/`);
    listener.hear("2".repeat(3_990));
    vi.advanceTimersByTime(UNENDED_MS);
    expect(found).toEqual([]);
    listener.hear(` ${APP} `);
    vi.advanceTimersByTime(UNENDED_MS);
    expect(found).toEqual([APP]);
  });
});
