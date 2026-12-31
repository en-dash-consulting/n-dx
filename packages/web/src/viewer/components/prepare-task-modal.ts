/**
 * Prepare task — every per-task `ndx work` option for one run, before it starts.
 *
 * Fed by `GET /api/hench/prep/:taskId`: hench's resolved settings with the
 * source of each, the refusals a run would hit, the vendor's model catalog,
 * the workspace and the hub's admission state. The modal shows which fields
 * changed, the preflight list, the equivalent terminal command, and a brief
 * preview, and Execute posts `{taskId, options}` with the changed fields alone.
 *
 * A change can be for this run or for the task. Execute carries the edits and
 * nothing else; Save writes them onto the PRD item through
 * `PUT /api/hench/prep/:taskId`, where `ndx work` reads them from a terminal
 * too. Two buttons on purpose: "run it differently once" and "this is how this
 * task should be run" are different intentions, and conflating them would make
 * every experiment permanent.
 *
 * A save carries the version the GET reported, so one made against a read
 * someone else has overtaken is refused rather than silently winning; the 409
 * brings back the current block, and the conflict panel offers Reload or
 * Overwrite.
 *
 * Start lives here and Stop lives in Live: a started run hands off to
 * `/live/task/:taskId`. A run the hub queues stays here, showing its position.
 *
 * Every request names the workspace with `X-Ndx-Workspace` when the modal was
 * opened for one other than the viewer's own (a Workspaces card); otherwise the
 * viewer's base-path fetch addresses its own workspace.
 *
 * All state derivation is in `prepare-task-model.ts`; this file renders it.
 */

import { h, Fragment } from "preact";
import { ActionIcon } from "./action-icon.js";
import type { ComponentChildren } from "preact";
import { useState, useEffect, useCallback, useRef, useMemo } from "preact/hooks";
import { useFocusTrap } from "../hooks/index.js";
import { BodyPortal } from "./body-portal.js";
import { CopyTextButton } from "./copy-text-button.js";
import { QueuedNotice } from "./queued-notice.js";
import { acceptedNotice, configChangedPaths, ConfigChangedAccept } from "./config-changed-accept.js";
import { SandboxGateOffer, sandboxGateOf, sandboxOffNotice, type SandboxGate } from "./sandbox-gate-offer.js";
import { noteRestrictedReply } from "./repo-trust-strip.js";
import { RUN_OPTION_SPECS } from "../external.js";
import type { RunOptionKey } from "../external.js";
import {
  admissionLine,
  changeCount,
  commandLine,
  defaultsOf,
  effective,
  isChanged,
  maxTurnsApplies,
  modelChoices,
  optionsProblem,
  providerChoices,
  quickReviewApplies,
  resetField,
  reviewModeOf,
  reviewModelField,
  runOptionsOf,
  setField,
  sourceOf,
  isSavedOnTask,
  fallbackOf,
  saveBodyOf,
  saveCount,
  savedCount,
  standingRefusals,
  workspaceWarnings,
} from "./prepare-task-model.js";
import type { PrepDefaults, PrepEdits, PrepResponse, QueuedReply } from "./prepare-task-model.js";

export interface PrepareTaskModalProps {
  taskId: string;
  /** Address this workspace instead of the viewer's own (sent as `X-Ndx-Workspace`). */
  workspace?: string;
  onClose: () => void;
  /** Open the task's Live page — after a start, or from the queued notice. */
  onOpenLive: (taskId: string) => void;
  /**
   * Where the task's Live page is when it is not in this viewer's workspace.
   * Used as the queued notice's link target; clicks still go through `onOpenLive`.
   */
  liveHref?: (taskId: string) => string;
}

const TITLE_ID = "prepare-task-title";

type Reply = { ok: boolean; status: number; data: Record<string, unknown> };

/**
 * One request to the prep and execute routes: GET with no body, POST with
 * one, and `method` when the caller names it (PUT, saving run settings).
 * `workspace`, when given, travels as `X-Ndx-Workspace` on every request: a
 * modal or button for another worktree must read AND write that worktree. A
 * body that is not JSON reads as `{ error: "HTTP <status>" }`.
 */
export async function workspaceRequest(workspace: string | undefined, path: string, body?: unknown, method?: "PUT"): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (workspace) headers["X-Ndx-Workspace"] = workspace;
  const res = await fetch(path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  return { ok: res.ok, status: res.status, data: data as Record<string, unknown> };
}

/** A `run` block as a PUT carries it; `null` clears the task's settings. */
type RunBlock = Record<string, unknown> | null;

interface SaveConflict {
  /** The block the server holds now. */
  saved: RunBlock;
  /** The version the refusal named; resending with it is the overwrite. */
  version: string;
  /** The write that was refused, to resend as it was. */
  attempted: RunBlock;
}

