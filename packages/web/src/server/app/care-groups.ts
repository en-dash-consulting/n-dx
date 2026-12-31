/**
 * The groups about the code, the AIs and this computer. Each is read on its
 * own, in the background and with its own time limit (`reading.ts`), so one
 * that is slow or fails is a gap and the rest still answers.
 *
 * @module web/server/app/care-groups
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import {
  DEFAULT_LLM_VENDOR, isBareCommandName, parseLLMConfig, resolveCommandOnPath, resolveLayout, resolveVendorAuth, type LLMConfig,
} from "@n-dx/llm-client";
import { hubPidPath, loadRegistry, readHubPidFile, registryPath, resolveHubHome } from "../../hub/index.js";
import { readEffectiveNdxConfig } from "../effective-agent-config.js";
import { dashboardExecutionsFor } from "../routes-hench.js";
import { readRunDigests, readWorktrees, removalRefusal, type WorktreeEntry } from "../routes-worktrees.js";
import { collectLiveLocks, judgeRunLiveness, livenessInputOf, locksDirOf } from "../run-liveness.js";
import { isPidAlive } from "../run-staleness.js";
import type { ServerContext } from "../types.js";
import {
  ASSISTANTS, composeAssistants, momentsOf, troublesOf, type AssistantFacts, type AssistantId, type AssistantsHere,
} from "./assistants.js";
import type { JudgedRun } from "./builds.js";
import { codeGap, composeCode, readCode } from "./code.js";
import { codexSessionsDir, readCodexWeek } from "./codex-week.js";
import {
  composeComputer, copyName, MemoryInUse, type BuildFacts, type ComputerFacts, type CopyFacts, type ServerFacts,
} from "./computer.js";
import { groupOf, type Group, type GroupRecords } from "./group.js";
import { Kept, type ReadFiles } from "./kept.js";
import type { PlanFigure } from "./plan-limit.js";
import { Reading } from "./reading.js";

/** What no file tells of, such as a program that was installed, is looked at this often. */
const LOOK_AGAIN_MS = 60_000;

/** One workspace's readings of its code. */
export class CodeGroup {
  private readonly reading = new Reading<GroupRecords | null>("the code's analysis", { limitMs: 1_000 });
  private readonly group = new Kept<Group>();

  async get(ctx: ServerContext, now: number): Promise<Group> {
    const read = await this.reading.get(ctx.svDir, now, async (files) => {
      const analysis = await readCode(ctx.svDir, files);
      // Composed here, so an analysis that is not as it should be is one that could not be read.
      return analysis && composeCode(analysis);
    });
    return (await this.group.get(read.id, () => groupOf(read.value ?? { nodes: [], edges: [], gaps: [codeGap(read.missing)] }))).value;
  }
}

/** The AIs, and how much of their plans is used. */
export class UsageGroup {
  private readonly here = new Reading<AssistantsHere>("the AIs on this computer", { limitMs: 500, staleMs: LOOK_AGAIN_MS });
  // Codex adds to its files all the while it works.
  private readonly codex = new Reading<PlanFigure | null>("Codex's record of its plan", { limitMs: 500, restMs: 10_000 });
  private readonly settings = new Kept<LLMConfig>();
  private readonly troubles = new Kept<AssistantFacts["troubles"]>();
  private readonly group = new Kept<Group>();

  async get(ctx: ServerContext, runs: readonly JudgedRun[], runsId: string, now: number): Promise<Group> {
    const sessions = codexSessionsDir();
    const [here, codex, troubles] = await Promise.all([
      this.here.get(ctx.projectDir, now, async (files) => {
        watchSettings(ctx.projectDir, files);
        // Kept apart, so looking for a program again reads no file again.
        const { value } = await this.settings.get(ctx.projectDir, (own) => {
          watchSettings(ctx.projectDir, own);
          return parseLLMConfig(readEffectiveNdxConfig(ctx.projectDir));
        });
        return lookForAssistants(ctx.projectDir, value);
      }),
      this.codex.get(sessions, now, (files) => readCodexWeek(sessions, files)),
      this.troubles.get(runsId, () => troublesOf(runs)),
    ]);
    const facts: AssistantFacts = {
      assistants: here.value, missing: here.missing,
      plans: { codex: { figure: codex.value, missing: codex.missing } }, troubles: troubles.value,
    };
    const passed = momentsOf(facts).map((moment) => moment <= now);
    return (await this.group.get(JSON.stringify([here.id, codex.id, runsId, passed]), () => groupOf(composeAssistants(facts, now)))).value;
  }
}

function watchSettings(projectDir: string, files: ReadFiles): void {
  const { configFile, localConfigFile } = resolveLayout(projectDir);
  files.watch(configFile);
  files.watch(localConfigFile);
}

/** Looks, and starts nothing: a program on the PATH, or a key somebody set. */
function lookForAssistants(projectDir: string, config: LLMConfig): AssistantsHere {
  const isHere = (id: AssistantId): boolean => {
    const program = config[id]?.cli_path || id;
    const found = isBareCommandName(program) ? resolveCommandOnPath(program, { projectDir }) !== null
      : isAbsolute(program) && existsSync(program);
    if (found) return true;
    const auth = resolveVendorAuth(id, config, { runHelpers: false });
    return auth.mode === "api" && (auth.key !== undefined || auth.storedKeyHeld);
  };
  return {
    here: Object.fromEntries(ASSISTANTS.map(([id]) => [id, isHere(id)])) as Record<AssistantId, boolean>,
    builds: config.vendor ?? DEFAULT_LLM_VENDOR,
  };
}

