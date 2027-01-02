/**
 * Which of the files a stopped build is about are still unsaved, and the
 * version that is there, for the state answer.
 *
 * hench is asked in the background, and only when one of the files or git's own
 * list of them changed since. Until it has answered nothing is offered, and the
 * next poll has it. It is not asked at all while no build is about any file.
 *
 * @module web/server/app/unsaved-now
 */

import { resolve } from "node:path";
import { execStdout } from "@n-dx/llm-client";
import type { FileShown } from "../../shared/index.js";
import { errorMessage } from "../response-utils.js";
import { askUnsaved } from "./hench-unsaved.js";
import { stampOf } from "./kept.js";

const GIT_TIMEOUT_MS = 5_000;
/** How long to leave it alone after it failed. */
const RETRY_MS = 30_000;

/** Where git keeps its list, and the folder its names start from. */
interface Repository {
  index: string;
  root: string;
}

/** The files among `paths` that can be saved now. Throws when that could not be told. */
export type AskFiles = (projectDir: string, paths: readonly string[]) => Promise<FileShown[]>;

const askHench: AskFiles = async (projectDir, paths) => {
  const answer = await askUnsaved(projectDir, "files", paths.map((path) => ({ path })));
  if (!answer.ok) throw new Error(`${answer.said} (${answer.code})`);
  return answer.found;
};

async function repositoryOf(projectDir: string): Promise<Repository> {
  const git = async (...args: string[]): Promise<string> =>
    (await execStdout("git", ["rev-parse", ...args], { cwd: projectDir, timeout: GIT_TIMEOUT_MS })).trim();
  const root = await git("--show-toplevel"), index = await git("--git-path", "index");
  if (!root || !index) throw new Error("git did not say where the project is");
  return { root, index: resolve(projectDir, index) };
}

/** One workspace's answers. */
export class UnsavedNow {
  private asked = "";
  private repository: Repository | undefined;
  private found = new Map<string, FileShown>();
  private asking: Promise<void> | null = null;
  private retryAt = 0;

  /** Differs whenever an answer changed. */
  id = 0;

  constructor(private readonly ask: AskFiles = askHench, private readonly where: (projectDir: string) => Promise<Repository> = repositoryOf) {}

  /** Look again when something changed. Returns at once; {@link settled} is for tests. */
  check(projectDir: string, paths: readonly string[]): void {
    if (this.asking) return;
    if (paths.length === 0) {
      this.asked = "";
      return this.set([]);
    }
    if (Date.now() < this.retryAt || this.stamp(projectDir, paths) === this.asked) return;
    this.asking = this.look(projectDir, [...new Set(paths)].sort())
      .then(() => { this.retryAt = 0; })
      .catch((err: unknown) => {
        // Said once, not at every retry.
        if (this.retryAt === 0) console.warn(`[app-state] could not tell which files are unsaved: ${errorMessage(err)}`);
        this.asked = "";
        this.retryAt = Date.now() + RETRY_MS;
      })
      .finally(() => { this.asking = null; });
  }

  of(path: string): FileShown | undefined {
    return this.found.get(path);
  }

  /** These were saved just now. */
  saved(paths: readonly string[]): void {
    this.set([...this.found.values()].filter(({ path }) => !paths.includes(path)));
  }

  async settled(): Promise<void> {
    await this.asking;
  }

  private stamp(projectDir: string, paths: readonly string[]): string {
    const { root, index } = this.repository ?? {};
    if (!root || !index) return "?";
    return JSON.stringify([projectDir, stampOf(index), ...[...new Set(paths)].sort().map((path) => [path, stampOf(resolve(root, path))])]);
  }

  private async look(projectDir: string, paths: string[]): Promise<void> {
    this.repository = await this.where(projectDir);
    // Before the question, so a change while hench answers is looked at again.
    this.asked = this.stamp(projectDir, paths);
    this.set(await this.ask(projectDir, paths));
  }

  private set(files: readonly FileShown[]): void {
    const found = new Map(files.map((file) => [file.path, file]));
    if (JSON.stringify([...found]) === JSON.stringify([...this.found])) return;
    this.found = found;
    this.id++;
  }
}