const PERMISSION_MODES = RUN_OPTION_SPECS.find((s) => s.key === "permissionMode")?.values ?? [];
const REVIEWER_VENDORS = RUN_OPTION_SPECS.find((s) => s.key === "reviewVendor")?.values ?? [];

/**
 * Keyed by task id, so a different `taskId` is a different modal: edits, preview
 * and queued state belong to the task they were made for and are never carried
 * to another one, whichever host mounts this.
 */
export function PrepareTaskModal(props: PrepareTaskModalProps) {
  return h(PrepareTaskModalBody, { key: props.taskId, ...props });
}

function PrepareTaskModalBody({ taskId, workspace, onClose, onOpenLive, liveHref }: PrepareTaskModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [prep, setPrep] = useState<PrepResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [edits, setEdits] = useState<PrepEdits>({});
  const [preview, setPreview] = useState<{ brief: string | null; error: string | null; loading: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);
  const [canMigrate, setCanMigrate] = useState(false);
  /** The changed paths when the start was refused because n-dx's config changed since the last run. */
  const [configChanged, setConfigChanged] = useState<string[] | null>(null);
  /** Set when the start was refused at the sandbox gate: where the switch is. */
  const [sandboxGate, setSandboxGate] = useState<SandboxGate | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /**
   * Set when a save lost a race: the block and version the server holds now,
   * and what this modal tried to write — `null` for a clear — so Overwrite
   * resends that same write rather than one rebuilt from the form, which
   * after a refused clear would put the old settings back instead.
   */
  const [conflict, setConflict] = useState<SaveConflict | null>(null);
  /** The inline confirm before clearing a task's saved settings. */
  const [confirmClear, setConfirmClear] = useState(false);
  const [queued, setQueued] = useState<QueuedReply | null>(null);
  // The hub dropped the queued run at its turn; Execute is offered again.
  const [queueDropped, setQueueDropped] = useState(false);
  const onQueueDropped = useCallback(() => setQueueDropped(true), []);

  // Focus moves in on open — to the close button, the first control, so the
  // trap's wrap points hold from the start — and goes back to whatever opened
  // the modal on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>(".prep-close")?.focus();
    return () => {
      if (opener && opener !== document.body && opener.isConnected) opener.focus();
    };
  }, []);
  useFocusTrap(dialogRef, true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Capture phase + stopImmediatePropagation: a host's own document
      // Escape listener (the PRD detail panel) must not also close.
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const request = useCallback(
    (path: string, body?: unknown, method?: "PUT") => workspaceRequest(workspace, path, body, method),
    [workspace],
  );

  // The change is accepted, not run: the operator starts again from here.
  const onConfigAccepted = useCallback((accepted: string[]) => {
    setConfigChanged(null);
    setExecError(null);
    setNotice(acceptedNotice(accepted));
  }, []);

  // The file is written, the run is not started: the operator executes again.
  const onSandboxOff = useCallback((written: { localFile: string; created: boolean }) => {
    setSandboxGate(null);
    setExecError(null);
    setNotice(sandboxOffNotice(written));
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const reply = await request(`/api/hench/prep/${encodeURIComponent(taskId)}`);
      if (!reply.ok) {
        setLoadError((reply.data.error as string) || `Could not load the run settings (${reply.status})`);
        return;
      }
      setPrep(reply.data as unknown as PrepResponse);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load the run settings");
    }
  }, [request, taskId]);
  useEffect(() => { void load(); }, [load]);

  const defaults = useMemo(() => (prep ? defaultsOf(prep) : null), [prep]);

  // An edit made after a refusal is a new intent. The conflict panel goes with
  // it, since Overwrite resends the refused write as it was, and would drop
  // what was typed since; saving again puts the new write up for the same check.
  const edit = useCallback((next: PrepEdits) => {
    setEdits(next);
    setConflict(null);
  }, []);

  /**
   * Write the task's run settings.
   *
   * `block` is what to save; `null` clears. The version travels so the server
   * can refuse a save made against a read someone else has since overtaken —
   * a 409 brings back the current block, which is what the conflict panel
   * offers to reload or overwrite.
   */
  const saveSettings = useCallback(async (block: RunBlock, version: string) => {
    setBusy(true);
    setSaveError(null);
    setConflict(null);
    setNotice(null);
    try {
      const reply = await request(
        `/api/hench/prep/${encodeURIComponent(taskId)}`,
        { run: block, version },
        "PUT",
      );
      if (reply.status === 409 && reply.data.conflict === true) {
        setConflict({
          saved: (reply.data.saved ?? null) as RunBlock,
          version: String(reply.data.version ?? "none"),
          attempted: block,
        });
        return false;
      }
      if (!reply.ok) {
        setSaveError((reply.data.error as string) || `Could not save (${reply.status})`);
        return false;
      }
      // Reload rather than patch local state: the sources, the fallbacks and
      // the version all move with a save, and the server is the one that knows
      // what they became.
      await load();
      setEdits({});
      const workspaceInfo = reply.data.workspace as { branch?: string; isAnchor?: boolean } | undefined;
      setNotice(
        block === null
          ? "Cleared the settings saved on this task"
          : workspaceInfo && workspaceInfo.isAnchor === false
            ? `Saved on branch ${workspaceInfo.branch ?? "this worktree"}; lands when the branch merges`
            : "Saved",
      );
      return true;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save the run settings");
      return false;
    } finally {
      setBusy(false);
    }
  }, [request, taskId, load]);

  /** Save what the modal shows now. */
  const save = useCallback(() => {
    if (!prep || !defaults) return;
    setConfirmClear(false);
    void saveSettings(saveBodyOf(prep, defaults, edits), prep.savedVersion ?? "none");
  }, [prep, defaults, edits, saveSettings]);

  /** Clear the task's saved settings outright. */
  const clearSaved = useCallback(() => {
    if (!prep) return;
    setConfirmClear(false);
    void saveSettings(null, prep.savedVersion ?? "none");
  }, [prep, saveSettings]);

  /** Take the server's version of the settings and drop the local edits. */
  const reloadFromConflict = useCallback(() => {
    setConflict(null);
    setEdits({});
    void load();
  }, [load]);

  /**
   * Resend the refused write against the version the refusal named — which
   * is the overwrite. The same write, a clear included: what the reader
   * confirmed is what lands.
   */
  const overwriteConflict = useCallback(() => {
    if (!conflict) return;
    void saveSettings(conflict.attempted, conflict.version);
  }, [conflict, saveSettings]);

  const execute = useCallback(async () => {
    if (!defaults) return;
    setBusy(true);
    setExecError(null);
    setNotice(null);
    setCanMigrate(false);
    setConfigChanged(null);
    setSandboxGate(null);
    setQueued(null);
    setQueueDropped(false);
    try {
      const reply = await request("/api/hench/execute", { taskId, options: runOptionsOf(defaults, edits) });
      if (reply.ok && reply.data.queued === true) {
        setQueued(reply.data as unknown as QueuedReply);
        return;
      }
      if (reply.ok) {
        onOpenLive(taskId);
        return;
      }
      setExecError((reply.data.error as string) || `Failed (${reply.status})`);
      noteRestrictedReply(reply.data);
      if (reply.data.migratable === true) setCanMigrate(true);
      setConfigChanged(configChangedPaths(reply.data));
      setSandboxGate(sandboxGateOf(reply.data));
    } catch (err) {
      setExecError(err instanceof Error ? err.message : "Failed to start the run");
    } finally {
      setBusy(false);
    }
  }, [defaults, edits, request, taskId, onOpenLive]);

  // Same second, explicit request StartTaskButton makes: migrating is consent
  // on its own, and it does not start the task.
  const migrate = useCallback(async () => {
    setBusy(true);
    try {
      const reply = await request("/api/hench/execute", { taskId, migrateSlugs: true });
      if (!reply.ok) {
        setExecError((reply.data.error as string) || `Migration failed (${reply.status})`);
        if (reply.status === 409) setCanMigrate(false);
        return;
      }
      setCanMigrate(false);
      setExecError(null);
      setNotice((reply.data.message as string) || "The PRD tree was migrated.");
      await load();
    } catch (err) {
      setExecError(err instanceof Error ? err.message : "Migration failed");
    } finally {
      setBusy(false);
    }
  }, [request, taskId, load]);

  // Each preview request, and each Back, takes a new number; a reply whose
  // number is no longer current was asked for options the reader has since left
  // (Back, then an edit, or a newer request) and must not reopen the preview.
  const previewSeq = useRef(0);
  // Set by Back so the Preview button, once the form is back, takes focus.
  const returnToPreviewButton = useRef(false);

  const showPreview = useCallback(async () => {
    if (!defaults) return;
    const seq = ++previewSeq.current;
    setPreview({ brief: null, error: null, loading: true });
    try {
      const reply = await request(`/api/hench/prep/${encodeURIComponent(taskId)}/preview`, {
        options: runOptionsOf(defaults, edits),
      });
      if (seq !== previewSeq.current) return;
      const brief = typeof reply.data.brief === "string" ? reply.data.brief : null;
      setPreview({
        brief,
        error: reply.ok ? null : (reply.data.error as string) || `Preview failed (${reply.status})`,
        loading: false,
      });
    } catch (err) {
      if (seq !== previewSeq.current) return;
      setPreview({ brief: null, error: err instanceof Error ? err.message : "Preview failed", loading: false });
    }
  }, [defaults, edits, request, taskId]);

  const closePreview = useCallback(() => {
    previewSeq.current++;
    returnToPreviewButton.current = true;
    setPreview(null);
  }, []);

  // Toggling swaps the focused button out of the DOM; put focus where the
  // reader's place is: the preview heading on open, the Preview button on Back.
  const previewOpen = preview !== null;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (previewOpen) {
      dialog.querySelector<HTMLElement>(".prep-preview-title")?.focus();
    } else if (returnToPreviewButton.current) {
      returnToPreviewButton.current = false;
      dialog.querySelector<HTMLElement>(".prep-preview-btn")?.focus();
    }
  }, [previewOpen]);

  const onBackdrop = useCallback((e: MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  }, [onClose]);

  let body: ComponentChildren;
  if (loadError) {
    body = h("div", { class: "prep-body" },
      h("p", { class: "prep-error", role: "alert" }, loadError),
      h("button", { type: "button", class: "prep-btn", onClick: () => void load() }, "Retry"),
    );
  } else if (!prep || !defaults) {
    body = h("div", { class: "prep-body" }, h("p", { class: "prep-loading", role: "status" }, "Reading the run settings…"));
  } else if (preview) {
    body = h(PreviewPanel, { preview, onBack: closePreview });
  } else {
    body = h(Form, {
      prep, defaults, edits, setEdits: edit, taskId, busy, execError, canMigrate, notice, queued, queueDropped, onQueueDropped,
      configChanged, request, onConfigAccepted, sandboxGate, onSandboxOff,
      saveError, conflict, confirmClear, setConfirmClear,
      onSave: save, onClearSaved: clearSaved,
      onReloadConflict: reloadFromConflict, onOverwriteConflict: overwriteConflict,
      onExecute: execute, onMigrate: migrate, onPreview: showPreview, onOpenLive, liveHref,
    });
  }

  // Opened from inside page content (the Work page's "Up next" card), so it
  // has to leave that content's stacking context to stay on top.
  return h(BodyPortal, null,
    h("div", { class: "prep-backdrop", onClick: onBackdrop },
      h("div", {
        ref: dialogRef,
        class: "prep-modal",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": TITLE_ID,
      },
        h(Header, { prep, taskId, onClose }),
        body,
      ),
    ),
  );
}

