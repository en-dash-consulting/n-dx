/**
 * What a started step would stop at a second later, asked before it starts: the
 * start route's own rules, hench's list (`--resolve`), and whether the AI can
 * work. Starts no build and changes nothing.
 *
 * @module web/server/app/build-check
 */

import { execCli, parseLLMConfig } from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";
import type { BuildRisk, ToSave } from "../../shared/index.js";
import { readEffectiveNdxConfig } from "../effective-agent-config.js";
import { taskExecutionRefusal } from "../routes-hench.js";
import { resolveTaskRun } from "../routes-hench-prep.js";
import type { ServerContext } from "../types.js";
import { assistantsNow, runsNow } from "./app-groups.js";
import { ASSISTANTS, type AssistantId } from "./assistants.js";
import { whenStarted } from "./build-folder.js";
import { checkedOf, fromCheck, fromRoute, noTests, notStarted, planUsedUp, signedOut, type Asked } from "./build-refusals.js";
import { buildsIn } from "./build-store.js";
import { canBeSaved } from "./hench-unsaved.js";
import { ActRefused } from "./refusal.js";
import { filesOf, savedOf, stagedOf } from "./stop-refusals.js";

/** Its own sign-in check asks no model, and answers in about a second. */
const STATUS_MS = 15_000;

/** The options of this build's starts. Never saved, and never one that lets it build on top of what is staged. */
export function optionsOf(without: readonly BuildRisk[]): Record<string, true> {
  return {
    ...(without.includes("unsaved-work") ? { keepUnsaved: true } : {}),
    ...(without.includes("no-tests") ? { skipTestGate: true } : {}),
  };
}

/**
 * What the start route would answer now, as a refusal, or null. `asPending`
 * where the caller is going to release a step that is blocked or was given up on.
 */
export async function routeRefusal(ctx: ServerContext, asked: Asked, step: string, asPending = false): Promise<ActRefused | null> {
  const answer = await taskExecutionRefusal(ctx, { taskId: step, options: optionsOf(asked.without) }, { asPending });
  return answer && readAnswer(ctx, asked, answer.status, answer.body);
}

/** An answer of the start route as a refusal. What it said itself goes to the log only. */
export async function readAnswer(
  ctx: ServerContext, asked: Asked, status: number, body: Record<string, unknown>,
): Promise<ActRefused | null> {
  const runs = isRecord(body.run) ? await runsNow(ctx, new Date()) : [];
  const refusal = fromRoute(asked, status, body, (id) => whenStarted(runs.find((run) => run.id === id)));
  if (refusal) console.warn(`[app-build] a build was refused (${status}): ${String(body.error ?? "no reason given")}`);
  return refusal;
}

/** Everything hench and the AI would stop at, the risks a person can accept last. */
export async function aheadRefusal(ctx: ServerContext, asked: Asked, step: string): Promise<ActRefused | null> {
  const answer = await resolveTaskRun(ctx, step, optionsOf(asked.without));
  if (!answer.ok) {
    console.warn(`[app-build] what a build would run into could not be found out: ${answer.failure}`);
    return notStarted(asked);
  }
  const { refusals, warnings, vendor } = checkedOf(answer.resolution);
  for (const { code, message } of refusals) console.warn(`[app-build] a build would be refused (${code}): ${message}`);
  const ai = ASSISTANTS.find(([id]) => id === vendor);
  const hard = fromCheck(asked, refusals.filter((r) => r.code !== "dirty-tree"), ai?.[1] ?? "The AI");
  if (hard) return hard;
  const cantWork = ai ? await aiRefusal(ctx, asked, ai) : null;
  if (cantWork) return cantWork;
  const unsaved = fromCheck(asked, refusals, "");
  if (unsaved) {
    // What a build changed of the person's own is decided on first, whichever request it was for.
    const unsettled = new Set(buildsIn(ctx).flatMap(({ kept }) => [...filesOf(kept), ...savedOf(kept), ...stagedOf(kept)]));
    return withFilesToSave(unsaved, await canBeSaved(ctx.projectDir, unsettled));
  }
  return warnings.includes("no-test-command") && !asked.without.includes("no-tests") ? noTests(asked) : null;
}

function withFilesToSave({ status, reply: { ok: _ok, said, ways, ...more } }: ActRefused, canSave: ToSave | undefined): ActRefused {
  return new ActRefused(status, said, ways, { ...more, ...(canSave ? { canSave } : {}) });
}

/** By the rule the pages show the AI by. When it isn't certain, the build starts and finds out. */
async function aiRefusal(ctx: ServerContext, asked: Asked, [id, label]: (typeof ASSISTANTS)[number]): Promise<ActRefused | null> {
  const known = (await assistantsNow(ctx, new Date())).find((node) => node.id === id);
  if (known?.state === "at its limit" && typeof known.until === "string") return planUsedUp(label, known.until);
  return known?.state === "signed out" && await isSignedOut(ctx.projectDir, id) ? signedOut(asked, label) : null;
}

const STATUS: Record<AssistantId, { args: string[]; saysNo(output: string): boolean }> = {
  claude: { args: ["auth", "status"], saysNo: (output) => /"loggedIn"\s*:\s*false/.test(output) },
  codex: { args: ["login", "status"], saysNo: (output) => /\bnot logged in\b/i.test(output) },
};

/** What the AI's own program says of its sign-in now. Only a clear no counts. */
async function isSignedOut(projectDir: string, id: AssistantId): Promise<boolean> {
  const program = parseLLMConfig(readEffectiveNdxConfig(projectDir))[id]?.cli_path || id;
  const { args, saysNo } = STATUS[id];
  const { stdout, stderr, launched } = await execCli(program, args, { cwd: projectDir, timeout: STATUS_MS, logInvocation: false });
  return launched && saysNo(`${stdout}\n${stderr}`);
}
