// @vitest-environment jsdom
/**
 * The Prepare task modal: every field with its value and source, changed
 * fields marked with a reset, the preflight list gating Execute, the command
 * line, the brief preview, every Execute outcome, and dialog semantics.
 *
 * @see src/viewer/components/prepare-task-modal.ts
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import { h } from "preact";
import { act } from "preact/test-utils";
import { DetailPanel } from "../../../src/viewer/components/detail-panel.js";
import { PrepareTaskModal } from "../../../src/viewer/components/prepare-task-modal.js";
import type { PrepResponse } from "../../../src/viewer/components/prepare-task-model.js";
import { renderToDiv, cleanupRenderedDiv } from "../../helpers/preact-test-support.js";
import { prepFixture } from "../../helpers/prep-fixture.js";

interface Call { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null }

type Answer = { status: number; body: unknown };
type Route = (call: Call) => Answer | undefined | Promise<Answer | undefined>;

let root: HTMLDivElement | undefined;
let calls: Call[];

afterEach(() => {
  if (root) cleanupRenderedDiv(root);
  root = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Answer the prep GET with `prep`; every other request goes to `route`. */
function stubFetch(prep: PrepResponse, route: Route = () => undefined): void {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = {
      url,
      method: init.method ?? "GET",
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    const answer = (await route(call))
      ?? (url.startsWith("/api/hench/prep/") && call.method === "GET" ? { status: 200, body: prep } : { status: 404, body: {} });
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body };
  }));
}

async function flush(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}

async function open(
  prep: PrepResponse = prepFixture(),
  route?: Route,
  props: Partial<Parameters<typeof PrepareTaskModal>[0]> = {},
) {
  stubFetch(prep, route);
  const onClose = vi.fn();
  const onOpenLive = vi.fn();
  root = renderToDiv(h(PrepareTaskModal, { taskId: "task-1", onClose, onOpenLive, ...props }));
  await flush();
  return { onClose, onOpenLive };
}

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const fieldOf = (id: string) => $(`#${id}`).closest(".prep-field") as HTMLElement;
const button = (text: string) =>
  Array.from(document.querySelectorAll("button")).find((b) => b.textContent === text) as HTMLButtonElement;

async function change(id: string, value: string | boolean): Promise<void> {
  await act(async () => {
    const el = $<HTMLInputElement>(`#${id}`);
    if (typeof value === "boolean") {
      el.checked = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el.value = value;
      el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    }
  });
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => { el.click(); });
  await flush();
}

