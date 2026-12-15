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
const rebaseSetting = /^(?:true|false|merges|interactive)$/i;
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
  ["pull.rebase", rebaseSetting],
  ["branch.rebase", rebaseSetting],
  ["core.longpaths", booleanSetting],
  ["rerere.enabled", booleanSetting],
  ["rerere.autoupdate", booleanSetting],
  ["merge.conflictstyle", /^(?:merge|diff3|zdiff3)$/i],
  // Pin the exact defaults from core/gitattributes-pins.js. The real init
  // fixture checks drift without importing orchestration code into Hench.
  ["merge.rex-prd.name", /^n-dx PRD tree merge$/],
  ["merge.rex-prd.driver", /^rex merge-driver %O %A %B$/],
  ["merge.rex-state.name", /^n-dx PRD state merge$/],
  ["merge.rex-state.driver", /^rex merge-state %O %A %B %P$/],
  ["pull.ff", /^(?:true|false|only)$/i],
  ["submodule.active", booleanSetting],
  ["submodule.url", repositoryUrl],
]);

// Git opens local configuration even for ls-files. Deliberately support a
// subset of Git syntax. Refuse includes, continuations and unknown settings.
// Never interpolate arbitrary keys, values, subsections or filesystem errors.
const knownBlocked = new Set(["core.fsmonitor", "core.hookspath", "core.sshcommand"]);

function configRefusal(file: string): string | undefined {
  if (lstatSync(file).size > 256 * 1024) return "exceeds 256 KiB";
  let section = "";
  for (const [index, raw] of readFileSync(file, "utf8").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const driver = /^\[merge "(rex-prd|rex-state)"\]$/.exec(line);
    if (driver) {
      section = "merge." + driver[1];
      continue;
    }
    const header = /^\[(?:(core|extensions|diff|user|init|pull|merge|rerere)|(branch|remote|submodule) "[\w./-]+")\]$/i.exec(line);
    if (header) {
      section = (header[1] ?? header[2]).toLowerCase();
      continue;
    }
    const pair = /^([a-z][a-z0-9-]*)\s*=\s*(.+)$/i.exec(line);
    const where = "line " + (index + 1);
    if (!pair || /[\\#;\0]/.test(pair[2])) return where + " uses unsupported syntax or section";
    const key = section + "." + pair[1].toLowerCase();
    const allowed = settings.get(key);
    if (!allowed) return where + " contains " + (knownBlocked.has(key) ? "a blocked setting (" + key + ")" : "an unrecognized key");
    if (!allowed.test(pair[2])) return where + " has an unsupported value for " + key;
  }
  return undefined;
}

type Verification = { roots: string[]; refusal?: never } | { roots: null; refusal: string };

const linkMismatch: Verification = {
  roots: null, refusal: "link mismatch. Check the checkout with git worktree list.",
};

/** On refusal, discard every candidate grant, including previously verified paths. */
export function validationGitRoots(project: string): Verification {
  try {
    const entry = join(project, ".git");
    const stat = lstatSync(entry, { throwIfNoEntry: false });
    if (!stat || stat.isDirectory()) return { roots: [] };
    const match = /^gitdir: (.+)$/.exec(pointer(entry));
    if (!match) return linkMismatch;
    const admin = resolve(project, match[1]);
    const worktrees = dirname(admin);
    const common = dirname(worktrees);
    if (basename(worktrees) !== "worktrees" || basename(common) !== ".git" ||
        realpathSync(admin) !== admin ||
        resolve(admin, pointer(join(admin, "commondir"))) !== common ||
        resolve(admin, pointer(join(admin, "gitdir"))) !== entry) return linkMismatch;

    // Keep the original checkout's index, hooks and other worktrees private.
    const roots: string[] = [];
    for (const file of [join(admin, "commondir"), join(admin, "HEAD"), join(admin, "index"),
      join(admin, "config.worktree"), join(common, "config"), join(common, "packed-refs"),
      join(common, "refs"), join(common, "objects"), join(common, "info", "exclude"),
      join(common, "info", "attributes")]) {
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (!info) continue;
      // Each basename comes from the fixed list above.
      const name = basename(file);
      const directory = name === "refs" || name === "objects";
      if (realpathSync(file) !== file || (directory ? !info.isDirectory() : !info.isFile())) {
        return { roots: null, refusal: "unsafe " + name + ". Check for a redirected or unexpected file type." };
      }
      if (name === "config" || name === "config.worktree") {
        const reason = configRefusal(file);
        if (reason) return { roots: null, refusal: name + " " + reason + ". Review the file locally." };
      }
      roots.push(file);
    }
    return { roots };
  } catch {
    return { roots: null, refusal: "metadata unavailable or invalid. Check Git worktree registration and file access." };
  }
}
