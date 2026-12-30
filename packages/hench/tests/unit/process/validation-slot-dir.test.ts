import { describe, it, expect, vi, afterEach } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createHostIdentityCache,
  hostIdentity,
  HostIdentityLookupError,
  LINUX_MACHINE_ID_FILES,
  LOOKUP_RETRY_AFTER_MS,
  peekValidationSlotDir,
  readHostIdentity,
  resolveValidationSlotDir,
  runLookup,
  validationSlotHostDirname,
  type HostIdentity,
  type HostIdentitySources,
  type LookupRun,
} from "../../../src/process/validation-slot-dir.js";
import { VALIDATION_SLOT_DIR_ENV, VALIDATION_SLOT_DIRNAME } from "../../../src/process/validation-slot.js";

const LINUX_ID = "0123456789abcdef0123456789abcdef";
const MAC_UUID = "7A1B2C3D-4E5F-6071-8293-A4B5C6D7E8F9";
const WIN_GUID = "a1b2c3d4-e5f6-4789-abcd-ef0123456789";

const IOREG_OUTPUT = `+-o J316sAP  <class IOPlatformExpertDevice, id 0x100000226, registered, matched, active, busy 0 (2 ms), retain 39>
    {
      "IOPlatformSerialNumber" = "C02XXXXXXX"
      "IOPlatformUUID" = "${MAC_UUID}"
      "model" = <"MacBookPro18,1">
    }
`;

const REG_OUTPUT = `
HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography
    MachineGuid    REG_SZ    ${WIN_GUID}

`;

/** Sources where nothing is readable unless a case supplies it. */
function sources(overrides: Partial<HostIdentitySources>): HostIdentitySources & { runs: string[][] } {
  const runs: string[][] = [];
  return {
    platform: "linux",
    readFile: async (path) => {
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    },
    run: async () => ({ kind: "missing" }),
    hostname: () => "Ryans-MBP.local",
    ...overrides,
    runs,
  };
}

const exited = (stdout: string, exitCode = 0): LookupRun => ({ kind: "exited", exitCode, stdout });

function recordingRun(stdout: string, runs: string[][]): HostIdentitySources["run"] {
  return async (file, args) => {
    runs.push([file, ...args]);
    return exited(stdout);
  };
}

const fsError = (code: string) => Object.assign(new Error(`${code}: machine-id`), { code });
const throwsFs = (code: string) => async (): Promise<string> => {
  throw fsError(code);
};

