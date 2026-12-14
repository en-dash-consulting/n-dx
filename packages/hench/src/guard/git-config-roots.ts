/**
 * The read-only roots that let git find the operator's own config inside a
 * sandbox: `~/.gitconfig`, `~/.config/git`, and the file each of their
 * entries resolves to when it is reached through a symlink.
 *
 * Seatbelt matches the path a symlink resolves to, not the path git opens, so
 * a dotfile manager's `~/.config/git/config -> ~/dotfiles/git/config` is
 * denied although `~/.config/git` is granted, and every git command fails
 * with "unable to access". Only the resolved target file is granted, never
 * its directory, and never a credential: a link or target at or under a
 * {@link HOME_SECRET_DIRS} path, or a file named like a credential store,
 * stays ungranted whatever it resolves to.
 *
 * Known gap: files named by `include.path` / `includeIf` inside the config
 * are not followed; a config that includes a file outside these roots still
 * fails to read it.
 *
 * Roots at or above the home directory are dropped by the sandbox policy
 * builder in llm-client, not here.
 */

import { readdirSync, realpathSync, statSync } from "node:fs";
import { basename, join, relative, isAbsolute } from "node:path";
import { HOME_SECRET_DIRS } from "../prd/llm-gateway.js";

/** File names that hold git or network credentials wherever they live. */
const CREDENTIAL_FILE_NAMES = new Set(["credentials", ".git-credentials", ".netrc"]);

/** True when `path` is `root` or inside it. */
function isAtOrUnder(path: string, root: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** The resolved path, or undefined for a dangling or unreadable link. */
function resolved(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Entry names directly under `dir`, or none when it is missing or unreadable. */
function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * The git config read roots for a sandbox policy. `home` should already be
 * resolved (callers pass `realpathSync(homedir())`).
 */
export function gitConfigReadRoots(home: string): string[] {
  const gitconfig = join(home, ".gitconfig");
  const gitDir = join(home, ".config", "git");
  const roots = [gitconfig, gitDir];
  const secretRoots = HOME_SECRET_DIRS.map((d) => join(home, d));
  const isSecret = (path: string) => secretRoots.some((s) => isAtOrUnder(path, s));

  const candidates = [gitconfig, ...entriesOf(gitDir).map((name) => join(gitDir, name))];
  for (const link of candidates) {
    if (CREDENTIAL_FILE_NAMES.has(basename(link)) || isSecret(link)) continue;
    const target = resolved(link);
    // An entry reached without a symlink is already granted by its root.
    if (!target || target === link) continue;
    if (!isRegularFile(target)) continue;
    if (CREDENTIAL_FILE_NAMES.has(basename(target)) || isSecret(target)) continue;
    if (target === gitconfig || isAtOrUnder(target, gitDir)) continue;
    if (!roots.includes(target)) roots.push(target);
  }
  return roots;
}