// ── Header ───────────────────────────────────────────────────────────

function Header({ prep, taskId, onClose }: { prep: PrepResponse | null; taskId: string; onClose: () => void }) {
  const task = prep?.task ?? null;
  const detail = prep?.detail ?? null;
  return h("header", { class: "prep-header" },
    h("div", { class: "prep-header-text" },
      h("h2", { id: TITLE_ID, class: "prep-title" }, "Prepare task"),
      task ? h("div", { class: "prep-task-title" }, task.title) : null,
      detail && detail.parentChain.length > 0
        ? h("div", { class: "prep-parent-chain" }, detail.parentChain.join(" › "))
        : null,
      h("div", { class: "prep-task-meta" },
        task ? h("span", { class: "prep-chip" }, task.status) : null,
        detail?.priority ? h("span", { class: "prep-chip" }, detail.priority) : null,
        detail ? h("span", { class: "prep-chip" }, `${detail.criteriaCount} criteria`) : null,
        h("span", { class: "prep-chip prep-chip-id", title: taskId }, taskId.slice(0, 8)),
      ),
    ),
    h("button", { type: "button", class: "prep-close", onClick: onClose, "aria-label": "Close" }, h(ActionIcon, { name: "close" })),
  );
}

// ── Form ─────────────────────────────────────────────────────────────