describe("readHostIdentity", () => {
  it("reads /etc/machine-id on Linux", async () => {
    const src = sources({ readFile: async (path) => (path === "/etc/machine-id" ? `${LINUX_ID}\n` : "") });
    expect(await readHostIdentity(src)).toEqual({ kind: "machine", id: LINUX_ID });
  });

  it("falls back to /var/lib/dbus/machine-id when /etc/machine-id is missing or unset", async () => {
    for (const etc of [undefined, "", "uninitialized\n"]) {
      const src = sources({
        readFile: async (path) => {
          if (path === LINUX_MACHINE_ID_FILES[1]) return LINUX_ID;
          if (etc === undefined) throw fsError("ENOENT");
          return etc;
        },
      });
      expect(await readHostIdentity(src)).toEqual({ kind: "machine", id: LINUX_ID });
    }
  });

  it("reads IOPlatformUUID from ioreg on macOS, without a shell", async () => {
    const src = sources({ platform: "darwin" });
    src.run = recordingRun(IOREG_OUTPUT, src.runs);
    expect(await readHostIdentity(src)).toEqual({ kind: "machine", id: MAC_UUID });
    expect(src.runs).toEqual([["ioreg", "-rd1", "-c", "IOPlatformExpertDevice"]]);
  });

  it("reads MachineGuid from the registry on Windows", async () => {
    const src = sources({ platform: "win32" });
    src.run = recordingRun(REG_OUTPUT, src.runs);
    expect(await readHostIdentity(src)).toEqual({ kind: "machine", id: WIN_GUID });
    expect(src.runs).toEqual([["reg", "query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"]]);
  });

  it("uses the hostname when the host has no machine-id source", async () => {
    const cases: HostIdentitySources[] = [
      sources({ platform: "linux" }), // both files absent
      sources({ platform: "linux", readFile: throwsFs("ENOTDIR") }),
      sources({ platform: "linux", readFile: async () => "uninitialized\n" }),
      sources({ platform: "darwin" }), // no ioreg binary
      sources({ platform: "darwin", run: async () => exited("no uuid here") }),
      sources({ platform: "win32" }),
      sources({ platform: "freebsd" }),
    ];
    for (const src of cases) {
      expect(await readHostIdentity(src)).toEqual({ kind: "hostname", id: "Ryans-MBP.local" });
    }
  });

  it("rejects a transient failure naming the lookup, and never answers with the hostname", async () => {
    const cases: [HostIdentitySources, RegExp][] = [
      [
        sources({ platform: "darwin", run: async () => ({ kind: "failed", reason: "Command timed out after 10000ms" }) }),
        /running ioreg -rd1 -c IOPlatformExpertDevice: Command timed out after 10000ms/,
      ],
      [sources({ platform: "darwin", run: async () => ({ kind: "failed", reason: "spawn EAGAIN" }) }), /spawn EAGAIN/],
      [sources({ platform: "win32", run: async () => exited("", 1) }), /running reg query .*: exited with code 1/],
      [sources({ platform: "linux", readFile: throwsFs("EIO") }), /reading \/etc\/machine-id: EIO/],
    ];
    for (const [src, message] of cases) {
      const read = readHostIdentity(src);
      await expect(read).rejects.toBeInstanceOf(HostIdentityLookupError);
      await expect(read).rejects.toThrow(message);
    }
  });

  it("takes an id a command printed before exiting non-zero", async () => {
    const src = sources({ platform: "darwin", run: async () => exited(IOREG_OUTPUT, 1) });
    expect(await readHostIdentity(src)).toEqual({ kind: "machine", id: MAC_UUID });
  });

  it("takes the second Linux file's id when the first could not be read", async () => {
    const src = sources({
      readFile: async (path) => {
        if (path === LINUX_MACHINE_ID_FILES[0]) throw fsError("EIO");
        return LINUX_ID;
      },
    });
    expect(await readHostIdentity(src)).toEqual({ kind: "machine", id: LINUX_ID });
  });
});

describe("runLookup", () => {
  const node = process.execPath;

  it("reports a command's exit code and stdout, zero or not", async () => {
    expect(await runLookup(node, ["-e", "process.stdout.write('id'); process.exit(0)"])).toEqual(exited("id"));
    expect(await runLookup(node, ["-e", "process.exit(3)"])).toEqual(exited("", 3));
  });

  it("reports a missing binary as missing, so the host has no source", async () => {
    expect(await runLookup(join(tmpdir(), "ndx-no-such-lookup-binary"), [])).toEqual({ kind: "missing" });
  });

  // A real process outliving its timeout is in
  // tests/integration/validation-slot-lookup-timeout.test.ts: stopping it
  // waits on the process group, which is not unit work. Here exec's result for
  // that case is faked: launched, no exit code, a timeout error.
  describe("given exec's result for a command it timed out", () => {
    afterEach(() => {
      vi.doUnmock("../../../src/process/exec.js");
      vi.resetModules();
    });

    it("reports a timeout as failed, never as missing or an exit", async () => {
      const timedOut = Object.assign(new Error(`Command timed out after 200ms: ${node} -e`), {
        code: "ETIMEDOUT",
        killed: true,
      });
      vi.resetModules();
      vi.doMock("../../../src/process/exec.js", () => ({
        exec: async () => ({ stdout: "", stderr: "", exitCode: null, error: timedOut, launched: true }),
      }));
      const { runLookup: lookup } = await import("../../../src/process/validation-slot-dir.js");
      const run = await lookup(node, ["-e", "setTimeout(() => {}, 30000)"], 200);
      expect(run.kind).toBe("failed");
      if (run.kind === "failed") expect(run.reason).toMatch(/timed out/);
    });
  });
});

/** Darwin sources answering each `ioreg` run with the next of `results`, counting runs. */
function scriptedIoreg(results: LookupRun[]): HostIdentitySources & { runs: string[][] } {
  const src = sources({ platform: "darwin" });
  src.run = async (file, args) => {
    src.runs.push([file, ...args]);
    return results.shift() ?? exited("");
  };
  return src;
}

const TIMED_OUT: LookupRun = { kind: "failed", reason: "Command timed out after 10000ms" };

