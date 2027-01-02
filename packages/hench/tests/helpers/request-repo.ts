/**
 * A real repository in which the request R was built, for the tests of save
 * points, of setting aside, and of taking a request out again.
 *
 * Branch `main`. Commit `base`: `app.txt`, `other.txt` and `keep.txt` of 20
 * lines, `old.txt`, `run.sh` with mode 644, `.gitignore` with `secret.env`, and
 * a v2 plan. Then R's build: `R1` changes line 5 of `app.txt`, adds `new.txt`,
 * deletes `old.txt` and changes the plan; `R2` changes line 6 of `app.txt`.
 * HEAD is `R2`, and the folder and the index are clean.
 *
 * Built once for each test process and copied. Only Node's own modules, so the
 * web package's tests can use it as well.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const PLAN = resolve(import.meta.dirname, "../../../rex/tests/fixtures/v2-tree");
export const REQUEST = "c0000000-0000-4000-8000-000000000001";
export const PLAN_STATE = ".rex/changes/add-apple-pay/state.yaml";
/** Names git quotes. A quote and a line break are no names on Windows. */
export const ODD_NAMES = ["with space.txt", "é.txt", ...(process.platform === "win32" ? [] : ['a"quote.txt', "line\nbreak.txt"])];

export const lines = (word: string, changed: Record<number, string> = {}): string =>
  Array.from({ length: 20 }, (_, i) => `${changed[i + 1] ?? `${word} ${i + 1}`}\n`).join("");

/** Everything about a repository that something "untouched" leaves the same. */
export interface Snapshot {
  refs: string;
  index: string;
  status: string;
  stash: string;
  worktrees: string;
  /** Bytes, mode or link target of all outside `.git`, folders included. */
  files: Record<string, string>;
}

export class RequestRepo {
  constructor(readonly root: string, readonly dir: string = root) {}

