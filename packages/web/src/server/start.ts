/**
 * Server entry point — creates the HTTP server and wires up all routes.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, statSync, watch, mkdirSync, rmSync, readFileSync, writeFileSync, type FSWatcher } from "node:fs";
import { writeFile, unlink } from "node:fs/promises";
import { resolve, join, dirname, basename } from "node:path";
import { isVerbose, verbose, resolveLayout, ensureAuthToken } from "@n-dx/llm-client";
import type { ServerContext, ViewerScope } from "./types.js";
import { respondIfConfigHeld } from "./config-write-gate.js";
import { ensureLegacyPrdMigrated } from "./rex-gateway.js";
import { resolveStaticAssets, handleStaticRoute, isProjectInitialized } from "./routes-static.js";
import { createDataWatcher, handleDataRoute } from "./routes-data.js";
import { handleRexRoute, shutdownRexExecution } from "./routes-rex/index.js";
import { handleSourcevisionRoute } from "./routes-sourcevision.js";
import { handleSourcevisionAskRoute } from "./routes-sourcevision-ask.js";
import { handleIsoMapRoute } from "./routes-iso-map.js";
import { handleTokenUsageRoute } from "./routes-token-usage.js";
import { handleValidationRoute } from "./routes-validation.js";
import { settleContextNotesRemovals, sweepStaleContextNotes } from "./run-options.js";
import { handleHenchRoute, startHeartbeatMonitor, startConcurrencyMonitor, startMemoryMonitor, shutdownActiveExecutions, closeWorktreeRunWatchers, getAggregator } from "./routes-hench.js";
import { registerUsageScheduler, type CollectAllIdsFn, type RegisterSchedulerOptions } from "./task-usage.js";
import { loadPRDSync, PRD_CACHE_DIR, PRD_CACHE_JSON, V2_PRODUCT_DIRNAME, V2_CHANGES_DIRNAME } from "./prd-io.js";
import { collectAllIds, createRexMcpServer, parseDocument, parseFolderTree, PRD_TREE_DIRNAME, SCHEMA_VERSION, prdLayout, resolveStore, loadPrdModel, type V2Tree } from "./rex-gateway.js";
import { handleWorkflowRoute } from "./routes-workflow.js";
import { handleAdaptiveRoute } from "./routes-adaptive.js";
import { handleMcpRoute, initMcpRoutes } from "./routes-mcp.js";
import { handleLiveWorkRoute } from "./routes-live-work.js";
import { startMcpSchemaWatcher } from "./mcp-schema-watcher.js";
import { debounce, guardWatcher } from "./watcher-guard.js";
import { createSourcevisionMcpServer } from "./domain-gateway.js";
import { handleProjectRoute } from "./routes-project.js";
import { dropAppGroups } from "./app/app-groups.js";
import { takeUpBuilds } from "./app/build-recover.js";
import { leaveBuildsToTheNextServer } from "./app/build-start.js";
import { handleAppActRoute } from "./app/routes-app-act.js";
import { handleAppStateRoute } from "./app/routes-app-state.js";
import { handleGitRoute } from "./routes-git.js";
import { handleBranchHealthRoute } from "./routes-branch-health.js";
import { handleChangesetsRoute } from "./routes-changesets.js";
import { handleRunCommandsRoute } from "./routes-run-commands.js";
import { dropRun, shutdownRunCommands } from "./run-slot.js";
import { handleWorktreesRoute, invalidateWorktreesAnswer } from "./routes-worktrees.js";
import { handleLiveRoute, startLiveMonitor, type LiveSources } from "./routes-live.js";
import { handleLiveTaskRoute } from "./routes-live-task.js";
import { handleHenchPrepRoute } from "./routes-hench-prep.js";
import { handleHenchQueueRoute } from "./routes-hench-queue.js";
import { handleWorkTrendsRoute } from "./routes-work-trends.js";
import { handleLiveAnalyzeRoute } from "./routes-live-analyze.js";
import { watchAnalyzeProgress } from "./analyze-progress-watcher.js";
import { stopRunTailWatches } from "./run-tail.js";
import { handleWorkspacesRoute } from "./routes-workspaces.js";
import { invalidatePrdDelta } from "./prd-delta.js";
import { WorkspaceRegistry } from "./workspaces.js";
import type { WatcherHandles, WorkspaceHooks, WorkspaceResources } from "./workspaces.js";
import { handleStatusRoute, clearStatusCache, buildServerInfo } from "./routes-status.js";
import { handleHubAbsentRoute } from "./routes-hub-absent.js";
import { handleConfigRoute } from "./routes-config.js";
import { handleSearchRoute } from "./routes-search.js";
import { handleFeaturesRoute } from "./routes-features.js";
import { handleTrustRoute } from "./routes-trust.js";
import { evaluateRepoTrust, formatRepoTrustReport } from "@n-dx/llm-client";
import { enforceRouteFeatureGate, featureDisabledUpgradeResponse } from "./route-feature-gates.js";
import { handleCliTimeoutRoute } from "./routes-cli-timeout.js";
import { handleAgentPromptRoute } from "./routes-agent-prompt.js";
import { handleCommandsRoute, shutdownCommandJobs } from "./routes-commands.js";
import { handleLlmRoute } from "./routes-llm.js";
import { handleMergeGraphRoute } from "./routes-merge-graph.js";
import { handleConnectionsRoute } from "./routes-connections.js";
import { handleTrackerRoute } from "./routes-tracker.js";
import {
  handleSidecarRoute,
  isHubSidecarPath,
  releaseHubSessionHostForSidecarOff,
  releaseHubSessionHostOnShutdown,
  type SidecarWorkspaces,
} from "./routes-sidecar.js";
import { isSidecarBrokerRequest } from "./sidecar/broker-credential.js";
import { handleProjectSettingsRoute } from "./routes-project-settings.js";
import { handleRexSettingsRoute } from "./routes-rex-settings.js";
import { createWebSocketManager, WsHealthTracker, tagBroadcaster, BROADCAST_ALL_WORKSPACES } from "./websocket.js";
import type { WebSocketBroadcaster } from "./websocket.js";
import { ALL_DATA_FILES, CredentialStore, stripWorkspaceSlot, urlWithNonce } from "../shared/index.js";
import { DEFAULT_PORT, findAvailablePort } from "./port.js";
import { resolveWebPaths } from "./paths.js";
import { takeUpdateHoldFile } from "./update-hold.js";
import { handleRequestSecurity, isPublicOnlyRequest, refusePublicOnly } from "./request-security.js";

/**
 * The port marker's name on the legacy layout.
 *
 * Kept as public API, but no longer where the server writes: the marker
 * moved into `.ndx/` with the rest of the layout, so the write site asks
 * `resolveWebPaths` (`./paths.ts`), which answers this name on a legacy
 * project and `.ndx/web.port` on a migrated one. The name itself comes from
 * the resolver too, asked for the legacy layout by name (no detection, no
 * disk access), so there is one spelling of it in the repository.
 */
export const PORT_FILE = basename(resolveLayout(".", { mode: "legacy" }).webPortFile);
const LOOPBACK_HOST = "127.0.0.1";

// ── Shutdown handler ──────────────────────────────────────────────────────

/** Maximum time in milliseconds for the full graceful-shutdown sequence. */
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

/** @internal Injection points used in tests instead of global process calls. */
export interface ShutdownDeps {
  /** Replaces `process.exit()` so tests can verify exit codes without dying. */
  exit?(code: number): void;
}

