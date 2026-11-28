/**
 * Accept changes — the dashboard's way past `ndx work`'s config refusal.
 *
 * A run start is refused (409 `configChanged: true`, with `paths`) while
 * n-dx's own config changed after the last run ended and no n-dx command wrote
 * it. In a terminal the way past is `ndx work --accept-config-changes` or
 * `ndx config accept`; no dashboard start passes either, so this sits next to
 * the refusal: it lists the changed files and offers one button that posts
 * `POST /api/hench/config/accept` (the same accept, without a run). The run is
 * not started for the user: once the change is accepted they press Start
 * again, having read what they accepted.
 *
 * Mounted by StartTaskButton and the Prepare task modal, the two places a
 * dashboard start reports its refusal.
 *
 * @see packages/web/src/server/routes-hench.ts — handleConfigAccept
 */

import { h } from "preact";
import { useState, useCallback } from "preact/hooks";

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
  /** Sends the accept (workspace-aware where the caller is). */
  request: (path: string, body?: unknown) => Promise<AcceptReply>;
  /** Called with the accepted paths once the accept succeeded. */
  onAccepted: (accepted: string[]) => void;
}

export function ConfigChangedAccept({ paths, request, onAccepted }: ConfigChangedAcceptProps) {
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = useCallback(async (e: Event) => {
    e.stopPropagation();
    setAccepting(true);
    setError(null);
    try {
      const reply = await request("/api/hench/config/accept", {});
      if (!reply.ok) {
        setError((reply.data.error as string) || `Could not accept the changes (HTTP ${reply.status})`);
        return;
      }
      const accepted = Array.isArray(reply.data.accepted)
        ? reply.data.accepted.filter((p): p is string => typeof p === "string")
        : [...paths];
      onAccepted(accepted);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not accept the changes");
    } finally {
      setAccepting(false);
    }
  }, [request, paths, onAccepted]);

  return h("div", { class: "config-changed-accept" },
    paths.length > 0
      ? h("div", { class: "config-changed-files" },
          h("span", null, "Changed since the last run: "),
          h("ul", { class: "config-changed-list" }, paths.map((p) => h("li", { key: p }, h("code", null, p)))),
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