  git = (...args: string[]): string => execFileSync("git", args, {
    cwd: this.dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_EDITOR: "true" },
  });
  at = (path: string): string => join(this.dir, path);
  put(path: string, text: string): void {
    mkdirSync(dirname(this.at(path)), { recursive: true });
    writeFileSync(this.at(path), text);
  }
  read = (path: string): string => readFileSync(this.at(path), "utf-8");
  remove = (path: string): void => rmSync(this.at(path), { recursive: true });
  has = (path: string): boolean => existsSync(this.at(path));
  commit(message: string, ...paths: string[]): string {
    this.git("add", "-A", "--", ...(paths.length > 0 ? paths : ["."]));
    this.git("commit", "-qm", message);
    return this.head();
  }
  head = (): string => this.git("rev-parse", "HEAD").trim();
  /** A repository of its own at `path`. */
  nested(path: string, commit = true): RequestRepo {
    mkdirSync(this.at(path), { recursive: true });
    const inner = new RequestRepo(this.at(path));
    inner.git("init", "-qb", "main");
    inner.put("inside.txt", "inside\n");
    if (commit) inner.commit("inside");
    return inner;
  }
  commonDir = (): string => resolve(this.dir, this.git("rev-parse", "--git-common-dir").trim());
  savePointsDir = (): string => join(this.commonDir(), "ndx", "save-points");

  snapshot(): Snapshot {
    const files: Record<string, string> = {};
    const walk = (dir: string, prefix: string): void => {
      for (const name of readdirSync(dir).sort()) {
        const path = join(dir, name);
        const entry = lstatSync(path);
        if (name === ".git") continue;
        if (entry.isDirectory()) {
          files[`${prefix}${name}/`] = "folder";
          walk(path, `${prefix}${name}/`);
        } else {
          files[`${prefix}${name}`] = entry.isSymbolicLink()
            ? `link ${readlinkSync(path)}`
            : `${(entry.mode & 0o7777).toString(8)} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
        }
      }
    };
    walk(this.root, "");
    const index = resolve(this.dir, this.git("rev-parse", "--git-path", "index").trim());
    return {
      files,
      refs: [
        this.git("rev-parse", "HEAD", "--symbolic-full-name", "HEAD"), this.git("for-each-ref"),
        this.git("reflog", "show", "--all", "--format=%H %gd %gs"),
      ].join("\n"),
      index: this.git("ls-files", "-s", "-v", "-z"),
      status: this.git("status", "--porcelain=v2", "-z", "--untracked-files=all"),
      stash: this.git("stash", "list"),
      worktrees: this.git("worktree", "list"),
      ...(existsSync(index) ? { indexBytes: createHash("sha256").update(readFileSync(index)).digest("hex") } : {}),
    };
  }

  /** Bytes in a save point's folder, or a file's in it. */
  saved = (id: string, ...path: string[]): Buffer => readFileSync(join(this.savePointsDir(), id, ...path));
  savedIds = (): string[] =>
    existsSync(this.savePointsDir()) ? readdirSync(this.savePointsDir()).filter((name) => !name.startsWith(".")).sort() : [];
}

/** What of a snapshot is the folder and the index, for after a commit. The bytes of the index hold times. */
export const folderOf = ({ files, index, status }: Snapshot): Pick<Snapshot, "files" | "index" | "status"> => ({ files, index, status });

/** A snapshot less the bytes of the index file, for after git wrote it. */
export function asSeen(snapshot: Snapshot): Snapshot {
  const { indexBytes: _, ...rest } = snapshot as Snapshot & { indexBytes?: string };
  return rest;
}

let template: string | undefined;

function buildTemplate(): string {
  const root = mkdtempSync(join(tmpdir(), "request-repo-template-"));
  const repo = new RequestRepo(root);
  repo.git("init", "-qb", "main");
  // Git tidies up in the background after a commit, and copying the repository meanwhile fails.
  repo.git("config", "maintenance.auto", "false");
  for (const word of ["app", "other", "keep"]) repo.put(`${word}.txt`, lines(word));
  repo.put("old.txt", "old\n");
  repo.put("run.sh", "#!/bin/sh\n");
  chmodSync(repo.at("run.sh"), 0o644);
  repo.put(".gitignore", "secret.env\n.hench/\n");
  cpSync(PLAN, repo.at(".rex"), { recursive: true });
  repo.commit("base");
  repo.put("app.txt", lines("app", { 5: "R1" }));
  repo.put("new.txt", "new\n");
  repo.remove("old.txt");
  repo.put(PLAN_STATE, `${repo.read(PLAN_STATE)}# R1\n`);
  repo.commit("R1");
  repo.put("app.txt", lines("app", { 5: "R1", 6: "R2" }));
  repo.commit("R2");
  repo.put("secret.env", "a password\n");
  mkdirSync(repo.at(".hench/runs"), { recursive: true });
  process.once("exit", () => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** A copy of the repository; remove its `root` afterwards. */
export function copyRequestRepo(): RequestRepo {
  template ??= buildTemplate();
  const root = mkdtempSync(join(tmpdir(), "request-repo-"));
  cpSync(template, root, { recursive: true, verbatimSymlinks: true });
  return new RequestRepo(root);
}

/** `other.txt` changed, `keep.txt` staged, `notes.txt` new: a person's work beside a build's. */
export function leaveUnsavedWork(repo: RequestRepo): void {
  repo.put("other.txt", lines("other", { 18: "the person's" }));
  repo.put("keep.txt", lines("keep", { 18: "the person's, staged" }));
  repo.git("add", "keep.txt");
  repo.put("notes.txt", "the person's notes\n");
}

/** What a step does in the simplest case: `app.txt` changed, `new.txt` in a new folder, `run.sh` gone. */
export function doStep(repo: RequestRepo): void {
  repo.put("app.txt", lines("app", { 5: "the step's" }));
  repo.put("made/new.txt", "the step's\n");
  repo.remove("run.sh");
}