/**
 * Registers SIGINT / SIGTERM signal handlers that co-ordinate a graceful
 * shutdown of all dashboard components in dependency order:
 *
 *   1. Hench child processes  (highest priority: avoids orphaned agents)
 *   2. WebSocket connections  (clients receive a clean close frame)
 *   3. HTTP server            (stops accepting; drains in-flight requests)
 *   4. Port file              (orchestrator sees the port as free)
 *
 * **Double-signal handling** — a second SIGINT/SIGTERM received while the
 * graceful sequence is still running triggers an immediate `exit(1)`, so an
 * operator can always escape a stuck shutdown with a second Ctrl-C.
 *
 * **Timeout** — if the full sequence exceeds `timeoutMs` the process is
 * force-killed via `exit(1)` to prevent indefinite hangs.
 *
 * @param server       The HTTP server to drain and close.
 * @param ws           WebSocket manager whose connections should be torn down.
 * @param portFilePath Port file path to remove so the orchestrator sees the port as free.
 * @param actualPort   Bound port number (for log messages only).
 * @param timeoutMs    Max ms to wait before forcing exit (default 30 s, override
 *                     via `N_DX_SHUTDOWN_TIMEOUT_MS` env var).
 * @param deps         Injection points for unit testing (do not use in production).
 */
export function registerShutdownHandlers(
  server: { close(cb: (err?: Error) => void): void },
  ws: { shutdown(): void },
  portFilePath: string,
  actualPort: number,
  timeoutMs: number = Number(process.env["N_DX_SHUTDOWN_TIMEOUT_MS"] ?? DEFAULT_SHUTDOWN_TIMEOUT_MS),
  deps: ShutdownDeps = {},
  watcherHandles?: WatcherHandles,
  /** Workspace registry whose non-anchor resources are released with the anchor's. */
  registry?: { closeAll(): void },
): void {
  const doExit = deps.exit ?? ((code: number) => process.exit(code));

  const forceExit = (signal: string): void => {
    console.log(`[shutdown] ${signal} received during shutdown — forcing immediate exit`);
    doExit(1);
  };

  const gracefulShutdown = async (signal: string): Promise<void> => {
    // Re-register for a second signal → immediate force exit.
    // This lets an operator escape a stuck shutdown by pressing Ctrl-C again.
    process.once("SIGINT", () => forceExit("SIGINT"));
    process.once("SIGTERM", () => forceExit("SIGTERM"));

    console.log(`[shutdown] graceful shutdown initiated (${signal})`);

    // Arm an overall deadline so a hung cleanup step cannot block exit forever.
    const timer = setTimeout(() => {
      console.error(`[shutdown] timed out after ${timeoutMs}ms — forcing exit`);
      doExit(1);
    }, timeoutMs);
    // Does not prevent the event loop from exiting if cleanup completes first.
    timer.unref();

    // Track per-component status for the final verification summary.
    const componentStatus: { component: string; ok: boolean }[] = [];

    // Step 0 — close file system watchers (release OS file descriptors)
    if (watcherHandles) {
      closeWatchers(watcherHandles);
    }
    // Every lazily created worktree workspace: its watchers and PRD cache.
    registry?.closeAll();
    // Lazily registered per-worktree runs watchers (GET /api/hench/runs?scope=repo).
    closeWorktreeRunWatchers();
    // Leases taken by GET /api/hench/runs/:id/log|events.
    stopRunTailWatches();
    // The hub session host lock, if this server holds it: released once its
    // interrupted hub turns settle, so the hub's next pick claims it at once
    // without two servers writing the session.
    try {
      if (await releaseHubSessionHostOnShutdown(actualPort)) console.log("[shutdown] hub session host lock released");
    } catch (err) {
      console.error(`[shutdown] failed to release the hub session host lock: ${(err as Error).message}`);
    }

    // Step 1 — terminate hench child processes (highest priority: avoids orphaned agents)
    // Covers both hench-route executions and the rex epic-by-epic execution engine.
    console.log("[shutdown] step 1/4 — child processes");
    // The desktop app's builds end here with the server, and the next one says so.
    leaveBuildsToTheNextServer();
    const [henchResult, rexResult, runCommandResult, commandJobResult] = await Promise.all([
      shutdownActiveExecutions(),
      shutdownRexExecution(),
      // Dev servers started from the run control: no timeout by design, so
      // nothing else would ever stop them.
      shutdownRunCommands(),
      // sv analyze, self-heal, refresh, CI and the other job-tray jobs.
      shutdownCommandJobs(),
    ]);
    // Runs that just ended remove their notes file from a `.finally`; wait for it.
    await settleContextNotesRemovals();
    componentStatus.push({ component: "hench-executions", ok: henchResult.failed === 0 });
    componentStatus.push({
      component: "rex-execution",
      ok: !rexResult.hadActiveProcess || rexResult.terminated,
    });
    componentStatus.push({ component: "run-commands", ok: true });
    if (runCommandResult.terminated > 0) {
      console.log(`[shutdown] stopped ${runCommandResult.terminated} run command(s)`);
    }
    if (commandJobResult.terminated > 0) {
      console.log(`[shutdown] stopped ${commandJobResult.terminated} background job(s)`);
    }

    // Step 2 — close WebSocket connections (sends close frames, frees sockets)
    console.log("[shutdown] step 2/4 — WebSocket connections");
    ws.shutdown();
    console.log("[shutdown] WebSocket connections closed");
    componentStatus.push({ component: "websockets", ok: true });

    // Step 3 — close HTTP server (stop accepting new connections; wait for
    //           in-flight requests to drain so the port is fully released)
    console.log("[shutdown] step 3/4 — HTTP server");
    let httpOk = false;
    await new Promise<void>((resolve) => {
      server.close((err) => {
        if (err) {
          console.error(`[shutdown] server close error: ${err.message}`);
        } else {
          console.log(`[shutdown] HTTP server closed — port ${actualPort} released`);
          httpOk = true;
        }
        resolve();
      });
    });
    componentStatus.push({ component: "http-server", ok: httpOk });

    // Step 4 — remove port file (orchestrator sees port as free)
    console.log("[shutdown] step 4/4 — port file");
    let portFileOk = false;
    try {
      await unlink(portFilePath);
      console.log("[shutdown] port file removed");
      portFileOk = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        // Already gone — that is fine.
        portFileOk = true;
      } else {
        console.error(`[shutdown] failed to remove port file: ${(err as Error).message}`);
      }
    }
    componentStatus.push({ component: "port-file", ok: portFileOk });

    // Verification summary — confirm all components shut down cleanly.
    const failedComponents = componentStatus.filter((c) => !c.ok).map((c) => c.component);
    if (failedComponents.length === 0) {
      console.log(`[shutdown] verified: all ${componentStatus.length} components shut down cleanly`);
    } else {
      console.error(`[shutdown] verification failed: ${failedComponents.join(", ")} did not shut down cleanly`);
    }

    clearTimeout(timer);
    console.log("[shutdown] complete");
    doExit(0);
  };

  process.once("SIGINT", () => gracefulShutdown("SIGINT"));
  process.once("SIGTERM", () => gracefulShutdown("SIGTERM"));
  // Last-resort safety net: remove the port file even if the graceful path
  // never runs (e.g. an uncaught exception that bypasses gracefulShutdown).
  process.once("exit", () => { unlink(portFilePath).catch(() => {}); });
}

/** Result returned by startServer with the actual port used. */
export interface StartResult {
  /** The actual port the server is listening on. */
  port: number;
  /**
   * Whether a fallback port was used because the requested one was unavailable.
   *
   * False when a requested port of 0 was resolved to an ephemeral port: that
   * is the request being honoured, not substituted, even though the bound port
   * is not the number passed in.
   */
  isFallback: boolean;
}

export interface ServerOptions {
  dev?: boolean;
  /**
   * Per-user token file (`<ndx home>/auth.token`). When set, the token is
   * created if absent and every request and WebSocket handshake must present
   * it; `ndx start` always passes this, a bare `web serve` runs without.
   */
  tokenFile?: string;
  /** Restrict dashboard to a single package's views and APIs. */
  scope?: ViewerScope;
}

type RouteResult = boolean | Promise<boolean>;

// ── File watcher debouncing ──────────────────────────────────────────────────
// During builds, fs.watch fires many events in rapid succession. Debouncing
// batches them into a single refresh + broadcast, preventing memory spikes
// from concurrent fetch storms.

const WATCHER_DEBOUNCE_MS = 500;

function isInScope(scope: ViewerScope | undefined, pkg: ViewerScope): boolean {
  return !scope || scope === pkg;
}