interface FormProps {
  prep: PrepResponse;
  defaults: PrepDefaults;
  edits: PrepEdits;
  setEdits: (edits: PrepEdits) => void;
  taskId: string;
  busy: boolean;
  execError: string | null;
  canMigrate: boolean;
  /** The changed paths of a config-changed refusal, or null. */
  configChanged: string[] | null;
  request: (path: string, body?: unknown) => Promise<Reply>;
  onConfigAccepted: (accepted: string[]) => void;
  /** Where the sandbox switch is, when the start was refused at the sandbox gate. */
  sandboxGate: SandboxGate | null;
  onSandboxOff: (written: { localFile: string; created: boolean }) => void;
  notice: string | null;
  queued: QueuedReply | null;
  queueDropped: boolean;
  onQueueDropped: () => void;
  saveError: string | null;
  conflict: SaveConflict | null;
  confirmClear: boolean;
  setConfirmClear: (on: boolean) => void;
  onSave: () => void;
  onClearSaved: () => void;
  onReloadConflict: () => void;
  onOverwriteConflict: () => void;
  onExecute: () => void;
  onMigrate: () => void;
  onPreview: () => void;
  onOpenLive: (taskId: string) => void;
  liveHref?: (taskId: string) => string;
}

function Form(props: FormProps) {
  const { prep, defaults, edits, setEdits, taskId, busy, execError, canMigrate, notice, queued } = props;
  const { saveError, conflict, confirmClear, setConfirmClear } = props;
  const set = (key: RunOptionKey, value: unknown) => {
    let next = setField(defaults, edits, key, value);
    // Leaving pair drops its reviewer, so the field does not linger as a change.
    if (key === "reviewMode" && value !== "pair") next = resetField(next, "reviewVendor");
    // The review model is the reviewer's: a new mode or reviewer may name
    // another vendor, so a model chosen for the old one goes and the field
    // shows the new reviewer's default.
    if (key === "reviewMode" || key === "reviewVendor") next = resetField(next, "reviewModel");
    // Back at what the run would use anyway is not a change.
    if (key === "reviewModel" && value === reviewModelField(prep, defaults, resetField(next, "reviewModel")).fallback) {
      next = resetField(next, "reviewModel");
    }
    setEdits(next);
  };
  const reset = (key: RunOptionKey) => setEdits(resetField(edits, key));
  const field = (key: RunOptionKey) => ({
    id: `prep-${key}`,
    source: sourceOf(prep, key),
    saved: isSavedOnTask(prep, key),
    fallback: fallbackOf(prep, key),
    changed: isChanged(edits, key),
    onReset: () => reset(key),
  });

  const reviewMode = reviewModeOf(defaults, edits);
  const reviewOn = reviewMode !== "off";
  const pairSupported = prep.pairSupported === true;
  const executor = prep.resolved.vendor.value;
  const turnsApply = maxTurnsApplies(defaults, edits);
  const refusals = standingRefusals(prep, defaults, edits);
  const quickReviewOk = quickReviewApplies(defaults, edits);
  const warnings = workspaceWarnings(prep, effective(defaults, edits, "provider"));
  const admission = admissionLine(prep.admission);
  const problem = optionsProblem(defaults, edits);
  const changes = changeCount(defaults, edits);
  const alreadySaved = savedCount(prep);
  const hasEdits = Object.keys(edits).length > 0;
  const offAnchor = prep.workspace.isAnchor === false;
  const resume = prep.task?.status === "in_progress";
  const blocked = refusals.length > 0 || problem !== null;
  const command = commandLine(prep, taskId, defaults, edits);
  const model = effective(defaults, edits, "model");
  const review = reviewModelField(prep, defaults, edits);
  const reviewModel = review.value;
  const vendorDefault = review.vendorDefault;
  const maxTurns = effective(defaults, edits, "maxTurns");
  const tokenBudget = effective(defaults, edits, "tokenBudget");
  const permissionModes = [...new Set([defaults.permissionMode, ...PERMISSION_MODES])];

  return h(Fragment, null,
    h("div", { class: "prep-body" },
      h(Section, { title: "Where" },
        h("p", { class: "prep-where" },
          h("span", { class: "prep-where-key" }, prep.workspace.key ?? "anchor"),
          prep.workspace.branch ? h("span", { class: "prep-where-branch" }, ` on ${prep.workspace.branch}`) : null,
          h("span", { class: "prep-where-root" }, ` — ${prep.workspace.root}`),
        ),
        warnings.map((w) => h("p", { key: w, class: "prep-warning" }, w)),
      ),

      h(Section, { title: "Model" },
        h(ReadOnlyField, { id: "prep-vendor", label: "Vendor", source: prep.resolved.vendor.source },
          h("input", { id: "prep-vendor", type: "text", readOnly: true, value: prep.resolved.vendor.value })),
        h(Field, { label: "Model", ...field("model") },
          h("select", {
            id: "prep-model",
            value: model,
            onChange: (e: Event) => set("model", (e.target as HTMLSelectElement).value),
          }, modelChoices(prep, defaults.model, model).map((m) => h("option", { key: m, value: m }, m)))),
        h(Field, { label: "Provider", ...field("provider") },
          h("select", {
            id: "prep-provider",
            value: effective(defaults, edits, "provider"),
            onChange: (e: Event) => set("provider", (e.target as HTMLSelectElement).value),
          }, providerChoices(prep).map((p) => h("option", { key: p, value: p }, p)))),
      ),

      h(Section, { title: "Behaviour" },
        h(Field, {
          label: "Review", ...field("reviewMode"),
          note: pairSupported ? null : "Pair review is not available on this server",
        },
          // Self re-reads the work on the executor's vendor; Pair has the other
          // vendor review and the executor fix. Switchable both ways, so a review
          // the config or the task turns on can be turned off for one run.
          h("select", {
            id: "prep-reviewMode",
            value: reviewMode,
            onChange: (e: Event) => set("reviewMode", (e.target as HTMLSelectElement).value),
          },
            h("option", { value: "off" }, "Off"),
            h("option", { value: "self" }, "Self"),
            h("option", { value: "pair", disabled: !pairSupported }, "Pair"))),
        h(Field, {
          label: "Reviewer vendor", ...field("reviewVendor"),
          note: reviewMode === "pair" ? null : "Used by Pair review",
        },
          h("select", {
            id: "prep-reviewVendor",
            value: effective(defaults, edits, "reviewVendor"),
            disabled: reviewMode !== "pair",
            onChange: (e: Event) => set("reviewVendor", (e.target as HTMLSelectElement).value),
          },
            // No default when the executor has no CLI counterpart: the reader must pick.
            defaults.reviewVendor === "" ? h("option", { key: "unset", value: "" }, "Not set") : null,
            // The executor cannot review its own pair review.
            REVIEWER_VENDORS.map((v) => h("option", { key: v, value: v, disabled: v === executor }, v)))),
        h(Field, {
          label: "Review model", ...field("reviewModel"),
          note: reviewOn ? null : "Enabled when review is on",
        },
          h("select", {
            id: "prep-reviewModel",
            value: reviewModel,
            disabled: !reviewOn,
            onChange: (e: Event) => set("reviewModel", (e.target as HTMLSelectElement).value),
          },
            // Vendor default is the built-in reviewer sent explicitly, so it can
            // override a configured reviewer; the other models follow.
            vendorDefault ? h("option", { key: "vendor-default", value: vendorDefault }, `Vendor default (${vendorDefault})`) : null,
            // The reviewer's own models: a pair reviewer is another vendor.
            review.choices.filter((m) => m !== vendorDefault).map((m) => h("option", { key: m, value: m }, m)))),
        // On the api provider the step cannot run, so the field reads Off with the
        // reason, and names no source: nothing the task or the config says applies.
        h(Field, {
          label: "Quick review (experimental)", ...field("quickReview"),
          ...(quickReviewOk
            ? { note: "Reviewers read the diff, one session fixes it, one more checks the fix" }
            : {
                source: null, saved: false, fallback: null, changed: false,
                note: defaults.quickReview
                  ? "Needs the cli provider, so this run skips the setting that turns it on"
                  : "Needs the cli provider; this run uses api",
              }),
        },
          h("select", {
            id: "prep-quickReview",
            value: quickReviewOk && effective(defaults, edits, "quickReview") ? "on" : "off",
            disabled: !quickReviewOk,
            onChange: (e: Event) => set("quickReview", (e.target as HTMLSelectElement).value === "on"),
          }, h("option", { value: "off" }, "Off"), h("option", { value: "on" }, "On"))),
        h(Field, { label: "Permission mode", ...field("permissionMode") },
          h("select", {
            id: "prep-permissionMode",
            value: effective(defaults, edits, "permissionMode"),
            onChange: (e: Event) => set("permissionMode", (e.target as HTMLSelectElement).value),
          }, permissionModes.map((m) => h("option", { key: m, value: m }, m || "Not set")))),
        h(Field, {
          label: "Full test gate", ...field("skipTestGate"),
        },
          // `--no-skip-test-gate` puts the gate back for one run, so a gate the
          // config or the task skips is no longer a one-way door.
          h("select", {
            id: "prep-skipTestGate",
            value: effective(defaults, edits, "skipTestGate") ? "skip" : "run",
            onChange: (e: Event) => set("skipTestGate", (e.target as HTMLSelectElement).value === "skip"),
          }, h("option", { value: "run" }, "Run"), h("option", { value: "skip" }, "Skip"))),
        h(Field, { label: "Session", ...field("fresh") },
          h("select", {
            id: "prep-fresh",
            value: effective(defaults, edits, "fresh") ? "fresh" : "reuse",
            disabled: defaults.fresh,
            onChange: (e: Event) => set("fresh", (e.target as HTMLSelectElement).value === "fresh"),
          }, h("option", { value: "reuse" }, "Reuse"), h("option", { value: "fresh" }, "Fresh"))),
        h(Field, { label: "Max turns", ...field("maxTurns"), note: turnsApply ? null : "api provider only" },
          h("input", {
            id: "prep-maxTurns",
            type: "number",
            min: 1,
            max: 500,
            disabled: !turnsApply,
            value: Number.isNaN(maxTurns) ? "" : String(maxTurns),
            onInput: (e: Event) => set("maxTurns", numberOf((e.target as HTMLInputElement).value)),
          })),
        h(Field, { label: "Token budget", ...field("tokenBudget"), note: "0 means unlimited" },
          h("input", {
            id: "prep-tokenBudget",
            type: "number",
            min: 0,
            max: Number.MAX_SAFE_INTEGER,
            value: Number.isNaN(tokenBudget) ? "" : String(tokenBudget),
            onInput: (e: Event) => set("tokenBudget", numberOf((e.target as HTMLInputElement).value)),
          })),
        h(Field, { label: "Notes for the agent", ...field("contextNotes"), source: null },
          h("textarea", {
            id: "prep-contextNotes",
            rows: 3,
            value: effective(defaults, edits, "contextNotes"),
            onInput: (e: Event) => set("contextNotes", (e.target as HTMLTextAreaElement).value),
          })),
        h("details", { class: "prep-advanced" },
          h("summary", null, "Advanced"),
          h(Field, { label: "Allow dirty tree", ...field("allowDirty") },
            h("input", {
              id: "prep-allowDirty",
              type: "checkbox",
              checked: effective(defaults, edits, "allowDirty"),
              disabled: defaults.allowDirty,
              onChange: (e: Event) => set("allowDirty", (e.target as HTMLInputElement).checked),
            })),
        ),
      ),

      // Recommendation slot: `prep.recommendation` is null until per-task model
      // advice lands (a later phase), and a null renders nothing here.

      h(Section, { title: "Preflight" },
        h("ul", { class: "prep-preflight" },
          refusals.map((r) => h("li", { key: `${r.code}:${r.message}`, class: "prep-refusal" },
            h("span", { class: "prep-preflight-text" }, r.message),
            r.hint ? h("span", { class: "prep-hint" }, ` ${r.hint}`) : null,
            r.code === "tree-not-conformant" && r.migratable
              ? h("button", { type: "button", class: "prep-btn", onClick: props.onMigrate, disabled: busy }, "Migrate the PRD tree")
              : null,
          )),
          problem ? h("li", { class: "prep-refusal" }, problem.error) : null,
          warnings.map((w) => h("li", { key: w, class: "prep-warn" }, w)),
          admission ? h("li", { class: admission.queues ? "prep-warn" : "prep-ok" }, admission.text) : null,
          !blocked && warnings.length === 0 && !admission?.queues
            ? h("li", { class: "prep-ok" }, "Nothing stops this run")
            : null,
        ),
      ),

      h(Section, { title: "Command" },
        h("div", { class: "prep-command" },
          h("code", { class: "prep-command-line" }, command),
          h(CopyTextButton, { text: command, class: "prep-btn" }),
        ),
      ),

      execError ? h("p", { class: "prep-error", role: "alert" }, execError) : null,
      props.configChanged
        ? h(ConfigChangedAccept, { paths: props.configChanged, request: props.request, onAccepted: props.onConfigAccepted })
        : null,
      props.sandboxGate
        ? h(SandboxGateOffer, { gate: props.sandboxGate, request: props.request, onTurnedOff: props.onSandboxOff })
        : null,
      canMigrate
        ? h("button", { type: "button", class: "prep-btn", onClick: props.onMigrate, disabled: busy }, "Migrate the PRD tree")
        : null,
      notice ? h("p", { class: "prep-notice", role: "status" }, notice) : null,
      saveError ? h("p", { class: "prep-error", role: "alert" }, saveError) : null,
      conflict
        ? h("div", { class: "prep-conflict", role: "alert" },
          h("p", { class: "prep-conflict-text" },
            "These settings were saved elsewhere since you opened this."),
          h("div", { class: "prep-conflict-actions" },
            h("button", {
              type: "button", class: "prep-btn", onClick: props.onReloadConflict, disabled: busy,
            }, "Reload"),
            h("button", {
              type: "button", class: "prep-btn", onClick: props.onOverwriteConflict, disabled: busy,
            }, "Overwrite"),
          ),
        )
        : null,
      queued
        ? h(QueuedNotice, {
          reply: queued, taskId, onOpenLive: props.onOpenLive, liveHref: props.liveHref, onDropped: props.onQueueDropped,
        })
        : null,
    ),

    h("footer", { class: "prep-footer" },
      h("span", { class: "prep-change-count", role: "status" },
        // Two different facts: what this run does differently, and what the
        // task carries for every run including a terminal one.
        [
          `${changes} ${changes === 1 ? "change applies" : "changes apply"} to this run only`,
          ...(alreadySaved > 0
            ? [`${alreadySaved} saved, applies from the terminal too`]
            : []),
        ].join(" · "),
      ),
      offAnchor
        ? h("span", { class: "prep-off-anchor" },
          `Saved on branch ${prep.workspace.branch ?? "this worktree"}; lands when the branch merges`)
        : null,
      h("button", { type: "button", class: "prep-btn prep-preview-btn", onClick: props.onPreview }, "Preview brief"),
      confirmClear
        ? h(Fragment, null,
          h("span", { class: "prep-confirm-text", role: "status" },
            `Clear ${alreadySaved} saved ${alreadySaved === 1 ? "setting" : "settings"} for this task?`),
          h("button", {
            type: "button", class: "prep-btn", onClick: props.onClearSaved, disabled: busy,
          }, "Clear"),
          h("button", {
            type: "button", class: "prep-btn", onClick: () => setConfirmClear(false),
          }, "Keep"),
        )
        : h("button", {
          type: "button",
          class: "prep-btn",
          // With edits it clears them; with nothing but saved settings it asks
          // before touching what another session may rely on.
          onClick: () => (hasEdits ? setEdits({}) : setConfirmClear(true)),
          disabled: !hasEdits && alreadySaved === 0,
        }, "Reset to defaults"),
      h("button", {
        type: "button",
        class: "prep-btn",
        onClick: props.onSave,
        // Nothing to write when the block would come out identical to what is
        // stored: no edits, and nothing saved to clear.
        disabled: busy || (!hasEdits && alreadySaved === 0),
      }, busy ? "Saving…" : "Save"),
      h("button", {
        type: "button",
        class: "prep-btn prep-btn-primary",
        onClick: props.onExecute,
        disabled: blocked || busy || (queued !== null && !props.queueDropped),
      }, busy ? "Starting…" : resume ? "Resume" : "Execute"),
    ),
  );
}