describe("PrepareTaskModal", () => {
  it("is a labelled modal dialog that takes focus, with a label for every control", async () => {
    await open();
    const dialog = $("[role=dialog]");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)!.textContent).toBe("Prepare task");
    expect(dialog.contains(document.activeElement)).toBe(true);

    const controls = dialog.querySelectorAll("input, select, textarea");
    expect(controls.length).toBeGreaterThanOrEqual(12);
    for (const control of controls) {
      expect(dialog.querySelector(`label[for="${control.id}"]`), control.id).not.toBeNull();
    }
  });

  // The Work page opens it from the "Up next" card, a z-index: 1 stacking
  // context: rendered there, the panels beside the card painted over it.
  it("renders under <body>, outside the page content that opened it", async () => {
    await open();
    expect(root!.querySelector(".prep-backdrop")).toBeNull();
    expect($(".prep-backdrop").parentElement!.parentElement).toBe(document.body);
  });

  it("states the task in the header", async () => {
    await open();
    const header = $(".prep-header").textContent!;
    expect(header).toContain("Prep me");
    expect(header).toContain("Epic › Feature");
    expect(header).toContain("pending");
    expect(header).toContain("high");
    expect(header).toContain("3 criteria");
    expect(header).toContain("task-1".slice(0, 8));
  });

  it("shows every field's value and the source it came from", async () => {
    await open();
    expect($<HTMLInputElement>("#prep-vendor").value).toBe("claude");
    expect(fieldOf("prep-vendor").textContent).toContain("from llm.vendor");
    expect($<HTMLSelectElement>("#prep-model").value).toBe("claude-sonnet");
    expect(fieldOf("prep-model").textContent).toContain("from llm.claude.model");
    expect($<HTMLSelectElement>("#prep-provider").value).toBe("api");
    expect($<HTMLSelectElement>("#prep-permissionMode").value).toBe("acceptEdits");
    expect(fieldOf("prep-permissionMode").textContent).toContain("from autonomous-default");
    expect($<HTMLInputElement>("#prep-maxTurns").value).toBe("50");
    expect(fieldOf("prep-maxTurns").textContent).toContain("from hench.maxTurns");
    expect($<HTMLSelectElement>("#prep-reviewMode").value).toBe("off");
    expect(fieldOf("prep-reviewMode").textContent).toContain("from built-in");
    expect($<HTMLSelectElement>("#prep-reviewVendor").value).toBe("codex");
    expect(fieldOf("prep-reviewVendor").textContent).toContain("from built-in");
    expect($<HTMLSelectElement>("#prep-reviewModel").disabled).toBe(true);
    expect($<HTMLSelectElement>("#prep-skipTestGate").value).toBe("run");
    expect($<HTMLSelectElement>("#prep-fresh").value).toBe("reuse");
    expect($<HTMLInputElement>("#prep-allowDirty").checked).toBe(false);
    expect(document.querySelector(".prep-changed")).toBeNull();
  });

  it("offers quick review on the cli provider, and disables it with the reason on api", async () => {
    await open();
    const select = () => $<HTMLSelectElement>("#prep-quickReview");
    // The fixture runs on api.
    expect(select().disabled).toBe(true);
    expect(select().value).toBe("off");
    expect(fieldOf("prep-quickReview").textContent).toContain("Needs the cli provider; this run uses api");
    expect(fieldOf("prep-quickReview").textContent).not.toContain("from ");

    await change("prep-provider", "cli");
    expect(select().disabled).toBe(false);
    expect(fieldOf("prep-quickReview").textContent).toContain("from built-in");
    await change("prep-quickReview", "on");
    expect($(".prep-command-line").textContent).toBe("ndx work --task=task-1 --auto --provider=cli --quick-review /repo");
    expect(fieldOf("prep-quickReview").textContent).toContain("changed for this run");

    await change("prep-provider", "api");
    expect(select().value).toBe("off");
    expect($(".prep-command-line").textContent).toBe("ndx work --task=task-1 --auto /repo");
  });

  it("marks a changed field, counts it, puts it in the command, and resets it", async () => {
    await open();
    expect($(".prep-command-line").textContent).toBe("ndx work --task=task-1 --auto /repo");

    await change("prep-model", "claude-opus");
    const field = fieldOf("prep-model");
    expect(field.querySelector(".prep-dot")).not.toBeNull();
    expect(field.textContent).toContain("changed for this run");
    expect($(".prep-command-line").textContent).toBe("ndx work --task=task-1 --auto --model=claude-opus /repo");
    expect($(".prep-change-count").textContent).toBe("1 change applies to this run only");

    await click(field.querySelector<HTMLButtonElement>(".prep-reset")!);
    expect($<HTMLSelectElement>("#prep-model").value).toBe("claude-sonnet");
    expect(fieldOf("prep-model").querySelector(".prep-dot")).toBeNull();
    expect($(".prep-change-count").textContent).toBe("0 changes apply to this run only");
  });

  it("shows the reviewer when review goes on, and sends vendor default explicitly over a configured reviewer", async () => {
    await open();
    expect($<HTMLSelectElement>("#prep-reviewModel").value).toBe("claude-sonnet");
    expect(fieldOf("prep-reviewModel").textContent).toContain("from llm.claude.reviewModel");
    await change("prep-reviewMode", "self");
    await change("prep-reviewModel", "claude-opus");
    expect($<HTMLSelectElement>("#prep-reviewModel").selectedOptions[0].textContent).toBe("Vendor default (claude-opus)");
    expect($(".prep-command-line").textContent).toBe(
      "ndx work --task=task-1 --auto --review-mode=self --review-model=claude-opus /repo",
    );
    // Back to the configured reviewer clears the edit.
    await change("prep-reviewModel", "claude-sonnet");
    expect($(".prep-command-line").textContent).toBe("ndx work --task=task-1 --auto --review-mode=self /repo");
  });

  it("enables the review model only with review on, and max turns only on the api provider", async () => {
    await open();
    await change("prep-reviewMode", "self");
    expect($<HTMLSelectElement>("#prep-reviewModel").disabled).toBe(false);
    await change("prep-provider", "cli");
    expect($<HTMLInputElement>("#prep-maxTurns").disabled).toBe(true);
    expect(fieldOf("prep-maxTurns").textContent).toContain("api provider only");
  });

  describe("review mode and reviewer vendor", () => {
    it("disables Pair while the server does not report pairSupported", async () => {
      await open(prepFixture({ pairSupported: false }));
      const pair = $<HTMLSelectElement>("#prep-reviewMode").querySelector<HTMLOptionElement>('option[value="pair"]')!;
      expect(pair.disabled).toBe(true);
      expect(fieldOf("prep-reviewMode").textContent).toContain("Pair review is not available");
    });

    it("offers Pair when pairSupported, and puts the mode and reviewer in the command", async () => {
      await open();
      const vendor = () => $<HTMLSelectElement>("#prep-reviewVendor");
      expect(vendor().disabled).toBe(true);
      await change("prep-reviewMode", "pair");
      expect(vendor().disabled).toBe(false);
      expect($(".prep-command-line").textContent).toBe("ndx work --task=task-1 --auto --review-mode=pair /repo");
      // The default reviewer is codex; choosing claude is a change, and the
      // executor's own vendor is not offered as its reviewer.
      expect(vendor().querySelector<HTMLOptionElement>('option[value="claude"]')!.disabled).toBe(true);
      expect(vendor().querySelector<HTMLOptionElement>('option[value="codex"]')!.disabled).toBe(false);
    });

    it("lists the pair reviewer's models, and resets a chosen model when the reviewer changes", async () => {
      const reviewers = {
        claude: { models: ["claude-sonnet", "claude-opus"], vendorDefault: "claude-opus", projectDefault: "claude-sonnet" },
        codex: { models: ["gpt-a", "gpt-b"], vendorDefault: "gpt-b", projectDefault: "gpt-a" },
      };
      const google = { ...prepFixture().resolved, vendor: { value: "google", source: "llm.vendor" } };
      await open(prepFixture({ reviewers, resolved: google }));
      const model = () => $<HTMLSelectElement>("#prep-reviewModel");
      const offered = () => Array.from(model().options).map((o) => o.value);

      await change("prep-reviewMode", "pair");
      expect(model().value).toBe("gpt-a");
      expect(offered()).toEqual(["gpt-b", "gpt-a"]);
      expect(model().options[0].textContent).toBe("Vendor default (gpt-b)");

      await change("prep-reviewModel", "gpt-b");
      expect($(".prep-command-line").textContent).toBe(
        "ndx work --task=task-1 --auto --review-mode=pair --reviewer=codex --review-model=gpt-b /repo",
      );

      // Another reviewer: its own list and default, and the codex model is gone.
      await change("prep-reviewVendor", "claude");
      expect(model().value).toBe("claude-sonnet");
      expect(offered()).toEqual(["claude-opus", "claude-sonnet"]);
      expect($(".prep-command-line").textContent).toBe(
        "ndx work --task=task-1 --auto --review-mode=pair --reviewer=claude /repo",
      );
    });

    it("drops the reviewer when the mode leaves pair", async () => {
      await open(prepFixture({ resolved: { ...prepFixture().resolved, vendor: { value: "google", source: "llm.vendor" } } }));
      await change("prep-reviewMode", "pair");
      await change("prep-reviewVendor", "claude");
      expect($(".prep-command-line").textContent).toBe(
        "ndx work --task=task-1 --auto --review-mode=pair --reviewer=claude /repo",
      );
      await change("prep-reviewMode", "self");
      expect($(".prep-command-line").textContent).toBe("ndx work --task=task-1 --auto --review-mode=self /repo");
    });

    it("saves reviewMode and reviewVendor into the run block", async () => {
      await open(prepFixture({ resolved: { ...prepFixture().resolved, vendor: { value: "google", source: "llm.vendor" } } }), (call) =>
        call.method === "PUT" ? { status: 200, body: { saved: call.body!.run, version: "v2", workspace: { isAnchor: true } } } : undefined);
      await change("prep-reviewMode", "pair");
      await change("prep-reviewVendor", "claude");
      await click(button("Save"));
      expect(puts()[0]!.body!.run).toEqual({ reviewMode: "pair", reviewVendor: "claude" });
    });
  });

  it("lists refusals and warnings, and keeps Execute off until allow dirty tree answers the dirty-tree refusal", async () => {
    await open(prepFixture({
      refusals: [{ code: "dirty-tree", message: "Refusing to start with uncommitted changes.", hint: "Commit or stash them." }],
      workspace: { key: null, root: "/repo", branch: "main", isAnchor: true, dirty: true, liveRun: true },
      admission: { running: 2, max: 2, queued: 1, availableBytes: null, pressure: "unknown", memoryPaused: false },
    }));
    const preflight = $(".prep-preflight").textContent!;
    expect(preflight).toContain("Refusing to start with uncommitted changes.");
    expect(preflight).toContain("Commit or stash them.");
    expect(preflight).toContain("Commits land on main");
    expect(preflight).toContain("two runs would share one working tree");
    expect(preflight).toContain("Execute will queue");
    expect(button("Execute").disabled).toBe(true);

    await change("prep-allowDirty", true);
    expect($(".prep-preflight").textContent).not.toContain("uncommitted changes");
    expect(button("Execute").disabled).toBe(false);
  });

  it("executes with only the changed options and hands a started run to Live", async () => {
    const { onOpenLive } = await open(prepFixture(), (c) =>
      c.url === "/api/hench/execute" ? { status: 202, body: { status: "started", taskId: "task-1" } } : undefined);
    await change("prep-fresh", "fresh");
    await click(button("Execute"));
    const exec = calls.find((c) => c.url === "/api/hench/execute")!;
    expect(exec.method).toBe("POST");
    expect(exec.body).toEqual({ taskId: "task-1", options: { fresh: true } });
    expect(onOpenLive).toHaveBeenCalledWith("task-1");
  });

  it("shows a queued run's position, kept current from the hub queue, with a link to Live", async () => {
    let hubEntries: Array<Record<string, unknown>> = [];
    const { onOpenLive } = await open(prepFixture(), (c) => {
      if (c.url === "/api/hench/execute") return { status: 202, body: { queued: true, position: 3, reason: "at-capacity", taskId: "task-1" } };
      if (c.url === "/api/hub/queue") {
        return { status: 200, body: { entries: hubEntries, running: 2, limits: { maxSessions: 2, memoryFloorBytes: 0 }, memoryPaused: false, freeMemoryBytes: null } };
      }
      return undefined;
    });
    hubEntries = [
      { projectId: "p", workspace: null, taskId: "other", enqueuedAt: "" },
      { projectId: "p", workspace: null, taskId: "task-1", enqueuedAt: "" },
    ];
    await click(button("Execute"));
    const notice = $(".prep-queued");
    expect(notice.textContent).toContain("Queued — position 2");
    expect(notice.textContent).toContain("every run slot on this machine is busy");
    const link = notice.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("/live/task/task-1");
    await click(link);
    expect(onOpenLive).toHaveBeenCalledWith("task-1");
    expect(button("Execute").disabled).toBe(true);
  });

  it("says a queued run could not start, in its server's words, and offers Execute again", async () => {
    let hubBody: Record<string, unknown> = { entries: [] };
    await open(prepFixture(), (c) => {
      if (c.url === "/api/hench/execute") {
        return { status: 202, body: { queued: true, position: 1, reason: "at-capacity", taskId: "task-1", workspace: null } };
      }
      if (c.url === "/api/hub/queue") {
        return { status: 200, body: { running: 2, limits: { maxSessions: 2, memoryFloorBytes: 0 }, memoryPaused: false, freeMemoryBytes: null, ...hubBody } };
      }
      return undefined;
    });
    // Its turn came; the server refused it, and the hub kept why.
    hubBody = {
      entries: [],
      dropped: [
        { projectId: "p", workspace: "other-tree", taskId: "task-1", enqueuedAt: "", droppedAt: "", status: 404, error: "Not this one." },
        { projectId: "p", workspace: null, taskId: "task-1", enqueuedAt: "", droppedAt: "", status: 409, error: "Task is blocked by X." },
      ],
    };
    await click(button("Execute"));
    const notice = $(".prep-queued");
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toBe("Could not start: Task is blocked by X. (HTTP 409)");
    expect(button("Execute").disabled).toBe(false);
  });

  it("shows the server's message when the start is refused", async () => {
    await open(prepFixture(), (c) =>
      c.url === "/api/hench/execute" ? { status: 409, body: { error: "Task is claimed by another worktree." } } : undefined);
    await click(button("Execute"));
    expect($(".prep-error").textContent).toBe("Task is claimed by another worktree.");
  });

  it("offers the PRD tree migration on a migratable 412, as its own request", async () => {
    await open(prepFixture(), (c) => {
      if (c.url !== "/api/hench/execute") return undefined;
      return c.body?.migrateSlugs
        ? { status: 200, body: { message: "Migrated 3 paths." } }
        : { status: 412, body: { error: "The PRD tree does not match slug rule 2.", migratable: true } };
    });
    await click(button("Execute"));
    expect($(".prep-error").textContent).toContain("slug rule 2");
    await click(button("Migrate the PRD tree"));
    expect(calls.filter((c) => c.url === "/api/hench/execute").at(-1)!.body).toEqual({ taskId: "task-1", migrateSlugs: true });
    expect($(".prep-notice").textContent).toBe("Migrated 3 paths.");
  });

  it("previews the brief for the current options, and goes back", async () => {
    await open(prepFixture(), (c) =>
      c.url === "/api/hench/prep/task-1/preview" ? { status: 200, body: { brief: "# Brief\nDo the thing." } } : undefined);
    await change("prep-maxTurns", "7");
    await click(button("Preview brief"));
    const previewCall = calls.find((c) => c.url.endsWith("/preview"))!;
    expect(previewCall.body).toEqual({ options: { maxTurns: 7 } });
    expect($("pre.prep-brief").textContent).toBe("# Brief\nDo the thing.");
    await click(button("Back"));
    expect($<HTMLInputElement>("#prep-maxTurns").value).toBe("7");
  });

  it("moves focus to the preview heading on open and back to Preview brief on Back", async () => {
    await open(prepFixture(), (c) =>
      c.url.endsWith("/preview") ? { status: 200, body: { brief: "# Brief" } } : undefined);
    await click(button("Preview brief"));
    expect(document.activeElement).toBe($(".prep-preview-title"));
    await click(button("Back"));
    expect(document.activeElement).toBe(button("Preview brief"));
  });

  it("ignores a preview reply that arrives after Back, or after a newer request", async () => {
    const pending: Array<(r: Answer) => void> = [];
    await open(prepFixture(), (c) => {
      if (!c.url.endsWith("/preview")) return undefined;
      // Held until the test settles it.
      return new Promise<Answer>((r) => pending.push(r));
    });

    // Preview, Back before it returns, edit a field: the late reply is dropped.
    await click(button("Preview brief"));
    await click(button("Back"));
    await change("prep-maxTurns", "9");
    await act(async () => { pending[0]!({ status: 200, body: { brief: "OLD" } }); });
    await flush();
    expect(document.querySelector("pre.prep-brief")).toBeNull();
    expect($<HTMLInputElement>("#prep-maxTurns").value).toBe("9");

    // A second request supersedes the first: only the newest reply shows.
    await click(button("Preview brief"));
    await click(button("Back"));
    await click(button("Preview brief"));
    await act(async () => { pending[2]!({ status: 200, body: { brief: "NEW" } }); });
    await flush();
    await act(async () => { pending[1]!({ status: 200, body: { brief: "STALE" } }); });
    await flush();
    expect($("pre.prep-brief").textContent).toBe("NEW");
  });

  // The prep GET resolves a deferred task with --reset-deferred, so hench
  // reports no not-actionable refusal; the modal must then let it start.
  it("enables Execute for a deferred task and shows the --reset-deferred the server will pass", async () => {
    const { onOpenLive } = await open(
      prepFixture({ task: { id: "task-1", title: "Prep me", status: "deferred", itemType: "task" } }),
      (c) => (c.url === "/api/hench/execute" ? { status: 202, body: { status: "started", taskId: "task-1" } } : undefined),
    );
    expect($(".prep-command-line").textContent).toBe("ndx work --task=task-1 --auto --reset-deferred /repo");
    expect(button("Execute").disabled).toBe(false);
    await click(button("Execute"));
    // Execute derives --reset-deferred from the task's status itself; the
    // request carries no option for it.
    expect(calls.find((c) => c.url === "/api/hench/execute")!.body).toEqual({ taskId: "task-1", options: {} });
    expect(onOpenLive).toHaveBeenCalledWith("task-1");
  });

  it("labels Execute Resume for an in-progress task", async () => {
    await open(prepFixture({ task: { id: "task-1", title: "Prep me", status: "in_progress", itemType: "task" } }));
    expect(button("Resume")).toBeDefined();
  });

  it("sends X-Ndx-Workspace on prep, preview, execute and migrate when opened for another workspace", async () => {
    await open(prepFixture(), (c) => {
      if (c.url.endsWith("/preview")) return { status: 200, body: { brief: "B" } };
      if (c.url !== "/api/hench/execute") return undefined;
      return c.body?.migrateSlugs
        ? { status: 200, body: { message: "Migrated." } }
        : { status: 412, body: { error: "Tree mismatch.", migratable: true } };
    }, { workspace: "feature" });
    await click(button("Preview brief"));
    await click(button("Back"));
    await click(button("Execute"));
    await click(button("Migrate the PRD tree"));

    const kinds = calls.map((c) =>
      c.url.endsWith("/preview") ? "preview"
        : c.url === "/api/hench/execute" ? (c.body?.migrateSlugs ? "migrate" : "execute")
          : "prep");
    // Migrating re-reads the prep, since the tree it described has changed.
    expect(kinds).toEqual(["prep", "preview", "execute", "migrate", "prep"]);
    for (const call of calls) {
      expect(call.headers["X-Ndx-Workspace"], `${call.method} ${call.url}`).toBe("feature");
    }
  });

  it("sends no X-Ndx-Workspace on any request when opened for the anchor", async () => {
    await open(prepFixture(), (c) =>
      c.url.endsWith("/preview") ? { status: 200, body: { brief: "B" } } : undefined);
    await click(button("Preview brief"));
    await click(button("Back"));
    await click(button("Execute"));
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) expect(call.headers["X-Ndx-Workspace"], call.url).toBeUndefined();
  });

  it("closes on Escape and on the close button, and returns focus to its opener", async () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const { onClose } = await open();
    expect(document.activeElement).not.toBe(opener);

    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(onClose).toHaveBeenCalledTimes(1);
    await click($<HTMLButtonElement>("button[aria-label=Close]"));
    expect(onClose).toHaveBeenCalledTimes(2);

    cleanupRenderedDiv(root!);
    root = undefined;
    expect(document.activeElement).toBe(opener);
  });

  it("closes only itself on Escape over the detail panel, and returns focus to Start", async () => {
    const panelClose = vi.fn();
    const panelRoot = renderToDiv(h(DetailPanel, {
      detail: { type: "generic" as const, title: "Task" },
      onClose: panelClose,
    }));
    const start = document.createElement("button");
    document.body.appendChild(start);
    start.focus();
    const { onClose } = await open();

    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { document.dispatchEvent(esc); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(panelClose).not.toHaveBeenCalled();
    expect(esc.defaultPrevented).toBe(true);

    cleanupRenderedDiv(root!);
    root = undefined;
    expect(document.activeElement).toBe(start);

    // Modal gone: Escape closes the panel again.
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(panelClose).toHaveBeenCalledTimes(1);
    cleanupRenderedDiv(panelRoot);
  });

  it("traps Tab inside the dialog", async () => {
    await open();
    const focusables = Array.from($("[role=dialog]").querySelectorAll<HTMLElement>(
      "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]",
    ));
    // Focus starts on the first control.
    expect(document.activeElement).toBe(focusables[0]);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(focusables.at(-1));
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true })); });
    expect(document.activeElement).toBe(focusables[0]);
  });
});