/** The subset of the WebSocket manager the watchers need — lets a tagged broadcaster stand in. */
interface Broadcasting {
  broadcast: WebSocketBroadcaster;
}

/**
 * The workspace tag for frames about `ctx`, or null to leave them untagged.
 *
 * Untagged means the anchor, on both sides of the wire: `frameIsForWorkspace`
 * accepts an untagged frame only for a viewer whose own key is null, and the
 * Workspaces board attributes one to the anchor card. The anchor viewer is
 * served at `/` with no `/w/<key>/` slot, so its key *is* null — tagging the
 * anchor's frames with its directory basename made every one of them fail
 * that test, and the plain single-worktree dashboard stopped updating live.
 *
 * `ctx.workspace` is set by the registry when it copies the anchor context
 * for a worktree; the anchor's own context never has it.
 */
function workspaceTagOf(ctx: ServerContext): string | null {
  return ctx.workspace ?? null;
}

/** The same rule for a resolved workspace: the anchor's frames carry no tag. */
function frameTagOf(workspace: { key: string; isAnchor: boolean }): string | null {
  return workspace.isAnchor ? null : workspace.key;
}

/**
 * Regenerate `.rex/.cache/prd.json` from the folder-tree backend (preferred)
 * or legacy `prd.md`. Called at server boot and whenever the rex watcher fires.
 * Failures are logged but not thrown — a missing or corrupt cache degrades
 * gracefully (loadPRDSync falls back to parsing the source on disk).
 * @internal exported for integration testing only
 */
export async function refreshPRDCache(rexDir: string): Promise<void> {
  const treeRoot = join(rexDir, PRD_TREE_DIRNAME);
  const prdMdPath = join(rexDir, "prd.md");

  let doc: { schema: string; title: string; items: unknown[]; product?: V2Tree["product"]; unread?: number } | null = null;

  if (await prdLayout(rexDir) === "v2") {
    // v2: the cache is the change layer projected as v1 items.
    try {
      const { tree, warnings } = await loadPrdModel(rexDir);
      const unread = warnings.filter((w) => w.skipped).length;
      doc = { ...await (await resolveStore(rexDir)).loadDocument(), product: tree.product, ...(unread > 0 ? { unread } : {}) };
    } catch (err) {
      console.warn(`[prd-cache] v2 projection error: ${(err as Error).message}`);
    }
  } else if (existsSync(treeRoot)) {
    try {
      const { items, warnings } = await parseFolderTree(treeRoot);
      let title = "PRD";
      try {
        const meta = JSON.parse(readFileSync(join(rexDir, "tree-meta.json"), "utf-8")) as Record<string, unknown>;
        if (typeof meta["title"] === "string") title = meta["title"];
      } catch {
        // tree-meta.json is optional
      }
      doc = { schema: SCHEMA_VERSION, title, items };
      for (const w of warnings) {
        console.warn(`[prd-cache] folder-tree warning at ${w.path}: ${w.message}`);
      }
    } catch (err) {
      console.warn(`[prd-cache] folder-tree parse error: ${(err as Error).message}`);
    }
  } else if (existsSync(prdMdPath)) {
    try {
      const parsed = parseDocument(readFileSync(prdMdPath, "utf-8"));
      if (!parsed.ok) {
        console.warn(`[prd-cache] prd.md parse error: ${parsed.error.message}`);
        return;
      }
      doc = parsed.data;
    } catch (err) {
      console.warn(`[prd-cache] prd.md read error: ${(err as Error).message}`);
      return;
    }
  } else {
    return;
  }

  if (!doc) return;

  try {
    const cacheDir = join(rexDir, PRD_CACHE_DIR);
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(
      join(cacheDir, PRD_CACHE_JSON),
      JSON.stringify(doc, null, 2) + "\n",
      "utf-8",
    );
  } catch (err) {
    console.warn(`[prd-cache] failed to write cache: ${(err as Error).message}`);
  }
}

function registerSourcevisionWatcher(
  scope: ViewerScope | undefined,
  svDir: string,
  watcher: ReturnType<typeof createDataWatcher>,
  ws: Broadcasting,
): FSWatcher | null {
  if (!isInScope(scope, "sourcevision") || !existsSync(svDir)) return null;
  const debouncedRefresh = debounce(() => {
    watcher.refresh();
    ws.broadcast({
      type: "sv:data-changed",
      timestamp: new Date().toISOString(),
    });
  }, WATCHER_DEBOUNCE_MS);
  try {
    return guardWatcher(watch(svDir, (_eventType, filename) => {
      if (filename && (ALL_DATA_FILES as readonly string[]).includes(String(filename))) {
        debouncedRefresh();
      }
    }), "sourcevision");
  } catch {
    // fs.watch may not be supported everywhere
    return null;
  }
}

/**
 * Watch the PRD: `.rex/` itself (non-recursive) plus each PRD folder
 * recursively. A folder that does not exist yet — rex's v2 writer creates
 * `changes/` with the first change — is picked up when its name appears under
 * `.rex/`, so a write made after boot still refreshes the cache. `.rex/` is
 * deliberately not watched recursively: the refresh's own output lands in
 * `.rex/.cache/` and would loop.
 *
 * Watchers are appended to `into`, the caller's list, so ones added later are
 * closed with the rest.
 *
 * @internal exported for integration testing only
 */
export function registerRexWatcher(
  scope: ViewerScope | undefined,
  rexDir: string,
  watcher: ReturnType<typeof createDataWatcher>,
  ws: Broadcasting,
  into: FSWatcher[],
): void {
  if (!isInScope(scope, "rex") || !existsSync(rexDir)) return;
  const debouncedRefresh = debounce(() => {
    // A changed tree stales every PRD delta it takes part in, as anchor or
    // as the compared worktree.
    invalidatePrdDelta(rexDir);
    void refreshPRDCache(rexDir).then(() => {
      watcher.refresh();
      ws.broadcast({
        type: "rex:prd-changed",
        timestamp: new Date().toISOString(),
      });
    });
  }, WATCHER_DEBOUNCE_MS);

  const prdDirNames = [PRD_TREE_DIRNAME, V2_PRODUCT_DIRNAME, V2_CHANGES_DIRNAME];
  // Folder name -> its recursive watcher and the identity of the directory it
  // was opened on. On inotify and Windows a watch dies with its directory, so a
  // folder deleted and recreated (a branch switch) needs a new watch. The
  // identity pairs inode with birth time because ext4 can hand a just-freed
  // inode number straight back to the recreated directory.
  const watched = new Map<string, { watcher: FSWatcher; id: string }>();
  const forget = (w: FSWatcher): void => {
    const i = into.indexOf(w);
    if (i !== -1) into.splice(i, 1);
  };
  const unwatchPrdFolder = (dirName: string): void => {
    const current = watched.get(dirName);
    if (!current) return;
    current.watcher.close();
    forget(current.watcher);
    watched.delete(dirName);
  };
  const watchPrdFolder = (dirName: string): void => {
    const root = join(rexDir, dirName);
    let id: string;
    try {
      const st = statSync(root);
      id = `${st.ino}:${st.birthtimeMs}`;
    } catch {
      // Gone (or not there yet): a watch on a deleted directory is dead, so
      // drop it; the .rex/ watcher calls again when the folder appears.
      unwatchPrdFolder(dirName);
      return;
    }
    if (watched.get(dirName)?.id === id) return;
    unwatchPrdFolder(dirName);
    try {
      const w = guardWatcher(watch(root, { recursive: true }, () => {
        debouncedRefresh();
      }), `rex ${dirName}/`, () => {
        forget(w);
        // Let the .rex/ watcher re-watch the folder when it reappears.
        watched.delete(dirName);
      });
      into.push(w);
      watched.set(dirName, { watcher: w, id });
    } catch {
      // fs.watch recursive may not be supported on every platform — non-fatal
    }
  };

  // Watch .rex/ for legacy prd.md and tree-meta.json changes, and for a PRD
  // folder appearing after boot.
  try {
    const w = guardWatcher(watch(rexDir, (_eventType, filename) => {
      const name = filename === null ? "" : String(filename);
      if (prdDirNames.includes(name)) {
        watchPrdFolder(name);
        debouncedRefresh();
      } else if (
        name === "prd.md" ||
        name === "tree-meta.json" ||
        /^prd_.*\.md$/.test(name)
      ) {
        debouncedRefresh();
      }
    }), "rex", () => forget(w));
    into.push(w);
  } catch {
    // ignore
  }

  for (const dirName of prdDirNames) watchPrdFolder(dirName);
}

