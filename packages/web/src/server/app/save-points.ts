/**
 * Save points of the project's folder, and setting aside and bringing back what
 * a stopped step left. hench does it (`hench save-points`); this starts its CLI
 * and reads the answer. A refusal comes back as hench says it: a code, a
 * sentence and the files. Without an answer nothing is taken for done.
 *
 * @module web/server/app/save-points
 */

import { exec } from "@n-dx/llm-client";
import { resolveOwnPackageCli, type CliInvocation } from "../own-cli.js";

/** Copying and comparing a very large folder takes minutes, and stopping it halfway helps nobody. */
const TIMEOUT_MS = 30 * 60_000;
/** Room for the names of very many files. */
const MOST_OUTPUT = 64 * 1024 * 1024;

export interface NotDone {
  ok: false;
  /** hench's word for why, or `no-answer`: it is not known what was done. */
  code: string;
  /** For people. */
  said: string;
  /** The files it is about, repository-relative. */
  files: string[];
}

export interface Saved {
  ok: true;
  id: string;
  request: string;
  /** The commit the folder was at; null before the first one. */
  head: string | null;
  files: string[];
  /** Git repositories inside the project the save point does not hold. */
  notHeld: string[];
}

export interface SetAside {
  ok: true;
  /** The save point that holds what the step did; null when it left nothing unsaved. */
  aside: string | null;
  files: string[];
  /** Those of them the build's own record does not name. */
  unnamed: string[];
}

export interface BroughtBack {
  ok: true;
  id: string;
  files: string[];
  /** Files that stay as they are now, because somebody changed them since the step was set aside. */
  kept: string[];
}

export interface HalfDone {
  /** The save point that holds the step: bringing it back makes the step whole again. */
  aside: string;
  /** The save point from before the step: setting it aside again finishes it. */
  before: string;
  request: string;
}

type Fields = Record<string, unknown>;

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.every((name) => typeof name === "string");

function parse(text: string): Fields | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? value as Fields : undefined;
  } catch {
    // Not an answer; the caller says so.
    return undefined;
  }
}

const noAnswer = (reason: string): NotDone =>
  ({ ok: false, code: "no-answer", said: `n-dx could not find out whether it worked: ${reason.trim().replace(/\.$/, "")}.`, files: [] });

async function ask<T extends { ok: true }>(
  projectDir: string, args: string[], isDone: (answer: Fields) => boolean, cli: CliInvocation,
): Promise<T | NotDone> {
  const result = await exec(cli.bin, [...cli.args, "save-points", ...args, "--format=json", projectDir], {
    cwd: projectDir, timeout: TIMEOUT_MS, maxBuffer: MOST_OUTPUT,
  });
  if (!result.launched) return noAnswer(`hench could not be started (${result.error?.message ?? "no reason given"})`);
  const answer = parse(result.stdout);
  if (answer?.ok === false && isText(answer.code) && isText(answer.said) && isNames(answer.files)) {
    return { ok: false, code: answer.code, said: answer.said, files: answer.files };
  }
  if (result.exitCode === 0 && answer?.ok === true && isDone(answer)) return answer as T;
  const last = result.stderr.trim().split("\n").at(-1);
  if (result.exitCode === 0) return noAnswer("hench gave no answer that can be read");
  if (result.exitCode === null) return noAnswer("hench was stopped before it had finished");
  return noAnswer(`hench ended with an error${last ? ` (${last})` : ""}`);
}

const hench = (): CliInvocation => resolveOwnPackageCli("@n-dx/hench", "hench", "hench");

/** Keep a copy of the folder's unsaved files before a build of `request`. */
export function savePoint(projectDir: string, request: string, cli = hench()): Promise<Saved | NotDone> {
  return ask(projectDir, ["save", `--for=${request}`], ({ id, head, files, notHeld, ...answer }) => (
    isText(id) && answer.request === request && (head === null || isText(head)) && isNames(files) && isNames(notHeld)
  ), cli);
}

/** Set aside what a stopped step left unsaved since the save point `before`. `run` is the step's build. */
export function setStepAside(projectDir: string, before: string, run?: string, cli = hench()): Promise<SetAside | NotDone> {
  return ask(projectDir, ["set-aside", before, ...(run ? [`--run=${run}`] : [])], ({ aside, files, unnamed }) => (
    (aside === null || isText(aside)) && isNames(files) && isNames(unnamed)
  ), cli);
}

/** Steps of this folder that were being set aside when n-dx or the computer ended, and are only partly out of it. */
export async function halfDoneSteps(projectDir: string, cli = hench()): Promise<{ ok: true; steps: HalfDone[] } | NotDone> {
  const isPoint = (point: unknown): point is Fields => typeof point === "object" && point !== null;
  const answer = await ask<{ ok: true; savePoints: Fields[] }>(projectDir, ["list"], ({ savePoints }) => (
    Array.isArray(savePoints) && savePoints.every(isPoint)
  ), cli);
  if (!answer.ok) return answer;
  return {
    ok: true,
    steps: answer.savePoints.flatMap(({ unfinished, here, id, before, request }) => (
      unfinished === true && here === true && isText(id) && isText(before) && isText(request) ? [{ aside: id, before, request }] : [])),
  };
}

/** Put what was set aside in the save point `aside` in the folder again. */
export function bringBackStep(projectDir: string, aside: string, cli = hench()): Promise<BroughtBack | NotDone> {
  return ask(projectDir, ["bring-back", aside], ({ id, files, kept }) => (
    id === aside && isNames(files) && isNames(kept)
  ), cli);
}
