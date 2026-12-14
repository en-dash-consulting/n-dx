/**
 * The sandbox gate, where a dashboard start reports it.
 *
 * Every run the dashboard starts is unattended, and an unattended run does
 * not start where no OS sandbox is usable — on Windows, ever — until the user
 * turns the sandbox off for this machine. A start the server refuses for that
 * (409 with `sandboxGate`), and a run hench stopped for it after it started,
 * carry where the switch is: the file, whether it exists, the terminal
 * command. This sits next to the refusal and offers the change itself.
 *
 * The button opens a dialog that says which file is written (and that it is
 * created when missing), what the setting is and what it means; only its
 * confirm button posts `POST /api/hench/sandbox/off`. The run is not started
 * for the user: once the file is written they press Start again. When git
 * tracks the local file the server cannot make the change, so no button is
 * shown and the text says why.
 *
 * @see packages/web/src/server/sandbox-gate.ts
 */

import { h } from "preact";
import { useCallback, useState } from "preact/hooks";
import type { AcceptReply } from "./config-changed-accept.js";

/** Where the sandbox switch lives, as the server reports it. */
export interface SandboxGate {
  reason: string;
  localFile: string;
  fileExists: boolean;
  tracked: boolean;
  snippet: string;
  command: string;
  env: string;
}

/** The gate a refusal or a failed run carries, or null when it is something else. */
export function sandboxGateOf(data: Record<string, unknown>): SandboxGate | null {
  const gate = data.sandboxGate;
  if (!gate || typeof gate !== "object") return null;
  const g = gate as Record<string, unknown>;
  if (typeof g.localFile !== "string" || typeof g.command !== "string") return null;
  return {
    reason: typeof g.reason === "string" ? g.reason : "no backend",
    localFile: g.localFile,
    fileExists: g.fileExists === true,
    tracked: g.tracked === true,
    snippet: typeof g.snippet === "string" ? g.snippet : '"sandbox": { "mode": "off" }',
    command: g.command,
    env: typeof g.env === "string" ? g.env : "NDX_SANDBOX=off",
  };
}

export interface SandboxGateOfferProps {
  gate: SandboxGate;
  /** Sends the change (workspace-aware where the caller is). Defaults to a plain POST. */
  request?: (path: string, body?: unknown) => Promise<AcceptReply>;
  /** Called with the file written once the sandbox is off. */
  onTurnedOff: (written: { localFile: string; created: boolean }) => void;
}

async function postInOwnWorkspace(path: string, body?: unknown): Promise<AcceptReply> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  return { ok: res.ok, status: res.status, data: data as Record<string, unknown> };
}

export function SandboxGateOffer({ gate, request = postInOwnWorkspace, onTurnedOff }: SandboxGateOfferProps) {
  const [asking, setAsking] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = (e: Event) => e.stopPropagation();

  const confirm = useCallback(async (e: Event) => {
    e.stopPropagation();
    setWriting(true);
    setError(null);
    try {
      const reply = await request("/api/hench/sandbox/off", { confirm: true });
      if (!reply.ok) {
        setError((reply.data.error as string) || `Could not turn the sandbox off (HTTP ${reply.status})`);
        return;
      }
      setAsking(false);
      onTurnedOff({
        localFile: typeof reply.data.localFile === "string" ? reply.data.localFile : gate.localFile,
        created: reply.data.created === true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not turn the sandbox off");
    } finally {
      setWriting(false);
    }
  }, [request, onTurnedOff, gate.localFile]);

  return h("div", { class: "sandbox-gate-offer", onClick: stop },
    h("ul", { class: "sandbox-gate-ways" },
      gate.tracked
        ? h("li", null,
            h("code", null, gate.localFile), " is tracked by git, so a sandbox setting there is ignored and the dashboard cannot make the change. ",
            "Untrack the file, or start the run from a terminal with ", h("code", null, gate.env), " set.")
        : h("li", null,
            "Turn the sandbox off on this machine: the button below, or ", h("code", null, gate.command), " in a terminal."),
      h("li", null, "Or run the task attended from a terminal, without ", h("code", null, "--auto"), " or ", h("code", null, "--loop"), "."),
    ),
    gate.tracked
      ? null
      : h("button", {
          type: "button",
          class: "start-task-btn sandbox-gate-btn",
          onClick: (e: Event) => { e.stopPropagation(); setError(null); setAsking(true); },
          "aria-haspopup": "dialog",
        }, "Turn the sandbox off…"),
    asking
      ? h("div", { class: "sandbox-gate-backdrop", onClick: (e: Event) => { e.stopPropagation(); if (!writing) setAsking(false); } },
          h("div", {
            class: "sandbox-gate-dialog",
            role: "dialog",
            "aria-modal": "true",
            "aria-labelledby": "sandbox-gate-title",
            onClick: stop,
          },
            h("h3", { id: "sandbox-gate-title" }, "Turn the sandbox off on this machine?"),
            h("p", null, "No OS sandbox is usable here (", gate.reason, "), and an unattended run does not start without one."),
            h("p", null,
              gate.fileExists ? "This adds " : "This creates ",
              h("code", null, gate.localFile),
              gate.fileExists ? " the setting " : " with the setting ",
              h("code", null, gate.snippet), ". Git does not track that file, so the change stays on this machine."),
            h("p", { class: "sandbox-gate-warning" },
              "Agent commands then run with your full user permissions, in every unattended run of this project on this machine."),
            h("p", null, "Turn it back on with ", h("code", null, gate.command.replace("sandbox.mode off", "sandbox.mode on")), "."),
            error ? h("div", { class: "start-task-error", role: "alert" }, error) : null,
            h("div", { class: "sandbox-gate-actions" },
              h("button", { type: "button", class: "start-task-btn", onClick: (e: Event) => { e.stopPropagation(); setAsking(false); }, disabled: writing }, "Cancel"),
              h("button", { type: "button", class: "start-task-btn sandbox-gate-confirm", onClick: confirm, disabled: writing },
                writing ? "Writing…" : gate.fileExists ? "Turn off and update the file" : "Turn off and create the file"),
            ),
          ),
        )
      : null,
  );
}

/** What the start surfaces say once the sandbox is off. */
export function sandboxOffNotice(written: { localFile: string; created: boolean }): string {
  return `${written.created ? "Created" : "Updated"} ${written.localFile} with the sandbox off. Start again to run.`;
}
