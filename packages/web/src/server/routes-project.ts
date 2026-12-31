/**
 * Project metadata API routes — project name, description, and git info.
 *
 * Extracts project information from package.json and git, then exposes it
 * through a cached API endpoint for web UI consumption.
 *
 * GET /api/project — project metadata (name, description, git info)
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { exec, parseGitRemoteUrl } from "@n-dx/llm-client";
import { isRecord } from "../shared/index.js";
import type { ServerContext } from "./types.js";
import { WorkspaceScoped } from "./workspace-scoped.js";
import { jsonResponse } from "./response-utils.js";
import { readCliName, DEFAULT_CLI_NAME } from "./cli-name.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GitInfo {
  /** Current branch name, or null if detached/unavailable. */
  branch: string | null;
  /** Short SHA of HEAD, or null if unavailable. */
  sha: string | null;
  /** Remote origin URL, or null if no remotes configured. */
  remoteUrl: string | null;
  /** Repository name extracted from remote URL, or null. */
  repoName: string | null;
}

export interface ProjectMetadata {
  /** Project name from package.json, or directory basename as fallback. */
  name: string;
  /** Project description from package.json, or null. */
  description: string | null;
  /** Package version from package.json, or null. */
  version: string | null;
  /** Git information, or null if not a git repository. */
  git: GitInfo | null;
  /** Source of the project name: "package.json" or "directory". */
  nameSource: "package.json" | "directory";
  /** Resolved project CLI command name (cli.name in .n-dx.json, default "n-dx"). */
  cliName: string;
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

interface CacheEntry {
  metadata: ProjectMetadata;
  projectDir: string;
  timestamp: number;
}

/** Cache TTL in milliseconds (30 seconds). */
const CACHE_TTL_MS = 30_000;

/** One cache slot per workspace. */
const metadataCaches = new WorkspaceScoped<{ entry: CacheEntry | null }>(() => ({ entry: null }));

/** Clear the metadata cache for every workspace (exposed for testing). */
export function clearProjectMetadataCache(): void {
  metadataCaches.clear();
}

// ---------------------------------------------------------------------------
// Extraction helpers
// ---------------------------------------------------------------------------

/** Read and parse package.json from the project directory: empty when there is none, null when it cannot be read. */
function readPackageJson(projectDir: string): Record<string, unknown> | null {
  const pkgPath = join(projectDir, "package.json");
  if (!existsSync(pkgPath)) return {};
  try {
    const value: unknown = JSON.parse(readFileSync(pkgPath, "utf-8"));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Run a git command in the project directory, returning trimmed stdout or null on failure. */
async function gitCommand(projectDir: string, args: string[]): Promise<string | null> {
  const result = await exec("git", args, { cwd: projectDir, timeout: 5_000 });
  if (result.exitCode !== 0 || result.error) return null;
  const output = result.stdout.trim();
  return output || null;
}

/** Extract git information from the project directory. */
async function extractGitInfo(projectDir: string): Promise<GitInfo | null> {
  // Check if this is a git repo by trying rev-parse
  const isGit = await gitCommand(projectDir, ["rev-parse", "--is-inside-work-tree"]);
  if (isGit !== "true") return null;

  const [branch, sha, remoteUrl] = await Promise.all([
    gitCommand(projectDir, ["rev-parse", "--abbrev-ref", "HEAD"]),
    gitCommand(projectDir, ["rev-parse", "--short", "HEAD"]),
    gitCommand(projectDir, ["config", "--get", "remote.origin.url"]),
  ]);
  // The same parser the analysis manifest's repository identity uses, so the
  // dashboard header and `.sourcevision/manifest.json` cannot name the same
  // repository differently.
  const repoName = remoteUrl ? (parseGitRemoteUrl(remoteUrl)?.repo ?? null) : null;

  return { branch, sha, remoteUrl, repoName };
}

/**
 * What the project calls itself, read without asking git. `unread` when its
 * package.json is damaged, or the name or description in it is not text.
 */
export function projectNameOf(projectDir: string): Omit<ProjectMetadata, "git" | "cliName"> & { unread: boolean } {
  const pkg = readPackageJson(projectDir);
  const name = stringOrNull(pkg?.name);
  const named = name !== null && name.trim() !== "";
  return {
    name: named ? name : basename(projectDir),
    description: stringOrNull(pkg?.description),
    version: stringOrNull(pkg?.version),
    nameSource: named ? "package.json" : "directory",
    unread: !pkg || [pkg.name, pkg.description].some((v) => v !== undefined && typeof v !== "string"),
  };
}

/** Build project metadata for the given directory. */
export async function extractProjectMetadata(projectDir: string): Promise<ProjectMetadata> {
  const { unread: _, ...named } = projectNameOf(projectDir);
  return {
    ...named,
    git: await extractGitInfo(projectDir),
    cliName: readCliName(projectDir),
  };
}

// ---------------------------------------------------------------------------
// Cached accessor
// ---------------------------------------------------------------------------

/** Get project metadata, using cache when available and project dir hasn't changed. */
async function getProjectMetadata(ctx: ServerContext): Promise<ProjectMetadata> {
  const now = Date.now();
  const slot = metadataCaches.get(ctx);
  if (slot.entry && slot.entry.projectDir === ctx.projectDir && now - slot.entry.timestamp < CACHE_TTL_MS) {
    return slot.entry.metadata;
  }

  const metadata = await extractProjectMetadata(ctx.projectDir);
  slot.entry = { metadata, projectDir: ctx.projectDir, timestamp: now };
  return metadata;
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

const PROJECT_PREFIX = "/api/project";

/** Handle project metadata API requests. Returns true if the request was handled. */
export async function handleProjectRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  const url = req.url || "/";
  const method = req.method || "GET";

  if (method !== "GET" || url !== PROJECT_PREFIX) return false;

  try {
    const metadata = await getProjectMetadata(ctx);
    jsonResponse(res, 200, metadata);
  } catch {
    jsonResponse(res, 200, {
      name: basename(ctx.projectDir),
      description: null,
      version: null,
      git: null,
      nameSource: "directory" as const,
      cliName: DEFAULT_CLI_NAME,
    });
  }

  return true;
}