describe("createHostIdentityCache", () => {
  it("remembers a transient failure for 60 s without running the lookup again, then retries and gets the machine id", async () => {
    const src = scriptedIoreg([TIMED_OUT, exited(IOREG_OUTPUT)]);
    let clock = 1_000;
    const identity = createHostIdentityCache(src, { now: () => clock });
    await expect(identity()).rejects.toBeInstanceOf(HostIdentityLookupError);
    clock += LOOKUP_RETRY_AFTER_MS - 1;
    await expect(identity()).rejects.toBeInstanceOf(HostIdentityLookupError);
    expect(src.runs).toHaveLength(1);
    clock += 1;
    expect(await identity()).toEqual({ kind: "machine", id: MAC_UUID });
    expect(await identity()).toEqual({ kind: "machine", id: MAC_UUID });
    expect(src.runs).toHaveLength(2);
  });

  it("never keeps a transient failure as the hostname", async () => {
    const src = scriptedIoreg([TIMED_OUT, exited(IOREG_OUTPUT)]);
    let clock = 0;
    const identity = createHostIdentityCache(src, { now: () => clock });
    await expect(identity()).rejects.toThrow(/it is read again after 60 s/);
    expect(identity.peek()).toBeUndefined();
    clock = LOOKUP_RETRY_AFTER_MS;
    expect(await identity()).toEqual({ kind: "machine", id: MAC_UUID });
  });

  it("peek returns at once: undefined while a lookup runs, then the identity, and starts at most one lookup", async () => {
    let answer: (run: LookupRun) => void = () => {};
    const src = sources({ platform: "darwin" });
    src.run = (file, args) => {
      src.runs.push([file, ...args]);
      return new Promise((resolve) => { answer = resolve; });
    };
    const identity = createHostIdentityCache(src);
    expect(identity.peek()).toBeUndefined();
    expect(identity.peek()).toBeUndefined();
    await vi.waitFor(() => expect(src.runs).toHaveLength(1));
    answer(exited(IOREG_OUTPUT));
    await identity();
    expect(identity.peek()).toEqual({ kind: "machine", id: MAC_UUID });
    expect(src.runs).toHaveLength(1);
  });

  it("peek starts no lookup while a failure is remembered", async () => {
    const src = scriptedIoreg([TIMED_OUT, exited(IOREG_OUTPUT)]);
    let clock = 0;
    const identity = createHostIdentityCache(src, { now: () => clock });
    expect(identity.peek()).toBeUndefined();
    await expect(identity()).rejects.toBeInstanceOf(HostIdentityLookupError);
    expect(identity.peek()).toBeUndefined();
    expect(identity.peek()).toBeUndefined();
    expect(src.runs).toHaveLength(1);
    clock = LOOKUP_RETRY_AFTER_MS;
    expect(identity.peek()).toBeUndefined();
    await identity();
    expect(src.runs).toHaveLength(2);
    expect(identity.peek()).toEqual({ kind: "machine", id: MAC_UUID });
  });

  it("keeps a no-source answer: the hostname is read once", async () => {
    let lookups = 0;
    const src = sources({
      platform: "darwin",
      run: async () => {
        lookups++;
        return { kind: "missing" };
      },
    });
    const identity = createHostIdentityCache(src);
    const first = identity();
    expect(identity()).toBe(first);
    expect(await first).toEqual({ kind: "hostname", id: "Ryans-MBP.local" });
    expect(await identity()).toEqual({ kind: "hostname", id: "Ryans-MBP.local" });
    expect(lookups).toBe(1);
  });
});

describe("hostIdentity", () => {
  it("reads once per process", async () => {
    const first = hostIdentity();
    expect(hostIdentity()).toBe(first);
    expect((await first).id).not.toBe("");
  });
});

