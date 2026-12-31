/**
 * Whether a build's commits are on the project's shared copy, as far as this
 * computer knows. No network call: the answer is as old as the last fetch.
 *
 * Git is asked in the background, and only when the branch, its upstream or
 * the commits asked about have changed. An answer that is not in yet is
 * "unknown", and the next poll has it. When git fails, the last answers stay
 * and it is asked again after a pause.
 *
 * @module web/server/app/where
 */

import { join } from "node:path";
import { exec } from "@n-dx/llm-client";
import type { WhereItIs } from "../../shared/index.js";
import { errorMessage } from "../response-utils.js";
import { stampOf } from "./kept.js";

const GIT_TIMEOUT_MS = 5_000;
/** How long to leave git alone after it failed. */
const RETRY_MS = 30_000;
/** Commits git is asked about at once: enough for the requests sent, within any command line's limit. */
const MOST_COMMITS = 400;
const SHA = /^[0-9a-f]{40,64}$/;

/** Asks git. Null when it ran and refused, as for a branch with no upstream; throws when it did not finish. */
export type AskGit = (projectDir: string, args: string[]) => Promise<string | null>;

const askGit: AskGit = async (projectDir, args) => {
  const result = await exec("git", args, {
    cwd: projectDir,
    timeout: GIT_TIMEOUT_MS,
    // A partial clone would otherwise fetch what it lacks.
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
  });
  if (!result.launched || result.exitCode === null) throw result.error ?? new Error(`git ${args[0]} did not finish`);
  return result.exitCode === 0 && !result.error ? result.stdout.trim() : null;
};

/** One workspace's answers. */
export class Whereabouts {
  private asked = "";
  private refs: string[] = [];
  private found = new Map<string, WhereItIs>();
  private asking: Promise<void> | null = null;
  /** When git may be asked again after it failed; 0 when it last answered. */
  private retryAt = 0;

  /** Differs whenever an answer changed. */
  id = 0;

  constructor(private readonly ask: AskGit = askGit) {}

  /** Look again when something moved. Returns at once; {@link settled} is for tests. */
  check(projectDir: string, commits: readonly string[]): void {
    const shas = [...new Set(commits)].filter((sha) => SHA.test(sha)).slice(0, MOST_COMMITS);
    const key = JSON.stringify([projectDir, shas]);
    if (this.asking || Date.now() < this.retryAt || this.stamp(key) === this.asked) return;
    this.asking = this.look(projectDir, shas, key)
      .then(() => {
        this.retryAt = 0;
      })
      .catch((err: unknown) => {
        // Said once, not at every retry.
        if (this.retryAt === 0) console.warn(`[app-state] could not tell where the work is: ${errorMessage(err)}`);
        this.asked = "";
        this.retryAt = Date.now() + RETRY_MS;
      })
      .finally(() => {
        this.asking = null;
      });
  }

  /** Where all of a build's commits are: pushed only when every one is. */
  of(commits: readonly string[]): WhereItIs {
    const places = commits.map((sha) => this.found.get(sha) ?? "unknown");
    if (places.length === 0 || places.includes("unknown")) return "unknown";
    return places.includes("here") ? "here" : "pushed";
  }

  async settled(): Promise<void> {
    await this.asking;
  }

  private stamp(key: string): string {
    return [key, ...this.refs.map(stampOf)].join("\n");
  }

  private async look(projectDir: string, shas: string[], key: string): Promise<void> {
    let found = new Map<string, WhereItIs>();
    if (shas.length > 0) {
      this.refs = await this.refsOf(projectDir);
      // Before the questions, so a push while git answers is looked at again.
      this.asked = this.stamp(key);
      found = await this.placesOf(projectDir, shas);
    } else {
      this.refs = [];
      this.asked = this.stamp(key);
    }
    if (JSON.stringify([...found]) !== JSON.stringify([...this.found])) {
      this.found = found;
      this.id++;
    }
  }

  /** The files that change when the branch or its upstream moves, or another branch is checked out. */
  private async refsOf(projectDir: string): Promise<string[]> {
    const dirs = await this.answer(projectDir, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]);
    const [gitDir, commonDir] = dirs.split("\n") as [string, string];
    const branch = await this.ask(projectDir, ["rev-parse", "--symbolic-full-name", "HEAD"]);
    const upstream = await this.ask(projectDir, ["rev-parse", "--symbolic-full-name", "@{upstream}"]);
    const refs = [branch, upstream].filter((ref): ref is string => ref?.startsWith("refs/") === true);
    return [
      join(gitDir, "HEAD"), join(commonDir, "config"), join(commonDir, "packed-refs"), join(commonDir, "reftable", "tables.list"),
      ...refs.map((ref) => join(commonDir, ref)),
    ];
  }

  private async placesOf(projectDir: string, shas: string[]): Promise<Map<string, WhereItIs>> {
    const known = await this.commitsIn(projectDir, ["--no-walk=unsorted", "--ignore-missing", ...shas]);
    const asked = shas.filter((sha) => known.has(sha));
    if (asked.length === 0) return new Map();
    const hasUpstream = await this.ask(projectDir, ["rev-parse", "--verify", "--quiet", "@{upstream}^{commit}"]) !== null;
    const notOnBranch = await this.commitsIn(projectDir, [...asked, "--not", "HEAD"]);
    const notPushed = hasUpstream
      ? await this.commitsIn(projectDir, [...asked, "--not", "@{upstream}"])
      // A project with no shared copy has pushed nothing. A branch with no upstream might have.
      : await this.answer(projectDir, ["remote"]) === "" ? new Set(asked) : null;
    if (!notPushed) return new Map();
    return new Map(asked.flatMap((sha): Array<[string, WhereItIs]> =>
      !notPushed.has(sha) ? [[sha, "pushed"]] : notOnBranch.has(sha) ? [] : [[sha, "here"]]));
  }

  private async commitsIn(projectDir: string, args: string[]): Promise<Set<string>> {
    return new Set((await this.answer(projectDir, ["rev-list", ...args])).split("\n"));
  }

  /** For a question git has no reason to refuse: a refusal is a failure too. */
  private async answer(projectDir: string, args: string[]): Promise<string> {
    const out = await this.ask(projectDir, args);
    if (out === null) throw new Error(`git ${args[0]} failed`);
    return out;
  }
}
