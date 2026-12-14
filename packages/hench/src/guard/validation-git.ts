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

// Only reviewed section/key combinations can expose a config file to
// validation. In particular, a dash in a key is not evidence that it is safe.
const booleanSetting = /^(?:true|false|yes|no|on|off|0|1)$/i;
const repositoryUrl = /^(?:https?:\/\/[a-z0-9.-]+(?::\d+)?\/|git@[\w.-]+:|ssh:\/\/git@[\w.-]+\/|\/)[\w./-]+$/i;
const refName = /^[\w./-]+$/;
const settings = new Map<string, RegExp>([
  ["core.repositoryformatversion", /^[01]$/],
  ["core.filemode", booleanSetting],
  ["core.bare", booleanSetting],
  ["core.logallrefupdates", /^(?:true|false|always)$/i],
  ["core.ignorecase", booleanSetting],
  ["core.precomposeunicode", booleanSetting],
  ["core.autocrlf", /^(?:true|false|input)$/i],
  ["core.symlinks", booleanSetting],
  ["core.untrackedcache", /^(?:true|false|keep)$/i],
  ["extensions.worktreeconfig", booleanSetting],
  ["extensions.objectformat", /^(?:sha1|sha256)$/i],
  ["diff.renamelimit", /^\d+$/],
  ["init.defaultbranch", refName],
  ["user.name", /^[^<>]+$/],
  ["user.email", /^[^\s<>]+$/],
  ["remote.url", repositoryUrl],
  ["remote.fetch", /^[+\w./*:-]+$/],
  ["remote.gh-resolved", /^base$/],
  ["branch.remote", refName],
  ["branch.merge", refName],
  ["branch.vscode-merge-base", refName],
  ["pull.rebase", /^(?:true|false|merges|interactive)$/i],
  ["pull.ff", /^(?:true|false|only)$/i],
  ["submodule.active", booleanSetting],
  ["submodule.url", repositoryUrl],
]);

// Git opens local configuration even for ls-files. Deliberately support a
// subset of Git syntax. Refuse includes, continuations and unknown settings.
function plainConfig(file: string): boolean {
  if (lstatSync(file).size > 256 * 1024) return false;
  let section = "";
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const header = /^\[(?:(core|extensions|diff|user|init|pull)|(branch|remote|submodule) "[\w./-]+")\]$/i.exec(line);
    if (header) {
      section = (header[1] ?? header[2]).toLowerCase();
      continue;
    }
    const pair = /^([a-z][a-z0-9-]*)\s*=\s*(.+)$/i.exec(line);
    if (!pair || /[\\#;\0]/.test(pair[2])) return false;
    const allowed = settings.get(section + "." + pair[1].toLowerCase());
    if (!allowed?.test(pair[2])) return false;
  }
  return true;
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