/**
 * Drop every cache derived from run files: the status summary and the
 * Sessions tray's worktree answer. Shared by all three runs watchers — the
 * served directory's here, and the lazily registered per-worktree ones in
 * routes-hench.ts — so a `hench:run-changed` push is never answered from a
 * cache that predates it.
 */
function invalidateRunCaches(): void {
  clearStatusCache();
  invalidateWorktreesAnswer();
}

function registerHenchWatcher(
  scope: ViewerScope | undefined,
  henchRunsDir: string,
  ws: Broadcasting,
): FSWatcher | null {
  if (!isInScope(scope, "hench") || !existsSync(henchRunsDir)) return null;
  const debouncedBroadcast = debounce(() => {
    invalidateRunCaches();
    ws.broadcast({
      type: "hench:run-changed",
      timestamp: new Date().toISOString(),
    });
  }, WATCHER_DEBOUNCE_MS);
  try {
    return guardWatcher(watch(henchRunsDir, (_eventType, filename) => {
      if (filename && String(filename).endsWith(".json")) {
        debouncedBroadcast();
      }
    }), "hench runs");
  } catch {
    // ignore
    return null;
  }
}

function registerDevViewerWatcher(
  dev: boolean,
  viewerPath: string,
  watcher: ReturnType<typeof createDataWatcher>,
  ws: Broadcasting,
): FSWatcher | null {
  if (!dev || !viewerPath) return null;
  const debouncedRefresh = debounce(() => {
    watcher.refresh();
    ws.broadcast({
      type: "viewer:reload",
      timestamp: new Date().toISOString(),
    });
  }, WATCHER_DEBOUNCE_MS);
  try {
    return guardWatcher(watch(dirname(viewerPath), (_eventType, filename) => {
      if (filename === "index.html") {
        debouncedRefresh();
      }
    }), "dev viewer");
  } catch {
    // ignore
    return null;
  }
}

function registerWatchers(
  ctx: ServerContext,
  watcher: ReturnType<typeof createDataWatcher>,
  wsManager: Broadcasting,
  viewerPath: string,
): WatcherHandles {
  // Every frame these watchers emit is about this workspace.
  const ws: Broadcasting = { broadcast: tagBroadcaster(wsManager.broadcast, workspaceTagOf(ctx)) };
  const henchRunsDir = join(resolveLayout(ctx.projectDir).henchDir, "runs");
  const watchers: FSWatcher[] = [];
  const sv = registerSourcevisionWatcher(ctx.scope, ctx.svDir, watcher, ws);
  if (sv) watchers.push(sv);
  registerRexWatcher(ctx.scope, ctx.rexDir, watcher, ws, watchers);
  const hench = registerHenchWatcher(ctx.scope, henchRunsDir, ws);
  if (hench) watchers.push(hench);
  const dev = registerDevViewerWatcher(ctx.dev, viewerPath, watcher, ws);
  if (dev) watchers.push(dev);
  const prdCacheDir = isInScope(ctx.scope, "rex") && existsSync(ctx.rexDir)
    ? join(ctx.rexDir, PRD_CACHE_DIR)
    : undefined;
  // Polls rather than watches, so it is registered even before
  // .sourcevision/ exists and needs no re-registration after init.
  const monitorIntervals = isInScope(ctx.scope, "sourcevision")
    ? [watchAnalyzeProgress(ctx.svDir, ws.broadcast)]
    : [];
  return { watchers, henchRunsDir, monitorIntervals, prdCacheDir };
}

/**
 * Re-resolve the project's layout after a successful `ndx init`.
 *
 * `ctx.svDir` / `ctx.rexDir` and the hench runs directory are resolved once in
 * {@link startServer}. On a blank folder there is no state to detect, so they
 * resolve to the legacy root paths (`.sourcevision`, `.rex`, `.hench`) — but
 * `ndx init` gives a *new* project the `.ndx/` container instead. Without this
 * the server kept pointing at directories init never created: the landing page
 * was served forever (`isProjectInitialized` reads those paths), every data
 * route read an empty project, and the only cure was restarting the server —
 * which is exactly what initializing from the dashboard is meant to avoid.
 *
 * Mutates `ctx` rather than rebuilding it: the anchor's context is a single
 * long-lived object that every request and every already-registered watcher
 * reads, so replacing it would leave them on the stale copy.
 *
 * Exported for the regression test that pins the `.ndx/` case, the same way
 * {@link refreshPRDCache} is.
 */
export function refreshProjectLayout(ctx: ServerContext, handles: WatcherHandles): void {
  const layout = resolveLayout(ctx.projectDir);
  ctx.svDir = layout.sourcevisionDir;
  ctx.rexDir = layout.rexDir;
  handles.henchRunsDir = join(layout.henchDir, "runs");
}

/**
 * Re-register the file watchers that {@link registerWatchers} skipped at
 * server startup because their target directory (`.sourcevision`, `.rex`,
 * `.hench/runs`) didn't exist yet — the project was uninitialized, so the
 * server was showing the landing page rather than the dashboard.
 *
 * Called once, right after a successful `ndx init` triggered from the
 * dashboard's setup wizard (see `handleInit` in routes-commands.ts). Without
 * this, the dashboard the client reloads into after init would work for its
 * initial data load (every route reads straight from disk), but live
 * updates — WebSocket broadcasts on PRD/SourceVision changes — would stay
 * silently dead until the server was restarted by hand, since `fs.watch`
 * only gets set up once per directory.
 *
 * Safe to call exactly once per directory: each of the three registration
 * functions already no-ops (returns null/[]) when its target still doesn't
 * exist, so calling this on a directory that already has a watcher would be
 * the only way to double up — which the setup wizard's own pre-init-only
 * gating (see `isProjectInitialized`) rules out in practice.
 */
function reregisterProjectWatchers(
  ctx: ServerContext,
  watcher: ReturnType<typeof createDataWatcher>,
  ws: Broadcasting,
  handles: WatcherHandles,
): void {
  // `ws` arrives already tagged for the request's workspace — the dispatcher
  // decided that from the resolved workspace, which is the only place that
  // knows whether it is the anchor. Re-deriving the tag from `ctx` here would
  // stamp the anchor's frames with its key, and an anchor viewer (whose own
  // key is null) drops those.
  const sv = registerSourcevisionWatcher(ctx.scope, ctx.svDir, watcher, ws);
  if (sv) handles.watchers.push(sv);
  registerRexWatcher(ctx.scope, ctx.rexDir, watcher, ws, handles.watchers);
  const hench = registerHenchWatcher(ctx.scope, handles.henchRunsDir, ws);
  if (hench) handles.watchers.push(hench);
}

/**
 * How a non-anchor workspace gets its watchers and PRD cache — the setup and
 * teardown half of the seam declared as `WorkspaceHooks` in workspaces.ts.
 *
 * Same helpers as the anchor, minus the dev-viewer watcher (one per process is
 * enough — the built HTML is shared) and minus the hench/heartbeat monitors,
 * which stay per process until PR 11's job-singleton task.
 *
 * @internal exported for integration testing only
 */
export function createWorkspaceHooks(
  ws: ReturnType<typeof createWebSocketManager>,
): WorkspaceHooks {
  return {
    setup(ctx: ServerContext): WorkspaceResources {
      const watcher = createDataWatcher(ctx);
      const handles = registerWatchers(ctx, watcher, ws, "");
      handles.release = () => {
        dropAppGroups(ctx);
        dropRun(ctx);
      };
      // The anchor writes its cache before listening; a worktree's is written
      // on the request that creates it, which the dispatcher holds on `ready`.
      const ready = isInScope(ctx.scope, "rex") && existsSync(ctx.rexDir)
        ? refreshPRDCache(ctx.rexDir).catch((err: Error) => {
          console.warn(`[prd-cache] ${ctx.rexDir}: ${err.message}`);
        })
        : undefined;
      void takeUpBuilds(ctx);
      return { watcher, handles, ready };
    },
    teardown: closeWatchers,
  };
}

