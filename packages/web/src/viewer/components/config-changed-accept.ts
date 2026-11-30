/**
 * Accept changes — the dashboard's way past `ndx work`'s config refusal.
 *
 * A run start is refused (409 `configChanged: true`, with `paths`) while
 * n-dx's own config changed after the last run ended and no n-dx command wrote
 * it. In a terminal the way past is `ndx work --accept-config-changes` or
 * `ndx config accept`; no dashboard start passes either, so this sits next to
 * the refusal: it lists the changed files and offers one button that posts
 * `POST /api/hench/config/accept` (the same accept, without a run) with the
 * files it lists. Only those are accepted: when the files changed now are not
 * the ones listed (a process that outlived the run wrote another, or wrote a
 * listed one again), nothing is accepted and the list is replaced with the
 * current one to review. The run is not started for the user: once the change
 * is accepted they press Start again, having read what they accepted.
 *
 * Mounted by StartTaskButton, the Prepare task modal and Ready to run, where a
 * dashboard start reports its refusal, and by the job tray and the Runs empty
 * state, where a run that hench stopped for the same reason after it started
 * (a later task of a loop) reports its failure.
 *
 * @see packages/web/src/server/routes-hench.ts — handleConfigAccept
 */

import { h } from "preact";
import { useState, useCallback, useEffect } from "preact/hooks";

/** A reply as the start surfaces' request helpers return it. */
export interface AcceptReply {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
}

/** The changed paths a run-start refusal carries, or null when it is another refusal. */
export function configChangedPaths(data: Record<string, unknown>): string[] | null {
  if (data.configChanged !== true) return null;
  return Array.isArray(data.paths) ? data.paths.filter((p): p is string => typeof p === "string") : [];
}

export interface ConfigChangedAcceptProps {
  /** The changed files, as the refusal named them. */
  paths: readonly string[];
  /**
   * Sends the accept (workspace-aware where the caller is). Defaults to a
   * plain POST in the viewer's own workspace.
   */
  request?: (path: string, body?: unknown) => Promise<AcceptReply>;
  /** Called with the accepted paths once the accept succeeded. */
  onAccepted: (accepted: string[]) => void;
}

/** A JSON POST in the viewer's own workspace, read as an {@link AcceptReply}. */
async function postInOwnWorkspace(path: string, body?: unknown): Promise<AcceptReply> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  return { ok: res.ok, status: res.status, data: data as Record<string, unknown> };
}

export function ConfigChangedAccept({ paths, request = postInOwnWorkspace, onAccepted }: ConfigChangedAcceptProps) {
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The files on screen, which the accept names. Replaced by the server's
  // list when the files changed now are not these.
  const [shown, setShown] = useState<string[]>(() => [...paths]);
  const pathsKey = JSON.stringify(paths);
  useEffect(() => setShown([...paths]), [pathsKey]);

  const accept = useCallback(async (e: Event) => {
    e.stopPropagation();
    setAccepting(true);
    setError(null);
    try {
      const reply = await request("/api/hench/config/accept", { paths: shown });
      if (!reply.ok) {
        const now = configChangedPaths(reply.data);
        if (now) setShown(now);
        setError((reply.data.error as string) || `Could not accept the changes (HTTP ${reply.status})`);
        return;
      }
      const accepted = Array.isArray(reply.data.accepted)
        ? reply.data.accepted.filter((p): p is string => typeof p === "string")
        : [...shown];
      onAccepted(accepted);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not accept the changes");
    } finally {
      setAccepting(false);
    }
  }, [request, shown, onAccepted]);

  return h("div", { class: "config-changed-accept" },
    shown.length > 0
      ? h("div", { class: "config-changed-files" },
          h("span", null, "Changed since the last run: "),
          h("ul", { class: "config-changed-list" }, shown.map((p) => h("li", { key: p }, h("code", null, p)))),
        )
      : null,
    h("button", {
      type: "button",
      class: "start-task-btn config-changed-accept-btn",
      onClick: accept,
      disabled: accepting,
      "aria-label": "Accept the changed config files as reviewed, without starting a run",
    }, accepting ? "Accepting…" : "Accept changes"),
    error ? h("div", { class: "start-task-error", role: "alert" }, error) : null,
  );
}

/** What the start surfaces say once the change is accepted. */
export function acceptedNotice(accepted: readonly string[]): string {
  return accepted.length > 0
    ? `Accepted ${accepted.join(", ")} as reviewed. Start again to run.`
    : "Nothing was left to accept. Start again to run.";
}