function numberOf(raw: string): number {
  return raw.trim() === "" ? Number.NaN : Number(raw);
}

function Section({ title, children }: { title: string; children?: ComponentChildren }) {
  return h("section", { class: "prep-section" },
    h("h3", { class: "prep-section-title" }, title),
    children,
  );
}

interface FieldProps {
  id: string;
  label: string;
  /** The resolve JSON's source for the default; null for a field with no default. */
  source: string | null;
  /** The value came from the task's own saved block, not the project's config. */
  saved?: boolean;
  /** What the project would have used instead; shown beside a saved value. */
  fallback?: { value: unknown; source: string } | null;
  changed: boolean;
  onReset: () => void;
  note?: string | null;
  children?: ComponentChildren;
}

/** A fallback value as the meta row prints it; `""` stands for "not set". */
function fallbackText(fallback: { value: unknown; source: string }): string {
  const shown = fallback.value === "" || fallback.value === null ? "not set" : String(fallback.value);
  return `project default: ${shown} from ${fallback.source}`;
}

/** A setting shown with its source but not editable per run (the vendor). */
function ReadOnlyField({ id, label, source, children }: { id: string; label: string; source: string; children?: ComponentChildren }) {
  return h("div", { class: "prep-field" },
    h("label", { for: id, class: "prep-label" }, label),
    h("div", { class: "prep-control" }, children),
    h("div", { class: "prep-field-meta" }, h("span", { class: "prep-source" }, `from ${source}`)),
  );
}

