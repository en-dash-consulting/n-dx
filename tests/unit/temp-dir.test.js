/**
 * tests/temp-dir.mjs downgrades a failed removal to a warning only on Windows
 * and only for the lock errors a held handle gives (EBUSY, EPERM, ENOTEMPTY).
 * Anything else, and anything on POSIX, fails the test that called it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fsFail = vi.hoisted(() => ({ error: null }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    rmSync: (...args) => {
      if (fsFail.error) throw fsFail.error;
      return actual.rmSync(...args);
    },
  };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    rm: async (...args) => {
      if (fsFail.error) throw fsFail.error;
      return actual.rm(...args);
    },
  };
});

const { removeTempDir, removeTempDirSync, WINDOWS_LOCK_CODES } = await import("../temp-dir.mjs");

const platform = Object.getOwnPropertyDescriptor(process, "platform");
const setPlatform = (value) => Object.defineProperty(process, "platform", { ...platform, value });
const coded = (code) => Object.assign(new Error(`${code}: simulated, rmdir 'C:\\Temp\\x'`), { code });

/** Each helper as an async call, so one table covers both. */
const HELPERS = {
  removeTempDir: (dir) => removeTempDir(dir),
  removeTempDirSync: async (dir) => removeTempDirSync(dir),
};

let warn;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  fsFail.error = null;
  Object.defineProperty(process, "platform", platform);
  warn.mockRestore();
});

describe.each(Object.entries(HELPERS))("%s", (_name, remove) => {
  it("lists exactly the Windows lock codes", () => {
    expect(WINDOWS_LOCK_CODES).toEqual(["EBUSY", "EPERM", "ENOTEMPTY"]);
  });

  it.each(["EBUSY", "EPERM", "ENOTEMPTY"])("warns and resolves on %s on win32", async (code) => {
    setPlatform("win32");
    fsFail.error = coded(code);
    await expect(remove("C:\\Temp\\x")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain(code);
  });

  it.each([
    ["EACCES on win32", "win32", () => coded("EACCES")],
    ["EMFILE on win32", "win32", () => coded("EMFILE")],
    ["an error with no code on win32", "win32", () => new Error("no code")],
    ["EBUSY on linux", "linux", () => coded("EBUSY")],
    ["EBUSY on darwin", "darwin", () => coded("EBUSY")],
  ])("throws on %s", async (_label, os, error) => {
    setPlatform(os);
    const thrown = error();
    fsFail.error = thrown;
    await expect(remove("C:\\Temp\\x")).rejects.toBe(thrown);
    expect(warn).not.toHaveBeenCalled();
  });

  it("throws on an invalid path on win32", async () => {
    setPlatform("win32");
    await expect(remove(undefined)).rejects.toMatchObject({ code: "ERR_INVALID_ARG_TYPE" });
    expect(warn).not.toHaveBeenCalled();
  });
});