describe("validationSlotHostDirname", () => {
  it("is m- or h- and 16 hex characters, never the raw id", () => {
    const machine = validationSlotHostDirname({ kind: "machine", id: MAC_UUID });
    const host = validationSlotHostDirname({ kind: "hostname", id: "Ryans-MBP.local" });
    expect(machine).toMatch(/^m-[0-9a-f]{16}$/);
    expect(host).toMatch(/^h-[0-9a-f]{16}$/);
    for (const name of [machine, host]) {
      expect(name.toLowerCase()).not.toContain(MAC_UUID.toLowerCase().slice(0, 8));
      expect(name.toLowerCase()).not.toContain("ryans");
    }
  });

  it("ignores case and surrounding whitespace, and keeps a machine apart from a hostname with the same text", () => {
    expect(validationSlotHostDirname({ kind: "machine", id: ` ${MAC_UUID.toLowerCase()}\n` })).toBe(
      validationSlotHostDirname({ kind: "machine", id: MAC_UUID }),
    );
    expect(validationSlotHostDirname({ kind: "hostname", id: MAC_UUID })).not.toBe(
      validationSlotHostDirname({ kind: "machine", id: MAC_UUID }),
    );
  });

  it("names an empty hostname inside the slot root, never the root or its parent", () => {
    expect(validationSlotHostDirname({ kind: "hostname", id: "" })).toMatch(/^h-[0-9a-f]{16}$/);
  });
});

describe("resolveValidationSlotDir", () => {
  const home = join(tmpdir(), "ndx-home");

  it("is the host directory under validation-slot in the ndx home the environment names", async () => {
    const identity: HostIdentity = { kind: "machine", id: LINUX_ID };
    expect(await resolveValidationSlotDir({ NDX_HOME: home }, identity)).toBe(
      join(home, VALIDATION_SLOT_DIRNAME, validationSlotHostDirname(identity)),
    );
    expect(await resolveValidationSlotDir({ NDX_HOME: home })).toBe(
      join(home, VALIDATION_SLOT_DIRNAME, validationSlotHostDirname(await hostIdentity())),
    );
  });

  it("agrees across a hostname change when the machine id is the same", async () => {
    const before = sources({ platform: "darwin", run: async () => exited(IOREG_OUTPUT), hostname: () => "ryans-mbp.local" });
    const after = sources({ platform: "darwin", run: async () => exited(IOREG_OUTPUT), hostname: () => "ryans-mbp.lan" });
    expect(await resolveValidationSlotDir({ NDX_HOME: home }, await readHostIdentity(before))).toBe(
      await resolveValidationSlotDir({ NDX_HOME: home }, await readHostIdentity(after)),
    );
  });

  it("gives machines sharing one ndx home separate directories", async () => {
    expect(await resolveValidationSlotDir({ NDX_HOME: home }, { kind: "machine", id: LINUX_ID })).not.toBe(
      await resolveValidationSlotDir({ NDX_HOME: home }, { kind: "machine", id: WIN_GUID }),
    );
  });

  it("uses an absolute NDX_VALIDATION_SLOT_DIR without a token, and runs no lookup", async () => {
    const handed = join(tmpdir(), "handed-slot");
    const failing = async (): Promise<HostIdentity> => {
      throw new HostIdentityLookupError("running ioreg -rd1 -c IOPlatformExpertDevice", "exited with code 1");
    };
    expect(await resolveValidationSlotDir({ NDX_HOME: home, [VALIDATION_SLOT_DIR_ENV]: handed }, failing)).toBe(handed);
    expect(peekValidationSlotDir({ NDX_HOME: home, [VALIDATION_SLOT_DIR_ENV]: handed }, { peek: () => { throw new Error("looked up"); } }))
      .toBe(handed);
  });

  it("ignores a relative NDX_VALIDATION_SLOT_DIR", async () => {
    const identity: HostIdentity = { kind: "machine", id: LINUX_ID };
    expect(await resolveValidationSlotDir({ NDX_HOME: home, [VALIDATION_SLOT_DIR_ENV]: "slot" }, identity)).toBe(
      join(home, VALIDATION_SLOT_DIRNAME, validationSlotHostDirname(identity)),
    );
  });
});

describe("peekValidationSlotDir", () => {
  const home = join(tmpdir(), "ndx-home");

  it("is undefined until the identity is known, then the host directory", () => {
    expect(peekValidationSlotDir({ NDX_HOME: home }, { peek: () => undefined })).toBeUndefined();
    const identity: HostIdentity = { kind: "machine", id: LINUX_ID };
    expect(peekValidationSlotDir({ NDX_HOME: home }, { peek: () => identity })).toBe(
      join(home, VALIDATION_SLOT_DIRNAME, validationSlotHostDirname(identity)),
    );
  });
});