function Field({ id, label, source, saved, fallback, changed, onReset, note, children }: FieldProps) {
  // A saved field names the task rather than a config key: "from task.run.models"
  // would be true but says nothing a reader can act on, where "saved on task"
  // plus the project default it displaced is the whole decision. Notes have no
  // config source at all, and still say so when the task carries them.
  const sourceText = saved ? "saved on task" : source === null ? null : `from ${source}`;
  return h("div", { class: `prep-field${changed ? " prep-field--changed" : ""}${saved ? " prep-field--saved" : ""}` },
    h("label", { for: id, class: "prep-label" },
      changed ? h("span", { class: "prep-dot", "aria-hidden": "true" }, "●") : null,
      label,
    ),
    h("div", { class: "prep-control" }, children),
    h("div", { class: "prep-field-meta" },
      sourceText
        ? h("span", { class: `prep-source${saved ? " prep-source--saved" : ""}` }, sourceText)
        : null,
      saved && fallback ? h("span", { class: "prep-fallback" }, fallbackText(fallback)) : null,
      changed ? h("span", { class: "prep-changed" }, "changed for this run") : null,
      changed
        ? h("button", { type: "button", class: "prep-reset", onClick: onReset, "aria-label": `Reset ${label}` }, "Reset")
        : null,
      note ? h("span", { class: "prep-note" }, note) : null,
    ),
  );
}

function PreviewPanel({ preview, onBack }: {
  preview: { brief: string | null; error: string | null; loading: boolean };
  onBack: () => void;
}) {
  return h(Fragment, null,
    h("div", { class: "prep-body" },
      h("h3", { class: "prep-section-title prep-preview-title", tabIndex: -1 }, "Brief preview"),
      preview.loading ? h("p", { class: "prep-loading", role: "status" }, "Building the brief…") : null,
      preview.error ? h("p", { class: "prep-error", role: "alert" }, preview.error) : null,
      preview.brief !== null
        ? h("pre", { class: "prep-brief", tabIndex: 0, "aria-label": "Brief preview" }, preview.brief)
        : null,
    ),
    h("footer", { class: "prep-footer" },
      h("button", { type: "button", class: "prep-btn", onClick: onBack }, "Back"),
    ),
  );
}