/** Close all file system watchers, monitor intervals, and ephemeral cache on shutdown. */
function closeWatchers(handles: WatcherHandles): void {
  for (const w of handles.watchers) {
    try { w.close(); } catch { /* ignore */ }
  }
  handles.watchers.length = 0;
  for (const interval of handles.monitorIntervals) {
    try { clearInterval(interval); } catch { /* ignore */ }
  }
  handles.monitorIntervals.length = 0;
  handles.release?.();
  if (handles.prdCacheDir) {
    try {
      rmSync(handles.prdCacheDir, { recursive: true, force: true });
      console.log("[shutdown] PRD cache removed");
    } catch {
      // Non-fatal
    }
  }
}

/** @internal exported for unit testing only — not part of the route dispatch API. */
export function handleConfigEndpoint(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): boolean {
  // Strip the query string — a trailing "?_=1" cache-buster must not fall
  // through this exact-equality match to a 404.
  const path = (req.url || "/").split("?")[0];
  if ((path !== "/api/config") || (req.method || "GET") !== "GET") return false;
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
  res.end(JSON.stringify({
    scope: ctx.scope ?? null,
    initialized: isProjectInitialized(ctx),
    // Same shape as ProjectStatus.server (routes-status.ts) — the viewer
    // footer (PR 7) reads it here instead of the heavier /api/status call.
    server: buildServerInfo(ctx),
  }));
  return true;
}

/**
 * GET /api/ws/health — WebSocket connection counters for scripts and external
 * monitors. A server probe only: no dashboard view reads it.
 */
function handleWsHealthEndpoint(
  req: IncomingMessage,
  res: ServerResponse,
  wsHealthTracker: WsHealthTracker,
): boolean {
  const path = (req.url || "/").split("?")[0];
  if (path !== "/api/ws/health" || (req.method || "GET") !== "GET") return false;

  const snapshot = wsHealthTracker.getSnapshot();
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
  res.end(JSON.stringify(snapshot));
  return true;
}

function handleReloadSignalEndpoint(
  req: IncomingMessage,
  res: ServerResponse,
  ws: ReturnType<typeof createWebSocketManager>,
  /** Tagged for the workspace the request addressed. */
  broadcast: WebSocketBroadcaster = ws.broadcast,
): boolean {
  const path = (req.url || "/").split("?")[0];
  if (path !== "/api/reload") return false;

  if ((req.method || "GET") !== "POST") {
    res.writeHead(405, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return true;
  }

  const timestamp = new Date().toISOString();
  broadcast({
    type: "viewer:reload",
    source: "ndx-refresh",
    timestamp,
  });
  broadcast({
    type: "sv:data-changed",
    source: "ndx-refresh",
    timestamp,
  });
  broadcast({
    type: "rex:prd-changed",
    source: "ndx-refresh",
    timestamp,
  });

  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
  res.end(JSON.stringify({
    ok: true,
    websocketClients: ws.clientCount(),
    timestamp,
  }));
  return true;
}

/**
 * Run a route handler only when its package is in scope.
 *
 * The handler arrives as a thunk, and that is the whole point of the
 * signature. It used to take the handler's *result*, which meant every caller
 * had already invoked it before this function read `enabled`: on a false guard
 * the promise was neither awaited nor cancelled, so the handler ran on, wrote
 * to a response the 404 fall-through in {@link handleApiRoutes} had already
 * finished, and threw ERR_HTTP_HEADERS_SENT from an unawaited promise —
 * terminating the process. `/api/merge-graph` was reachable that way; the rest
 * escaped only by not accepting POST on the paths probed, which is luck rather
 * than a guard.
 *
 * Passing an already-invoked handler is now a type error, so the mistake
 * cannot be reintroduced one call site at a time.
 *
 * @param enabled - whether this route's package is in the viewer's scope
 * @param run - invoked only when `enabled`; never called otherwise
 */
async function handleScopedRoute(
  enabled: boolean,
  run: () => RouteResult,
): Promise<boolean> {
  if (!enabled) return false;
  return await run();
}

/** The Live overview reads the registry's worktree list rather than asking git per request. */
function liveSourcesOf(registry: WorkspaceRegistry): LiveSources {
  return { listWorkspaces: () => registry.list() };
}

/** The Sidecar's Diagnose branch lens finds the attached worktree in the registry, never by importing it. */
function sidecarWorkspacesOf(registry: WorkspaceRegistry): SidecarWorkspaces {
  return { listWorkspaces: () => registry.list() };
}

async function handleApiRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  watcher: ReturnType<typeof createDataWatcher>,
  assets: ReturnType<typeof resolveStaticAssets>,
  wsHealthTracker: WsHealthTracker,
  watcherHandles: WatcherHandles,
  registry: WorkspaceRegistry,
  /** Tagged for the workspace the request addressed. */
  broadcast: WebSocketBroadcaster,
): Promise<boolean> {
  // Before anything dispatches: a disabled feature refuses for that reason,
  // rather than for whichever precondition its handler would have checked
  // first. `ctx` is already the addressed workspace's, so the toggle is read
  // from the project the request named. See route-feature-gates.ts.
  if (enforceRouteFeatureGate(req, res, ctx)) {
    // Only web.sidecar gates the hub session routes. The hub moves on to
    // another host, which can claim the lock once this server gives it up.
    if (isHubSidecarPath((req.url || "/").split("?")[0])) releaseHubSessionHostAfterRefusal(ctx);
    return true;
  }
  if (handleWsHealthEndpoint(req, res, wsHealthTracker)) return true;
  if (await handleWorkspacesRoute(req, res, registry)) return true;
  if (handleLiveWorkRoute(req, res)) return true;
  if (await handleMcpRoute(req, res, ctx)) return true;
  if (await handleProjectRoute(req, res, ctx)) return true;
  if (await handleAppStateRoute(req, res, ctx)) return true;
  const workspace = ctx === registry.anchor.ctx ? null : ctx.workspace ?? null;
  if (await handleAppActRoute(req, res, ctx, { broadcast, workspace })) return true;
  if (await handleScopedRoute(true, () => handleGitRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(true, () => handleBranchHealthRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(true, () => handleRunCommandsRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(true, () => handleWorktreesRoute(req, res, ctx, { broadcast, onStatusInvalidate: invalidateRunCaches }))) return true;
  if (handleChangesetsRoute(req, res, ctx)) return true;
  if (await handleLiveRoute(req, res, ctx, liveSourcesOf(registry))) return true;
  if (isInScope(ctx.scope, "hench") && await handleLiveTaskRoute(req, res, ctx)) return true;
  if (isInScope(ctx.scope, "sourcevision") && (await handleLiveAnalyzeRoute(req, res, ctx, liveSourcesOf(registry)))) return true;
  if (await handleStatusRoute(req, res, ctx)) return true;
  if (handleHubAbsentRoute(req, res)) return true;
  if (await handleConfigRoute(req, res, ctx)) return true;
  if (await handleTrustRoute(req, res, ctx)) return true;
  if (await handleFeaturesRoute(req, res, ctx)) return true;
  if (await handleCliTimeoutRoute(req, res, ctx)) return true;
  if (await handleAgentPromptRoute(req, res, ctx)) return true;
  if (await handleLlmRoute(req, res, ctx)) return true;
  if (await handleProjectSettingsRoute(req, res, ctx)) return true;
  // Before the generic /api/rex/ router below, which would answer its own 404
  // for a path it does not know.
  if (await handleScopedRoute(isInScope(ctx.scope, "rex"), () => handleRexSettingsRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(true, () => handleCommandsRoute(req, res, ctx, broadcast, {
    onProjectInitialized: () => {
      clearStatusCache();
      // Layout first: the watchers below are registered against ctx's
      // directories, which init may have just moved under `.ndx/`.
      refreshProjectLayout(ctx, watcherHandles);
      reregisterProjectWatchers(ctx, watcher, { broadcast }, watcherHandles);
      if (isInScope(ctx.scope, "rex") && existsSync(ctx.rexDir)) {
        watcherHandles.prdCacheDir = join(ctx.rexDir, PRD_CACHE_DIR);
        void refreshPRDCache(ctx.rexDir);
      }
    },
  }))) return true;
  // Ask must be dispatched before the general sourcevision route so
  // `/api/sourcevision/ask` is not swallowed by the broader prefix match.
  if (await handleScopedRoute(isInScope(ctx.scope, "sourcevision"), () => handleSourcevisionAskRoute(req, res, ctx))) return true;
  if (isInScope(ctx.scope, "sourcevision") && handleSourcevisionRoute(req, res, ctx)) return true;
  if (isInScope(ctx.scope, "sourcevision") && handleIsoMapRoute(req, res, ctx)) return true;
  if (isInScope(ctx.scope, "rex") && handleSearchRoute(req, res, ctx)) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "rex"), () => handleRexRoute(req, res, ctx, broadcast))) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "hench"), () => handleHenchPrepRoute(req, res, ctx, broadcast))) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "hench"), () => handleHenchQueueRoute(req, res, ctx))) return true;
  if (isInScope(ctx.scope, "hench") && handleWorkTrendsRoute(req, res, ctx)) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "hench"), () => handleHenchRoute(req, res, ctx, broadcast, { onStatusInvalidate: invalidateRunCaches }))) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "hench"), () => handleWorkflowRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "hench"), () => handleAdaptiveRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "rex"), () => handleValidationRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "rex"), () => handleTokenUsageRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(isInScope(ctx.scope, "rex"), () => handleMergeGraphRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(true, () => handleSidecarRoute(req, res, ctx, broadcast, {
    workspaces: sidecarWorkspacesOf(registry),
    hub: { drawerHtml: () => assets?.getHubSessionHtml() ?? null },
  }))) return true;
  if (await handleScopedRoute(true, () => handleConnectionsRoute(req, res, ctx))) return true;
  if (await handleScopedRoute(true, () => handleTrackerRoute(req, res, ctx))) return true;
  if (handleDataRoute(req, res, ctx, watcher)) return true;
  if (assets && handleStaticRoute(req, res, ctx, assets)) return true;
  return false;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}