/**
 * A prep answer whose task carries saved settings: `task.run*` sources with the
 * project default as `fallback`, which is what hench's `--resolve` reports.
 */
function savedPrep(over: Record<string, unknown> = {}): PrepResponse {
  const prep = prepFixture({
    saved: { models: { claude: "claude-opus" }, maxTurns: 7 },
    savedVersion: "v1",
    ...over,
  });
  prep.resolved.model = {
    value: "claude-opus",
    source: "task.run.models",
    fallback: { value: "claude-sonnet", source: "llm.claude.model" },
  };
  prep.resolved.maxTurns = {
    value: 7,
    source: "task.run",
    fallback: { value: 50, source: "hench.maxTurns" },
  };
  return prep;
}

/** The PUTs a run of the modal made, newest last. */
function puts(): Call[] {
  return calls.filter((c) => c.method === "PUT");
}

describe("PrepareTaskModal — settings saved on the task", () => {
  it("labels a saved field and names the project default it displaced", async () => {
    await open(savedPrep());

    const model = fieldOf("prep-model");
    expect(model.querySelector(".prep-source")!.textContent).toBe("saved on task");
    expect(model.querySelector(".prep-fallback")!.textContent)
      .toBe("project default: claude-sonnet from llm.claude.model");

    // A field the project supplied still names its config key.
    expect(fieldOf("prep-provider").querySelector(".prep-source")!.textContent).toMatch(/^from /);
    expect(fieldOf("prep-provider").querySelector(".prep-fallback")).toBeNull();
  });

  it("counts saved settings separately from this run's changes", async () => {
    await open(savedPrep());
    const footer = $(".prep-change-count").textContent ?? "";

    // Two different facts, both true at once.
    expect(footer).toContain("0 changes apply to this run only");
    expect(footer).toContain("2 saved, applies from the terminal too");
  });

  it("says nothing about saved settings for a task that carries none", async () => {
    await open();
    expect($(".prep-change-count").textContent).not.toContain("saved");
  });

  describe("Save", () => {
    it("PUTs the block with the version the GET reported, then reloads", async () => {
      let saved = false;
      await open(savedPrep(), (call) => {
        if (call.method !== "PUT") return undefined;
        saved = true;
        return { status: 200, body: { saved: call.body!.run, version: "v2", workspace: { isAnchor: true } } };
      });

      await change("prep-maxTurns", "9");
      await click(button("Save"));

      expect(saved).toBe(true);
      const put = puts()[0]!;
      expect(put.url).toBe("/api/hench/prep/task-1");
      expect(put.body).toMatchObject({ version: "v1" });
      // The saved pin travels with the edit rather than being dropped.
      expect(put.body!.run).toMatchObject({ models: { claude: "claude-opus" }, maxTurns: 9 });

      // Reloaded, so the sources and the version are the server's again.
      expect(calls.filter((c) => c.method === "GET").length).toBeGreaterThan(1);
      expect($(".prep-notice").textContent).toBe("Saved");
    });

    it("never writes a launch-time field", async () => {
      await open(savedPrep(), (call) =>
        call.method === "PUT" ? { status: 200, body: { saved: null, version: "v2", workspace: { isAnchor: true } } } : undefined);

      await change("prep-fresh", true);
      await click(button("Save"));

      expect(puts()[0]!.body!.run).not.toHaveProperty("fresh");
    });

    it("is disabled when there is nothing to write", async () => {
      await open();
      expect(button("Save").disabled).toBe(true);
    });

    it("says where a save off the anchor lands", async () => {
      const prep = savedPrep();
      prep.workspace = { ...prep.workspace, isAnchor: false, branch: "feat/x" };
      await open(prep);

      expect($(".prep-off-anchor").textContent)
        .toBe("Saved on branch feat/x; lands when the branch merges");
    });

    it("shows saved notes and keeps them through an unrelated Save", async () => {
      // The notes field started empty and the block was rebuilt from the form,
      // so changing only the token budget deleted the task's notes.
      const prep = prepFixture({ saved: { contextNotes: "Do not migrate production data" }, savedVersion: "v1" });
      await open(prep, (call) =>
        call.method === "PUT" ? { status: 200, body: { saved: call.body!.run, version: "v2", workspace: { isAnchor: true } } } : undefined);

      expect($<HTMLTextAreaElement>("#prep-contextNotes").value).toBe("Do not migrate production data");
      expect(fieldOf("prep-contextNotes").querySelector(".prep-source")!.textContent).toBe("saved on task");

      await change("prep-tokenBudget", "1000");
      await click(button("Save"));

      expect(puts()[0]!.body!.run).toEqual({ contextNotes: "Do not migrate production data", tokenBudget: 1000 });
    });

    it("keeps a portable tier through an unrelated Save", async () => {
      // Saved as a tier, resolved to an id: the block was rebuilt from the id,
      // so an unrelated Save turned the tier into a pin for today's vendor.
      const prep = prepFixture({ saved: { tier: "heavy" }, savedVersion: "v1" });
      prep.resolved.model = {
        value: "claude-opus",
        source: "task.run.tier",
        fallback: { value: "claude-sonnet", source: "llm.claude.model" },
      };
      await open(prep, (call) =>
        call.method === "PUT" ? { status: 200, body: { saved: call.body!.run, version: "v2", workspace: { isAnchor: true } } } : undefined);

      await change("prep-tokenBudget", "1000");
      await click(button("Save"));

      expect(puts()[0]!.body!.run).toEqual({ tier: "heavy", tokenBudget: 1000 });
    });

    it("saves a chosen reviewer when the config turns review on", async () => {
      // `review: true` from the config is the project default and so omitted
      // from the block, which the leftover check read as "no review runs":
      // choosing a reviewer and saving sent `run: null` and reported Saved.
      const prep = prepFixture({ savedVersion: "none" });
      prep.resolved.review = { value: true, source: "hench.review" };
      prep.resolved.reviewMode = { value: "self", source: "hench.review" };
      await open(prep, (call) =>
        call.method === "PUT" ? { status: 200, body: { saved: call.body!.run, version: "v2", workspace: { isAnchor: true } } } : undefined);

      await change("prep-reviewModel", "claude-opus");
      await click(button("Save"));

      expect(puts()[0]!.body!.run).toEqual({ reviewModels: { claude: "claude-opus" } });
    });
  });

  describe("Reset to defaults", () => {
    it("clears edits first, without touching what is saved", async () => {
      await open(savedPrep());
      await change("prep-maxTurns", "9");

      await click(button("Reset to defaults"));

      expect(puts()).toHaveLength(0);
      expect($(".prep-change-count").textContent).toContain("0 changes");
    });

    it("asks before clearing the saved block, then PUTs null", async () => {
      await open(savedPrep(), (call) =>
        call.method === "PUT" ? { status: 200, body: { saved: null, version: "none", workspace: { isAnchor: true } } } : undefined);

      // With no edits left, Reset offers to clear what the task carries.
      await click(button("Reset to defaults"));
      expect($(".prep-confirm-text").textContent).toBe("Clear 2 saved settings for this task?");
      expect(puts()).toHaveLength(0);

      await click(button("Clear"));
      expect(puts()[0]!.body).toEqual({ run: null, version: "v1" });
    });

    it("keeps the saved block when the confirm is declined", async () => {
      await open(savedPrep());
      await click(button("Reset to defaults"));
      await click(button("Keep"));

      expect(puts()).toHaveLength(0);
      expect(document.querySelector(".prep-confirm-text")).toBeNull();
    });
  });

  describe("a save that lost a race", () => {
    const conflictAnswer = {
      status: 409,
      body: { error: "changed", conflict: true, saved: { maxTurns: 99 }, version: "v9" },
    };

    it("offers Reload and Overwrite", async () => {
      await open(savedPrep(), (call) => (call.method === "PUT" ? conflictAnswer : undefined));
      await change("prep-maxTurns", "9");
      await click(button("Save"));

      expect($(".prep-conflict-text").textContent)
        .toBe("These settings were saved elsewhere since you opened this.");
      expect(button("Reload")).toBeTruthy();
      expect(button("Overwrite")).toBeTruthy();
    });

    it("Reload drops the edits and re-reads", async () => {
      await open(savedPrep(), (call) => (call.method === "PUT" ? conflictAnswer : undefined));
      await change("prep-maxTurns", "9");
      await click(button("Save"));
      const before = calls.filter((c) => c.method === "GET").length;

      await click(button("Reload"));

      expect(calls.filter((c) => c.method === "GET").length).toBeGreaterThan(before);
      expect($(".prep-change-count").textContent).toContain("0 changes");
      expect(document.querySelector(".prep-conflict")).toBeNull();
    });

    it("Overwrite resends against the version the refusal named", async () => {
      let answers = 0;
      await open(savedPrep(), (call) => {
        if (call.method !== "PUT") return undefined;
        answers++;
        return answers === 1
          ? conflictAnswer
          : { status: 200, body: { saved: call.body!.run, version: "v10", workspace: { isAnchor: true } } };
      });
      await change("prep-maxTurns", "9");
      await click(button("Save"));
      await click(button("Overwrite"));

      expect(puts()).toHaveLength(2);
      expect(puts()[0]!.body).toMatchObject({ version: "v1" });
      // The second carries the server's version, which is what makes it an
      // overwrite rather than another refusal.
      expect(puts()[1]!.body).toMatchObject({ version: "v9" });
      // And it is the same write, not one rebuilt from the form.
      expect(puts()[1]!.body!.run).toEqual(puts()[0]!.body!.run);
    });

    it("Overwrite after a refused clear clears, rather than putting the old settings back", async () => {
      // Overwrite used to rebuild a block from the form, so a clear that lost
      // a race was overwritten with the settings the reader had just asked to
      // remove — on top of the other session's work.
      let answers = 0;
      await open(savedPrep(), (call) => {
        if (call.method !== "PUT") return undefined;
        answers++;
        return answers === 1
          ? conflictAnswer
          : { status: 200, body: { saved: null, version: "none", workspace: { isAnchor: true } } };
      });
      await click(button("Reset to defaults"));
      await click(button("Clear"));
      expect(puts()[0]!.body).toEqual({ run: null, version: "v1" });
      expect(button("Overwrite")).toBeTruthy();

      await click(button("Overwrite"));

      expect(puts()).toHaveLength(2);
      expect(puts()[1]!.body).toEqual({ run: null, version: "v9" });
      expect($(".prep-notice").textContent).toBe("Cleared the settings saved on this task");
    });

    it("withdraws Overwrite when the reader edits after the refusal", async () => {
      // Overwrite resends the refused write as it was; an edit typed after it
      // would be dropped on the floor. The panel goes, and Save puts the new
      // write up for the same check.
      await open(savedPrep(), (call) => (call.method === "PUT" ? conflictAnswer : undefined));
      await change("prep-maxTurns", "9");
      await click(button("Save"));
      expect(button("Overwrite")).toBeTruthy();

      await change("prep-tokenBudget", "1000");

      expect(document.querySelector(".prep-conflict")).toBeNull();
      await click(button("Save"));
      expect(puts()).toHaveLength(2);
      expect(puts()[1]!.body!.run).toMatchObject({ maxTurns: 9, tokenBudget: 1000 });
    });
  });

  describe("Execute alongside saved settings", () => {
    it("sends only the edits, never the saved values", async () => {
      await open(savedPrep(), (call) =>
        call.url === "/api/hench/execute" ? { status: 200, body: { ok: true } } : undefined);

      await change("prep-maxTurns", "9");
      await click(button("Execute"));

      const exec = calls.find((c) => c.url === "/api/hench/execute")!;
      expect(exec.body!.options).toEqual({ maxTurns: 9 });
    });

    it("sends the mode for a saved review switched off, so the run overrides it", async () => {
      const prep = savedPrep({ saved: { reviewMode: "self" } });
      prep.resolved.review = { value: true, source: "task.run", fallback: { value: false, source: "built-in" } };
      prep.resolved.reviewMode = { value: "self", source: "task.run", fallback: { value: "off", source: "built-in" } };
      await open(prep, (call) =>
        call.url === "/api/hench/execute" ? { status: 200, body: { ok: true } } : undefined);

      await change("prep-reviewMode", "off");
      await click(button("Execute"));

      const exec = calls.find((c) => c.url === "/api/hench/execute")!;
      expect(exec.body!.options).toEqual({ reviewMode: "off" });
    });
  });
});