/** What the hub has on record. */
interface HubFacts {
  hub: { pid: number; port: number; startedAt: string } | null;
  /** The servers it started, of every project. */
  servers: ServerFacts[];
}

/** The other copies of the project, and what runs in them. */
interface CopiesFacts {
  copies: CopyFacts[];
  servers: ServerFacts[];
  builds: BuildFacts[];
  unclear: number;
}

/** What n-dx runs on this computer, and the project's copies on its disk. */
export class ComputerGroup {
  private readonly hub = new Reading<HubFacts>("the hub's records", { limitMs: 500 });
  // It asks git about every copy.
  private readonly copies = new Reading<CopiesFacts>("the copies of the project", { limitMs: 500, staleMs: LOOK_AGAIN_MS });
  private readonly memory = new MemoryInUse();
  private readonly group = new Kept<Group>();

  async get(ctx: ServerContext, name: string, runs: readonly JudgedRun[], now: number): Promise<Group> {
    const home = resolveHubHome();
    const [hub, copies] = await Promise.all([
      this.hub.get(home, now, (files) => readHub(home, files)),
      this.copies.get(ctx.projectDir, now, () => readCopies(ctx.projectDir)),
    ]);
    const registered = (hub.value?.servers ?? []).filter((s) => isPidAlive(s.pid));
    const known = new Set([process.pid, ...registered.map((s) => s.pid)]);
    const mine = new Set(dashboardExecutionsFor(ctx.projectDir).filter((e) => e.status === "running").map((e) => e.taskId));
    const here = buildsIn(runs, mine);
    const facts: ComputerFacts = {
      self: {
        name, memory: this.memory.gigabytes(now), registered: registered.some((s) => s.pid === process.pid),
        ...(ctx.port ? { port: ctx.port } : {}), ...(ctx.startedAt ? { startedAt: ctx.startedAt } : {}),
      },
      hub: hub.value?.hub && isPidAlive(hub.value.hub.pid) ? hub.value.hub : null,
      servers: [
        ...registered.filter((s) => s.pid !== process.pid),
        ...(copies.value?.servers ?? []).filter((s) => !known.has(s.pid) && isPidAlive(s.pid)),
      ],
      builds: [...here.builds, ...(copies.value?.builds ?? []).filter((b) => !runs.some((r) => r.id === b.id))],
      unclear: here.unclear + (copies.value?.unclear ?? 0),
      copies: copies.value?.copies ?? [],
      missing: { programs: hub.missing, copies: copies.missing },
    };
    return (await this.group.get(JSON.stringify(facts), () => groupOf(composeComputer(facts)))).value;
  }
}

type SeenRun = Pick<JudgedRun, "id" | "taskId" | "taskTitle" | "startedAt" | "pid" | "liveness">;

/** One that has no process to its name and might be running is only counted. */
function buildsIn(runs: readonly SeenRun[], mine: ReadonlySet<string>): Pick<CopiesFacts, "builds" | "unclear"> {
  const quiet = runs.filter((r) => r.liveness === "unknown");
  return {
    builds: [...runs.filter((r) => r.liveness === "live"), ...quiet.filter((r) => r.pid !== null)]
      .map((r) => ({ id: r.id, title: r.taskTitle, startedAt: r.startedAt, quiet: r.liveness === "unknown", mine: mine.has(r.taskId) })),
    unclear: quiet.filter((r) => r.pid === null).length,
  };
}

function readHub(home: string, files: ReadFiles): HubFacts {
  const [registry, pidFile] = [registryPath(home), hubPidPath(home)];
  files.watch(registry);
  files.watch(pidFile);
  // Its own reader takes a damaged file for an empty one.
  if (existsSync(registry)) JSON.parse(readFileSync(registry, "utf-8"));
  return {
    hub: readHubPidFile(pidFile),
    servers: Object.values(loadRegistry(registry).projects).flatMap((p): ServerFacts[] => (typeof p.pid === "number"
      ? [{
        pid: p.pid, port: p.port ?? null, name: p.name || copyName(null, p.repoRoot), of: "project",
        ...(p.pendingReplacement ? { old: true } : {}),
      }]
      : [])),
  };
}

async function readCopies(projectDir: string): Promise<CopiesFacts> {
  const entries = await readWorktrees(projectDir);
  // The reader answers with none both outside a repository and when git fails.
  if (entries.length === 0 && isInRepository(projectDir)) throw new Error("git did not list them");
  const others = entries.filter((e) => !e.bare && !e.isServed);
  const running = buildsIn(others.filter((e) => e.runs.running > 0).flatMap(runningIn), new Set());
  return {
    ...running,
    copies: entries.filter((e) => !e.bare && !e.isAnchor)
      .map((e) => ({ name: copyName(e.branch, e.path), inUse: removalRefusal(e) !== null, unsaved: e.dirty })),
    servers: others.flatMap((e): ServerFacts[] => (e.server.pid === null ? []
      : [{ pid: e.server.pid, port: e.server.port, name: copyName(e.branch, e.path), of: "copy" }])),
  };
}

function runningIn(entry: WorktreeEntry): SeenRun[] {
  const liveLocks = collectLiveLocks(locksDirOf(resolveLayout(entry.path).henchDir));
  const started = dashboardExecutionsFor(entry.path);
  return readRunDigests(entry.path).flatMap((run) => (run.status === "running" && run.id && run.taskId
    ? [{ ...run, id: run.id, taskId: run.taskId, liveness: judgeRunLiveness(livenessInputOf(run), { liveLocks }, started).liveness }]
    : []));
}

function isInRepository(dir: string): boolean {
  return existsSync(join(dir, ".git")) || (dirname(dir) !== dir && isInRepository(dirname(dir)));
}
