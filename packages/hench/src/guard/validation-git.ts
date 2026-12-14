import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

// Only a reciprocal Git worktree registration can add read grants outside
// the project. Never follow a symlink from a Git metadata path into the host.
function pointer(file: string): string {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 8192 || realpathSync(file) !== file) throw new Error("invalid Git pointer");
  const path = readFileSync(file, "utf8").trimEnd();
  if (!path || /[\r\n\0]/.test(path)) throw new Error("invalid Git path");
  return path;
}

// Git opens local configuration even for ls-files. Do not grant a whole
// config containing credential helpers, HTTP headers, inline passwords or
// unknown settings. Keep the validation child away from external includes.
function plainConfig(file: string): boolean {
  if (lstatSync(file).size > 256 * 1024) return false;
  return readFileSync(file, "utf8").split(/\r?\n/).every(raw => {
    const line = raw.trim();
    if (!line) return true;
    if (/^\[(?:core|extensions|diff|user|init|(?:branch|remote) "[^"]+")\]$/i.test(line)) return true;
    const pair = /^([a-z]+)\s*=\s*(.+)$/i.exec(line);
    if (!pair || /[\\#;\0]/.test(pair[2])) return false;
    if (pair[1].toLowerCase() === "url") {
      return /^(?:https?:\/\/[a-z0-9.-]+(?::\d+)?\/|git@[\w.-]+:|ssh:\/\/git@[\w.-]+\/|\/)[\w./-]+$/i.test(pair[2]);
    }
    return /^(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|autocrlf|symlinks|worktreeconfig|objectformat|remote|merge|fetch|renamelimit|name|email|defaultbranch)$/i.test(pair[1]);
  });
}

/** Null means an unverifiable pointer. No external roots are then admitted. */
export function validationGitRoots(project: string): string[] | null {
  try {
    const entry = join(project, ".git");
    const stat = lstatSync(entry, { throwIfNoEntry: false });
    if (!stat || stat.isDirectory()) return [];
    const match = /^gitdir: (.+)$/.exec(pointer(entry));
    if (!match) return null;
    const admin = resolve(project, match[1]);
    const worktrees = dirname(admin);
    const common = dirname(worktrees);
    if (basename(worktrees) !== "worktrees" || basename(common) !== ".git" ||
        realpathSync(admin) !== admin ||
        resolve(admin, pointer(join(admin, "commondir"))) !== common ||
        resolve(admin, pointer(join(admin, "gitdir"))) !== entry) return null;

    // Keep the original checkout's index, hooks and other worktrees private.
    const roots: string[] = [];
    for (const file of [join(admin, "commondir"), join(admin, "HEAD"), join(admin, "index"),
      join(admin, "config.worktree"), join(common, "config"), join(common, "packed-refs"),
      join(common, "refs"), join(common, "objects"), join(common, "info", "exclude"),
      join(common, "info", "attributes")]) {
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (!info) continue;
      const directory = ["refs", "objects"].includes(basename(file));
      if (realpathSync(file) !== file || (directory ? !info.isDirectory() : !info.isFile())) return null;
      if (["config", "config.worktree"].includes(basename(file)) && !plainConfig(file)) return null;
      roots.push(file);
    }
    return roots;
  } catch {
    return null;
  }
}
