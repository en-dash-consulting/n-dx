import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { listenLoopback } from "../helpers/listen-loopback.js";

it.each(["sync", "async", "timeout"])("settles a required listener on %s failure", async (mode) => {
  vi.useFakeTimers();
  try {
    const cause = Object.assign(new Error("bind refused"), { code: "EPERM" });
    const server = Object.assign(new EventEmitter(), {
      listen() {
        if (mode === "sync") throw cause;
        if (mode === "async") setImmediate(() => this.emit("error", cause));
      },
      close: vi.fn(),
    });
    const code = mode === "timeout" ? "ETIMEDOUT" : "EPERM";
    const rejected = expect(listenLoopback(server)).rejects.toThrow(`Required loopback fixture unavailable (${code})`);
    vi.runAllTimers();
    await rejected;
    expect(server.close).toHaveBeenCalledOnce();
    expect(server.eventNames()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
