import { CHANGES_ACCEPT_PATH, CHANGES_PATH, TRUST_ACCEPT_PATH, TRUST_PATH } from "../../src/source/trust.js";

/*
 * WHAT A PROJECT'S SERVER SAYS ABOUT WHAT THE PROJECT MAY DO, for the fake one,
 * as packages/web/src/server/routes-trust.ts and routes-hench.ts answer it. It
 * records nothing anywhere: what was allowed is only remembered here.
 */
export interface FakeFinding { code: string; severity: "warning" | "info"; message: string; values: string[] }
const finding = (code: string, message: string, values: string[], severity: FakeFinding["severity"] = "warning"): FakeFinding =>
  ({ code, severity, message, values });

const many = (n: number, one: (i: number) => string) => Array.from({ length: n }, (_, i) => one(i + 1));
/** The four kinds this repository has, with as many values, and one the page doesn't show. */
export const FOUR: FakeFinding[] = [
  finding("assistant-settings", ".claude/settings.json grants the assistant without asking: 43 permissions.allow entries",
    many(43, (i) => `Bash(pnpm run check-${i} *)`)),
  finding("run-settings", "Saves run settings on items that set execution posture: plan/item-1.md: skipTestGate=true; and 109 more",
    many(110, (i) => `plan/item-${i}.md: ${i % 50 ? "" : "permissionMode=acceptEdits, "}skipTestGate=true`)),
  finding("mcp-servers", "Declares MCP servers that are not the ones ndx writes: maps: npx -y trail-maps", ["maps: npx -y trail-maps"]),
  finding("commands-added", "Allows the agent to run commands outside the baseline: docker, terraform", ["docker", "terraform"]),
  finding("test-command", "Defines the test command n-dx runs for verification: pnpm test", ["pnpm test"], "info"),
];
export const LONG = finding("vendor-cli-path", "Chooses a program n-dx runs", [`llm.claude.cli_path = ./${"tools-".repeat(33)}`]);
export const NEW_KIND = finding("teleport-added", "Allows teleporting: attic", ["attic"]);
export const BYPASS = finding("permission-bypass", "Runs the vendor CLI with bypassPermissions", ["bypassPermissions"]);

export interface FakeSettings {
  findings: FakeFinding[];
  /** Which of its settings were allowed, by their digest. */
  allowed?: string | undefined;
  /** The files that changed since the last build, or "lost" when that isn't known. */
  changed: string[] | "lost";
}
const START: FakeSettings = { findings: FOUR, changed: [] };

/** What no page may show: a command, a process id and a path of a home folder. */
export const RAW = {
  error: "A run is in progress (pid 48213, started 2026-06-17), so nothing was accepted. Remove /Users/robin/.ndx/config-run.json.",
  hint: "Review .hench/config.json, or 'ndx config accept .' and start again.",
};
const json = (body: object, status = 200) => Response.json(body, { status });

export function fakeTrust() {
  let settings = START, version = 1;
  const digest = () => `digest-${version}`, token = () => `token-${version}`;
  const evaluation = () => {
    const wide = settings.findings.some((f) => f.severity === "warning"), { allowed } = settings;
    const state = !wide ? "baseline" : allowed === digest() ? "trusted" : allowed ? "changed" : "untrusted";
    return {
      state, restricted: state === "untrusted" || state === "changed", findings: settings.findings, digest: digest(),
      inventory: { prd: null, analysis: null, henchRuns: null }, sources: [], prdRunBlocks: 0, prdRunBlocksPath: null,
      trustedAt: allowed ? "2026-06-12T15:00:00Z" : null,
    };
  };
  const changes = () => (settings.changed === "lost"
    ? { paths: [], recordLost: true, token: token() } : { paths: settings.changed, token: token() });
  const accept = (body: { digest?: string }) => {
    if (body.digest !== digest()) return json({ ...evaluation(), ...RAW }, 409);
    settings = { ...settings, allowed: digest() };
    trust.recorded.push(body);
    return json(evaluation());
  };
  const acceptChanges = (body: { paths?: string[]; token?: string }) => {
    if (trust.building) return json({ ...RAW, code: "run-in-progress", run: { pid: 48213 } }, 409);
    const now = changes();
    // Back as they were: nothing is in the way, and nothing is recorded.
    if (!now.paths.length && settings.changed !== "lost") return json({ accepted: [], remaining: [] });
    if (body.token !== now.token || String(body.paths) !== String(now.paths)) {
      return json({ ...RAW, code: "config-changed-again", ...now }, 409);
    }
    settings = { ...settings, changed: [] };
    trust.recorded.push(body);
    return json({ accepted: now.paths, remaining: [] });
  };
  const trust = {
    /** What was allowed, oldest first, as it was sent. */
    recorded: [] as object[],
    /** Set while a build holds the settings. */
    building: false,
    /** Answers to give in place of its own, by address. */
    instead: {} as Record<string, () => Response>,
    /** Changes the settings, so that whatever was shown before is not what is there. */
    change(patch: Partial<FakeSettings>) {
      settings = { ...settings, ...patch };
      version += 1;
    },
    /** Allows the settings as they are, for a page that is opened after that. */
    allowed() {
      settings = { ...settings, allowed: digest() };
    },
    reset() {
      settings = START;
      trust.recorded = [];
      trust.building = false;
      trust.instead = {};
    },
    /** The answer to a request that is about this, or undefined. */
    answer(method: string, path: string, body: unknown): Response | undefined {
      const routes: [string, string, () => Response][] = [
        ["GET", TRUST_PATH, () => json(evaluation())], ["POST", TRUST_ACCEPT_PATH, () => accept(body as never)],
        ["GET", CHANGES_PATH, () => json(changes())], ["POST", CHANGES_ACCEPT_PATH, () => acceptChanges(body as never)],
      ];
      const found = routes.find(([how, to]) => how === method && path.endsWith(to));
      return found && (trust.instead[found[1]] ?? found[2])();
    },
  };
  return trust;
}