/**
 * 404 for an `X-Ndx-Workspace` naming no known worktree.
 *
 * JSON, not the HTML page below: the header is only ever set on a fetch —
 * `workspaceFetch` in the Workspaces board and `StartTaskButton` — never on a
 * navigation, so the caller is code and wants a body it can read. Which is
 * also why refusing is safe: no page load carries this header, so this cannot
 * 404 anybody's dashboard.
 *
 * Refusing beats the anchor fallback on reads as much as on writes. The board
 * polls `/api/hench/execute/status` per card with this header; answering about
 * the anchor puts the anchor's running task on a card labelled with someone
 * else's worktree. A 404 leaves the card's previous value alone (`loadSlice`
 * keeps it) until the next `/api/workspaces` load drops the card entirely.
 */
function respondUnknownWorkspaceHeader(res: ServerResponse, key: string, registry: WorkspaceRegistry): void {
  res.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify({
    error: `No workspace named "${key}" — it may have been removed since this page loaded.`,
    workspace: key,
    known: registry.keys(),
  }));
}

/** 404 for a `/w/<key>/` that names no known worktree, linking back to the anchor. */
function respondUnknownWorkspace(res: ServerResponse, key: string, registry: WorkspaceRegistry): void {
  // The anchor is listed as `/`, not `/w/<its key>/`: that is the address the
  // viewer builds for it (workspaceViewUrl) and the one whose workspace key is
  // null, which is what makes its untagged frames arrive.
  const known = registry.list().map((w) => {
    const href = w.isAnchor ? "/" : `/w/${encodeURIComponent(w.key)}/`;
    return `<li><a href="${href}">${escapeHtml(w.key)}</a>${w.isAnchor ? " (anchor)" : ""}</li>`;
  }).join("");
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Unknown workspace</title></head><body>` +
    `<h1>No workspace named &ldquo;${escapeHtml(key)}&rdquo;</h1>` +
    `<p>This server knows these worktrees:</p><ul>${known}</ul>` +
    `<p><a href="/">Open the anchor workspace</a></p></body></html>`;
  res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  res.end(html);
}

function createHttpServer(
  registry: WorkspaceRegistry,
  ws: ReturnType<typeof createWebSocketManager>,
  assets: ReturnType<typeof resolveStaticAssets>,
  wsHealthTracker: WsHealthTracker,
  token: string | null,
  credentials: CredentialStore | null,
) {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      // A Sidecar session's CLI presents its own broker credential, valid on its /mcp route only.
      if (handleRequestSecurity(req, res, { token, credentials, scopedCredential: isSidecarBrokerRequest })) return;
      // No credential: the public shell (viewer HTML, landing page, images),
      // which signs itself in, and nothing else — not even the unknown-
      // workspace page, which lists worktree names.
      if (isPublicOnlyRequest(req)) {
        req.url = stripWorkspaceSlot(req.url || "/").url;
        const { ctx } = registry.resolveWorkspace(req);
        if (assets && handleStaticRoute(req, res, ctx, assets)) return;
        refusePublicOnly(req, res);
        return;
      }
      // Request-scoped context. Two things can name a worktree and they do not
      // rank equally: `X-Ndx-Workspace` wins over a leading `/w/<key>/`.
      //
      // The slot says where the *page* is mounted, and the viewer prefixes
      // every root-relative fetch with it. The header says which worktree this
      // one request is about, which is how the Workspaces board — itself
      // served under some slot — starts and stops runs in the others. Reading
      // the slot first made every such action land on the board's own
      // worktree; `resolveWorkspace` has documented header-first since it was
      // written, and the dispatcher was the half that disagreed.
      //
      // The slot is stripped from the URL whichever one wins, so routes below
      // always see root-relative paths. An unknown key is refused either way,
      // in the form its caller can use: an HTML page for the slot (a
      // navigation), JSON for the header (a fetch). Falling back to the anchor
      // for an unrecognised header would answer about the wrong worktree under
      // the name the caller asked for — wrong for a write, and on a read it
      // paints the anchor's state onto another worktree's card.
      const slot = stripWorkspaceSlot(req.url || "/");
      let fromHeader = registry.workspaceFromHeader(req);
      if (fromHeader.kind === "unknown") {
        // One re-read of the worktree list before refusing: the registry only
        // rescans every 30s, so a worktree created since the last tick is
        // unknown here and would be refused for no good reason. `refresh()`
        // coalesces, so a burst of bad keys costs one `git worktree list`.
        await registry.refresh();
        fromHeader = registry.workspaceFromHeader(req);
      }
      let workspace;
      if (fromHeader.kind === "unknown") {
        respondUnknownWorkspaceHeader(res, fromHeader.key, registry);
        return;
      }
      if (fromHeader.kind === "known") {
        workspace = fromHeader.workspace;
      } else if (slot.key !== null) {
        const named = registry.get(slot.key);
        if (!named) {
          respondUnknownWorkspace(res, slot.key, registry);
          return;
        }
        workspace = named;
      } else {
        workspace = registry.resolveWorkspace(req);
      }
      if (slot.key !== null) req.url = slot.url;
      // A worktree created by this request has its PRD cache still in flight.
      await workspace.ready;
      const { ctx, watcher, handles: watcherHandles } = workspace;
      // Frames this request causes are about its workspace.
      const broadcast = tagBroadcaster(ws.broadcast, frameTagOf(workspace));
      if (handleConfigEndpoint(req, res, ctx)) return;
      if (handleReloadSignalEndpoint(req, res, ws, broadcast)) return;
      if (await handleApiRoutes(req, res, ctx, watcher, assets, wsHealthTracker, watcherHandles, registry, broadcast)) return;
      res.writeHead(404);
      res.end("Not found");
    } catch (err) {
      // A config save refused because a run holds n-dx's config is the
      // operator's 409, from whichever route made it.
      if (respondIfConfigHeld(res, err)) return;
      // An async request handler that throws is an unhandled rejection, and
      // node's default is to take the process down — one malformed request
      // would stop the dashboard for every worktree. Answer 500 instead.
      console.error("[server] request failed:", err);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      }
      if (!res.writableEnded) res.end(JSON.stringify({ error: "Internal server error" }));
    }
  });

  server.on("upgrade", (req, socket, head) => {
    ws.handleUpgrade(req, socket, head, () => hubSessionUpgradeRefusal(req, registry));
  });
  return server;
}

/** Give up the hub session host lock in the background after web.sidecar refused a hub session request. */
function releaseHubSessionHostAfterRefusal(ctx: ServerContext): void {
  releaseHubSessionHostForSidecarOff(ctx).catch((err: Error) => {
    console.error(`[sidecar] failed to release the hub session host lock: ${err.message}`);
  });
}

/**
 * The web.sidecar refusal for a hub session upgrade, as handleApiRoutes
 * answers the same paths over HTTP, so the hub's upgrade failover moves on to
 * another host. Null for every other path: those upgrades are the dashboard's
 * own socket, which no toggle governs.
 */
function hubSessionUpgradeRefusal(req: IncomingMessage, registry: WorkspaceRegistry): string | null {
  const pathname = stripWorkspaceSlot(req.url || "/").url.split("?")[0];
  if (!isHubSidecarPath(pathname)) return null;
  const { ctx } = registry.resolveWorkspace(req);
  const refusal = featureDisabledUpgradeResponse(pathname, ctx);
  if (refusal !== null) releaseHubSessionHostAfterRefusal(ctx);
  return refusal;
}

function logStartup(
  actualPort: number,
  ctx: ServerContext,
  henchRunsDir: string,
  token: string | null = null,
  credentials: CredentialStore | null = null,
): void {
  const label = ctx.scope ? `${ctx.scope} viewer` : "n-dx dashboard";
  // With a token the URL carries a single-use landing nonce — never the token.
  const base = `http://127.0.0.1:${actualPort}/`;
  console.log(`${label} running at ${token && credentials ? urlWithNonce(base, credentials.mintNonce().nonce) : `http://127.0.0.1:${actualPort}`}`);
  if (token) console.log("  The link signs in one browser tab, once, within a minute; run `ndx start` again for a fresh one.");
  if (isInScope(ctx.scope, "sourcevision")) {
    console.log(`Serving data from: ${ctx.svDir}`);
  }
  if (isInScope(ctx.scope, "rex") && existsSync(ctx.rexDir)) {
    console.log(`Rex PRD data from: ${ctx.rexDir}`);
  }
  if (isInScope(ctx.scope, "hench") && existsSync(henchRunsDir)) {
    console.log(`Hench runs from: ${henchRunsDir}`);
  }
  // Repository trust, same evaluation hench applies at run start and the
  // dashboard shows as a strip. Silent when the checkout matches the defaults
  // or the user has trusted it; loud otherwise, because `ndx start` is often
  // the first thing run on a fresh clone.
  try {
    const trust = evaluateRepoTrust(ctx.projectDir);
    if (trust.restricted) {
      for (const line of formatRepoTrustReport(trust, { acceptCommand: "ndx trust accept ." })) console.log(line);
    }
  } catch {
    // Never block startup on the trust store.
  }
  console.log(`MCP (rex):          http://127.0.0.1:${actualPort}/mcp/rex`);
  console.log(`MCP (sourcevision): http://127.0.0.1:${actualPort}/mcp/sourcevision`);
  console.log(`WebSocket available at ws://127.0.0.1:${actualPort}`);
  if (ctx.scope) console.log(`Scope: ${ctx.scope} (standalone mode)`);
  if (ctx.dev) console.log("Dev mode: live reload enabled");
  console.log("");
  console.log("MCP setup:");
  const headerFlag = token ? ' --header "X-Ndx-Token: <token from <ndx home>/auth.token>"' : "";
  console.log("  Claude:  claude mcp add --transport http rex http://127.0.0.1:" + actualPort + "/mcp/rex" + headerFlag);
  console.log("           claude mcp add --transport http sourcevision http://127.0.0.1:" + actualPort + "/mcp/sourcevision" + headerFlag);
  console.log("  Codex:   configured automatically via .codex/config.toml (stdio)");
  console.log("");
  console.log("Press Ctrl+C to stop.");
}

/** Interval (ms) for broadcasting WS health metrics to connected clients. */
const WS_HEALTH_BROADCAST_INTERVAL_MS = 10_000;

/**
 * Periodically broadcast WebSocket connection health metrics.
 * Follows the same pattern as heartbeat/concurrency/memory monitors.
 */
function startWsHealthBroadcast(
  broadcast: (data: unknown) => void,
  tracker: WsHealthTracker,
  clientCount: () => number,
): ReturnType<typeof setInterval> {
  return setInterval(() => {
    // Sync active count with actual client set to correct any drift
    tracker.syncActiveCount(clientCount());
    const snapshot = tracker.getSnapshot();
    broadcast({
      type: "ws:health-status",
      ...snapshot,
    });
  }, WS_HEALTH_BROADCAST_INTERVAL_MS);
}

/** Interval (ms) for the --verbose "still serving" console heartbeat. */
const VERBOSE_HEARTBEAT_INTERVAL_MS = 60_000;

/**
 * Print a periodic "still serving" line to the terminal under --verbose.
 * The server is otherwise silent between the startup banner and shutdown,
 * which makes a live process indistinguishable from a hung one.
 */
function startVerboseHeartbeat(
  startedAtMs: number,
  clientCount: () => number,
): ReturnType<typeof setInterval> | null {
  if (!isVerbose()) return null;
  return setInterval(() => {
    const uptimeSec = Math.round((Date.now() - startedAtMs) / 1000);
    verbose(`  … still serving (uptime ${uptimeSec}s, ${clientCount()} connected client${clientCount() === 1 ? "" : "s"})`);
  }, VERBOSE_HEARTBEAT_INTERVAL_MS);
}

/**
 * The dashboard surfaces a failing rex spawn's stderr as the error it shows, so
 * rex's v1-layout deprecation notice would lead every message. Every spawn site
 * inherits `process.env`; turning the notice off here covers them all, and the
 * dashboard can state the deprecation itself.
 */
export function silenceChildLegacyNotice(env: NodeJS.ProcessEnv = process.env): void {
  env["NDX_LEGACY_NOTICE"] = "off";
}

export async function startServer(
  targetDir: string,
  port: number = DEFAULT_PORT,
  opts: ServerOptions = {},
): Promise<StartResult> {
  silenceChildLegacyNotice();
  // Before anything is spawned: only the runs given it explicitly stop for a hold.
  takeUpdateHoldFile();
  const absDir = resolve(targetDir);
  const layout = resolveLayout(absDir);
  const svDir = layout.sourcevisionDir;
  const rexDir = layout.rexDir;
  const dev = opts.dev ?? false;
  const scope = opts.scope;

  // ── Dynamic port allocation ───────────────────────────────────────────────
  // Try the requested port first (with retries to handle the TIME_WAIT window
  // that follows a recent server shutdown), then fall back to the next
  // available port in range 3117–3200 if the preferred port remains occupied.
  const allocation = await findAvailablePort(port, undefined, undefined, {
    maxRetries: 5,
    retryDelayMs: 100,
    backoffFactor: 2,
  });
  const actualPort = allocation.port;

  // `isFallback`, not `!isOriginal`: a requested port of 0 binds a port that
  // is not the number asked for, but the request was honoured, so there is no
  // fallback to announce. See PortAllocationResult.isFallback.
  if (allocation.isFallback) {
    console.log(
      `Port ${allocation.requestedPort} is in use — using port ${actualPort} instead.`,
    );
  }

  if (isInScope(scope, "sourcevision") && !existsSync(svDir)) {
    console.log("No .sourcevision/ directory found — landing page will be shown at /");
    console.log("Run 'ndx init .' to initialize, then 'ndx plan .' to analyze.");
  }

  // Resolve static assets
  const assets = resolveStaticAssets(dev);
  if (!assets) {
    console.error("Viewer HTML not found. Run 'npm run build:viewer' first.");
    process.exit(1);
  }

  // Ensure legacy .rex/prd.json is migrated to folder-tree format before serving any PRD-backed routes
  if (isInScope(scope, "rex")) {
    const migrationResult = await ensureLegacyPrdMigrated(absDir);
    if (migrationResult.migrated) {
      const itemCount = migrationResult.itemCount ?? 0;
      console.log(
        `✓ Migrated ${itemCount} item(s) from legacy prd.json to folder-tree format.\n` +
        `  Backup saved to: ${migrationResult.backupPath}`
      );
    }
  }

  // Create server context
  const ctx: ServerContext = {
    projectDir: absDir,
    svDir,
    rexDir,
    dev,
    scope,
    port: actualPort,
    startedAt: new Date().toISOString(),
  };

  const watcher = createDataWatcher(ctx, assets.viewerPath);
  const wsHealthTracker = new WsHealthTracker();
  // Per-user token: created on first use, shared by every server this user
  // starts, required on every request and handshake once configured.
  const token = opts.tokenFile ? ensureAuthToken(opts.tokenFile) : null;
  // Browser sessions, landing nonces and WebSocket tickets this process
  // issues; in memory, so a restart revokes them (shared/auth.ts).
  const credentials = token ? new CredentialStore() : null;
  const ws = createWebSocketManager({ healthTracker: wsHealthTracker, token, credentials });
  const watcherHandles = registerWatchers(ctx, watcher, ws, assets.viewerPath);

  // Start heartbeat monitor — periodically checks for unresponsive tasks and
  // broadcasts alerts via WebSocket.
  // Monitors run once per process. Heartbeat and concurrency read the anchor's
  // runs, so their frames are the anchor's; memory is the machine's, so every
  // workspace's viewer should see it.
  const anchorBroadcast = tagBroadcaster(ws.broadcast, workspaceTagOf(ctx));
  const everyWorkspaceBroadcast = tagBroadcaster(ws.broadcast, BROADCAST_ALL_WORKSPACES);
  if (isInScope(scope, "hench")) {
    sweepStaleContextNotes().catch((err: unknown) => {
      console.warn(`[hench] stale context-file sweep failed: ${(err as Error).message}`);
    });
    startHeartbeatMonitor(watcherHandles.henchRunsDir, anchorBroadcast);
    startConcurrencyMonitor(ctx, anchorBroadcast);
    startMemoryMonitor(everyWorkspaceBroadcast, watcherHandles.henchRunsDir);

    // Start periodic usage cleanup — prunes orphaned aggregation entries
    // for tasks that no longer exist in the PRD (configurable, default weekly).
    const cleanupInterval = registerUsageScheduler({
      ctx,
      getAggregator: () => getAggregator(watcherHandles.henchRunsDir),
      broadcast: anchorBroadcast,
      collectAllIds: collectAllIds as CollectAllIdsFn,
      loadPRD: loadPRDSync,
    } satisfies RegisterSchedulerOptions);
    watcherHandles.monitorIntervals.push(cleanupInterval);
  }

  // Start WS health broadcast — periodically sends connection health
  // metrics to all connected dashboard clients.
  const wsHealthInterval = startWsHealthBroadcast(everyWorkspaceBroadcast, wsHealthTracker, ws.clientCount);
  watcherHandles.monitorIntervals.push(wsHealthInterval);

  // Under --verbose, periodically confirm the server is still alive — it's
  // otherwise silent between the startup banner and shutdown.
  const verboseHeartbeatInterval = startVerboseHeartbeat(Date.now(), ws.clientCount);
  if (verboseHeartbeatInterval) watcherHandles.monitorIntervals.push(verboseHeartbeatInterval);

  // Wire MCP route factories — must run before the first request is handled.
  initMcpRoutes({
    rex: (rctx) => createRexMcpServer(rctx.projectDir),
    sv: (rctx) => createSourcevisionMcpServer(rctx.projectDir),
  });

  // Start MCP schema watcher — replaces factories with subprocess proxies when
  // either package's dist/ directory changes after a rebuild.  New MCP sessions
  // created after a rebuild will serve the updated tool schemas; active sessions
  // are unaffected and continue with their existing McpServer instances.
  const mcpSchemaWatchers = startMcpSchemaWatcher();
  for (const w of mcpSchemaWatchers) watcherHandles.watchers.push(w);

  // Workspaces: the anchor is what was set up above, eagerly, exactly as
  // before; any other worktree of this repository is created on first use.
  const registry = new WorkspaceRegistry({
    anchor: { ctx, watcher, handles: watcherHandles },
    hooks: createWorkspaceHooks(ws),
    log: isVerbose() ? verbose : () => {},
  });
  registry.start();

  // Live overview frames: repository-wide, so every workspace's viewer gets them.
  watcherHandles.monitorIntervals.push(startLiveMonitor(registry.anchor.ctx, liveSourcesOf(registry), everyWorkspaceBroadcast));

  // ── Generate ephemeral PRD JSON cache ────────────────────────────────
  // `.rex/.cache/prd.json` is the fast-path read target for all web route
  // handlers while the server is running; a folder tree has no `prd.md` or
  // `prd.json` for `loadPRDSync` to fall back to. So it is written before the
  // server listens: a request can never beat it and answer 404. The rex
  // watcher refreshes it on every change; the `.cache/` directory is removed
  // on shutdown.
  if (isInScope(scope, "rex") && existsSync(rexDir)) {
    await refreshPRDCache(rexDir);
    void takeUpBuilds(registry.anchor.ctx);
  }

  const server = createHttpServer(registry, ws, assets, wsHealthTracker, token, credentials);

  return new Promise<StartResult>((resolvePromise, rejectPromise) => {
    server.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        rejectPromise(
          new Error(`Port ${actualPort} became unavailable during startup. Please try again.`),
        );
      } else if (err.code === "EACCES") {
        rejectPromise(
          new Error(
            `Permission denied for port ${actualPort}. ` +
            `Try a port above 1024 or run with elevated privileges.`,
          ),
        );
      } else {
        rejectPromise(err);
      }
    });

    server.listen(actualPort, LOOPBACK_HOST, async () => {
      // Write port file so the orchestrator can discover the actual port
      // (especially important in background mode where stdout is unavailable).
      // Resolved, not `PORT_FILE` joined to the root: core's `web.js` waits on
      // the resolver's answer, so on a `.ndx/` project a root-level file is
      // one nobody reads — `ndx start --background` then times out and
      // reports the requested port instead of the one actually bound.
      const portFilePath = resolveWebPaths(absDir).portFile;
      try {
        await writeFile(portFilePath, String(actualPort) + "\n", "utf-8");
      } catch {
        // Non-fatal: port file is a convenience, not a requirement
      }

      logStartup(actualPort, ctx, watcherHandles.henchRunsDir, token, credentials);

      // ── Graceful shutdown ───────────────────────────────────────────────
      // Single handler coordinates cleanup in dependency order:
      //   0. File watchers + PRD cache  (release OS resources)
      //   1. Hench child processes      (avoid orphaned agents)
      //   2. WebSocket connections      (clean close frames)
      //   3. HTTP server                (drain in-flight requests)
      //   4. Port file                  (orchestrator discovery)
      // A second signal forces immediate exit; overall timeout prevents hangs.
      registerShutdownHandlers(server, ws, portFilePath, actualPort, undefined, {}, watcherHandles, registry);
      // Last-resort safety net: remove PRD cache even if graceful shutdown never runs.
      if (watcherHandles.prdCacheDir) {
        const cacheToRemove = watcherHandles.prdCacheDir;
        process.once("exit", () => { try { rmSync(cacheToRemove, { recursive: true, force: true }); } catch { /* ignore */ } });
      }

      resolvePromise({
        port: actualPort,
        isFallback: allocation.isFallback,
      });
    });
  });
}
