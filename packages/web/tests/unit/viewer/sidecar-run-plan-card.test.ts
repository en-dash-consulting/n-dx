// @vitest-environment jsdom
/**
 * The run-plan card (Guide) in the Sidecar drawer: the planner's lanes with
 * each task's exact command; Copy commands, a clipboard write with no broker
 * call; and Start lane, the only way to approve it, which names the lane and
 * starts nothing itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { SidecarCards, cardTurnSender, runPlanCommands, runPlanRestartPrompt } from "../../../src/viewer/components/sidecar-cards.js";
import type { SidecarCard, SidecarCardDecision } from "../../../src/viewer/hooks/use-sidecar.js";
import { OWN_WORKTREE_NOTE, WORKTREE_LANE_NOTE, laneWorktreeNote } from "../../../src/viewer/utils/own-worktree-note.js";
import { OWN_WORKTREE_NOTE as SHARED_NOTE, WORKTREE_LANE_NOTE as SHARED_LANE_NOTE, laneWorktreeNote as sharedLaneNote } from "../../../src/shared/index.js";
import type { QueuePlan } from "../../../src/shared/index.js";

const PLAN: QueuePlan = {
  lanes: [
    {
      command: "ndx work --task=t1 --auto . && ndx work --task=t2 --auto .",
      changeId: "ch1",
      tasks: [
        { id: "t1", title: "Wire the button", reason: "ready; first in its change" },
        { id: "t2", title: "Style the button", reason: "follows t1" },
      ],
    },
    { command: "ndx work --task=t3 --auto .", changeId: "ch2", tasks: [{ id: "t3", title: "Elsewhere", reason: "ready" }] },
  ],
  excluded: [],
  activeRuns: 1,
  runLimit: 3,
  summary: "2 lanes.",
};

function planCard(over: Partial<SidecarCard> = {}): SidecarCard {
  return {
    id: "p1",
    sessionId: "s1",
    tool: "propose_run_plan",
    kind: "run-plan",
    input: { note: "Two lanes can run side by side." },
    allowListKey: null,
    runPlan: PLAN,
    status: "pending",
    raisedAt: "2026-10-29T00:00:01.000Z",
    ...over,
  };
}

let host: HTMLElement | null = null;
const writeText = vi.fn(async (_text: string) => {});
const fetchSpy = vi.fn();

beforeEach(() => {
  writeText.mockClear();
  fetchSpy.mockClear();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  vi.stubGlobal("fetch", fetchSpy);
});

async function draw(card: SidecarCard, decide = vi.fn(async (_id: string, _d: SidecarCardDecision) => true)) {
  host = document.createElement("div");
  document.body.appendChild(host);
  await act(async () => {
    render(h(SidecarCards, { cards: [card], manifest: null, decide }), host!);
  });
  return { el: host, decide };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  if (host) {
    await act(async () => { render(null, host!); });
    host.remove();
    host = null;
  }
});

describe("the run-plan card", () => {
  it("lists each lane with every task's exact command, the reasons and the active runs against the limit", async () => {
    const { el } = await draw(planCard());
    expect(el.querySelector(".sidecar-card-kind")?.textContent).toBe("Run plan");
    expect(el.querySelector(".sidecar-card-title")?.textContent).toBe("2 tracks");
    expect(el.querySelector(".sidecar-run-plan-active")?.textContent).toBe("Active runs: 1 of 3");
    const lanes = el.querySelectorAll(".sidecar-run-plan-lane");
    expect(lanes).toHaveLength(2);
    expect(lanes[0].querySelector(".sidecar-run-plan-lane-title")?.textContent).toBe("Track 1 · change ch1");
    expect([...lanes[0].querySelectorAll(".sidecar-run-plan-command")].map((c) => c.textContent)).toEqual([
      "ndx work --task=t1 --auto .",
      "ndx work --task=t2 --auto .",
    ]);
    expect([...lanes[0].querySelectorAll(".sidecar-run-plan-task-title")].map((c) => c.textContent)).toEqual([
      "Wire the button (starts first)",
      "Style the button",
    ]);
    expect([...lanes[1].querySelectorAll(".sidecar-run-plan-command")].map((c) => c.textContent)).toEqual(["ndx work --task=t3 --auto ."]);
  });

  it("keeps the viewer's worktree lines equal to the shared ones the Guide packet uses", () => {
    expect(OWN_WORKTREE_NOTE).toBe(SHARED_NOTE);
    expect(WORKTREE_LANE_NOTE).toBe(SHARED_LANE_NOTE);
    const worktree = { path: "/w", branch: "ndx/track-x", setup: "new" as const };
    for (const lane of [{}, { ownWorktree: false }, { ownWorktree: true }, { ownWorktree: true, worktree }]) {
      expect(laneWorktreeNote(lane)).toBe(sharedLaneNote(lane));
    }
  });

  it("shows a lane that adds its own worktree with its worktree line and one command per task, the git step only in Copy commands", async () => {
    const path = "/repo-worktrees/track-ch2";
    const command = `git -C "/repo" worktree add -b ndx/track-ch2 "${path}" && ndx work --task=t3 --auto "${path}"`;
    const plan: QueuePlan = { ...PLAN, lanes: [PLAN.lanes[0], { ...PLAN.lanes[1], command, ownWorktree: true, worktree: { path, branch: "ndx/track-ch2", setup: "new" } }] };
    const { el } = await draw(planCard({ runPlan: plan }));
    const lane = el.querySelectorAll(".sidecar-run-plan-lane")[1];
    expect(lane.querySelector(".sidecar-run-plan-worktree")?.textContent).toBe(WORKTREE_LANE_NOTE);
    expect([...lane.querySelectorAll(".sidecar-run-plan-command")].map((c) => c.textContent)).toEqual([`ndx work --task=t3 --auto "${path}"`]);
    expect(runPlanCommands(plan).split("\n")[1]).toBe(command);
  });

  it("shows Ready next's worktree line under a lane with ownWorktree, and under no other", async () => {
    const plan: QueuePlan = { ...PLAN, lanes: [PLAN.lanes[0], { ...PLAN.lanes[1], ownWorktree: true }] };
    const { el } = await draw(planCard({ runPlan: plan }));
    const lanes = el.querySelectorAll(".sidecar-run-plan-lane");
    expect(lanes[0].querySelector(".sidecar-run-plan-worktree")).toBeNull();
    expect(lanes[1].querySelector(".sidecar-run-plan-worktree")?.textContent).toBe(OWN_WORKTREE_NOTE);
  });

  it("Copy commands copies every lane command, makes no broker call and decides nothing", async () => {
    const { el, decide } = await draw(planCard());
    const copy = el.querySelector<HTMLButtonElement>(".sidecar-run-plan-copy")!;
    expect(copy.textContent).toBe("Copy commands");
    await act(async () => { copy.click(); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      "ndx work --task=t1 --auto . && ndx work --task=t2 --auto .\nndx work --task=t3 --auto .",
    );
    expect(writeText.mock.calls[0][0]).toBe(runPlanCommands(PLAN));
    expect(decide).not.toHaveBeenCalled();
    // The card's own hooks may read (the CLI name); nothing is posted and no card is decided.
    expect(fetchSpy.mock.calls.filter(([url, init]) => String(url).includes("/cards/") || (init as RequestInit | undefined)?.method === "POST")).toEqual([]);
    expect(el.querySelector(".sidecar-card--pending")).not.toBeNull();
  });

  it("Start lane approves with that lane, and offers no bare Approve", async () => {
    const { el, decide } = await draw(planCard());
    expect(el.querySelector(".sidecar-card-approve")).toBeNull();
    expect(el.querySelector(".sidecar-card-always")).toBeNull();
    const starts = el.querySelectorAll<HTMLButtonElement>(".sidecar-run-plan-start");
    expect(starts).toHaveLength(2);
    await act(async () => { starts[1].click(); });
    expect(decide).toHaveBeenCalledExactlyOnceWith("p1", { approve: true, lane: 1 });
  });

  it("Not now denies, and ⌘↵ is no answer to a run plan", async () => {
    const { el, decide } = await draw(planCard());
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); });
    expect(decide).not.toHaveBeenCalled();
    const deny = el.querySelector<HTMLButtonElement>(".sidecar-card-deny")!;
    expect(deny.textContent).toBe("Not now");
    await act(async () => { deny.click(); });
    expect(decide).toHaveBeenCalledExactlyOnceWith("p1", { approve: false, reason: "" });
  });

  const decided = (over: Partial<SidecarCard> = {}) =>
    planCard({ status: "approved", lane: 0, decidedAt: "2026-10-29T00:00:02.000Z", ...over });
  const workCard = (over: Partial<SidecarCard> = {}): SidecarCard => ({
    id: "w1",
    sessionId: "s1",
    tool: "start_work",
    kind: "work",
    input: { taskId: "t1" },
    allowListKey: null,
    status: "pending",
    raisedAt: "2026-10-29T00:00:03.000Z",
    ...over,
  });
  const badges = (el: HTMLElement) => ({
    started: el.querySelector(".sidecar-run-plan-started")?.textContent ?? null,
    raised: el.querySelector(".sidecar-run-plan-raised")?.textContent ?? null,
  });

  async function drawAll(cards: SidecarCard[]) {
    host = document.createElement("div");
    document.body.appendChild(host);
    await act(async () => {
      render(h(SidecarCards, { cards, manifest: null, decide: vi.fn(async () => true) }), host!);
    });
    return host;
  }

  it("after Start lane the lane reads Work card raised, not Started, and still copies", async () => {
    const el = await drawAll([decided()]);
    expect(el.querySelector(".sidecar-run-plan-start")).toBeNull();
    expect(badges(el)).toEqual({ started: null, raised: "Work card raised" });
    await act(async () => { el.querySelector<HTMLButtonElement>(".sidecar-run-plan-copy")!.click(); });
    expect(writeText).toHaveBeenCalledOnce();
  });

  it("reads Work card raised while the lane's work card waits", async () => {
    const el = await drawAll([decided(), workCard()]);
    expect(badges(el)).toEqual({ started: null, raised: "Work card raised" });
  });

  it("reads Started only once the work card is approved and its run started", async () => {
    const el = await drawAll([decided(), workCard({ status: "approved", carriedOut: { ok: true } })]);
    expect(badges(el)).toEqual({ started: "Started", raised: null });
    expect(el.querySelectorAll(".sidecar-run-plan-lane")[1].querySelector(".sidecar-run-plan-started")).toBeNull();
  });

  it("reads open again, offering Start lane, once a started run's card is revised to failed", async () => {
    const send = vi.fn(async (_prompt: string) => true);
    host = document.createElement("div");
    document.body.appendChild(host);
    const draw = (carriedOut: { ok: boolean }) => act(async () => {
      render(h(SidecarCards, { cards: [decided(), workCard({ status: "approved", carriedOut })], manifest: null, decide: vi.fn(async () => true), send }), host!);
    });
    await draw({ ok: true });
    expect(badges(host)).toEqual({ started: "Started", raised: null });
    await draw({ ok: false });
    expect(badges(host)).toEqual({ started: null, raised: null });
    expect(host.querySelectorAll(".sidecar-run-plan-lane")[0].querySelector(".sidecar-run-plan-restart")).not.toBeNull();
  });

  it.each([
    ["denied", { status: "denied" }],
    ["withdrawn", { status: "withdrawn", reason: "the turn stopped" }],
    ["approved but refused to start", { status: "approved", carriedOut: { ok: false } }],
  ] as const)("returns to unstarted when the work card is %s", async (_name, over) => {
    const el = await drawAll([decided(), workCard({ ...over })]);
    expect(badges(el)).toEqual({ started: null, raised: null });
  });

  it.each([
    ["denied", { status: "denied" }],
    ["withdrawn", { status: "withdrawn", reason: "the turn stopped" }],
  ] as const)("offers Start lane again on the chosen lane when its work card is %s, and sends a turn instead of deciding", async (_name, over) => {
    const send = vi.fn(async (_prompt: string) => true);
    const decide = vi.fn(async () => true);
    host = document.createElement("div");
    document.body.appendChild(host);
    await act(async () => {
      render(h(SidecarCards, { cards: [decided(), workCard({ ...over })], manifest: null, decide, send }), host!);
    });
    const starts = host.querySelectorAll<HTMLButtonElement>(".sidecar-run-plan-start");
    expect(starts).toHaveLength(1);
    expect(host.querySelectorAll(".sidecar-run-plan-lane")[0].contains(starts[0])).toBe(true);
    await act(async () => { starts[0].click(); });
    expect(send).toHaveBeenCalledExactlyOnceWith(runPlanRestartPrompt(decided(), 0));
    expect(send.mock.calls[0][0]).toContain("task t1");
    expect(send.mock.calls[0][0]).toContain("Do not propose a new run plan");
    expect(decide).not.toHaveBeenCalled();
  });

  it("asks again with the first step's start_work options when it carries --require-unblocked", () => {
    const guarded: QueuePlan = { ...PLAN, lanes: [{ ...PLAN.lanes[0], command: "ndx work --task=t1 --require-unblocked --auto . && ndx work --task=t2 --auto ." }] };
    expect(runPlanRestartPrompt(planCard({ runPlan: guarded }), 0))
      .toContain('raise start_work for task t1 (Wire the button) with options {"requireUnblocked":true} only');
    expect(runPlanRestartPrompt(planCard(), 0)).not.toContain("with options");
  });

  it("offers no Start lane while the work card waits, after it started, or before any work card was raised", async () => {
    for (const cards of [[decided(), workCard()], [decided(), workCard({ status: "approved", carriedOut: { ok: true } })], [decided()]]) {
      host = document.createElement("div");
      document.body.appendChild(host);
      await act(async () => {
        render(h(SidecarCards, { cards, manifest: null, decide: vi.fn(async () => true), send: vi.fn(async () => true) }), host!);
      });
      expect(host.querySelector(".sidecar-run-plan-start")).toBeNull();
      await act(async () => { render(null, host!); });
      host.remove();
      host = null;
    }
  });

  it("lends cards no send on an ended session, or while a turn runs or is being sent", () => {
    const send = vi.fn(async (_prompt: string) => true);
    const base = { readOnly: false, running: false, sending: false, send };
    expect(cardTurnSender(base)).toBe(send);
    expect(cardTurnSender({ ...base, readOnly: true })).toBeUndefined();
    expect(cardTurnSender({ ...base, running: true })).toBeUndefined();
    expect(cardTurnSender({ ...base, sending: true })).toBeUndefined();
  });

  it("ignores a work card for another task or one raised before the plan was decided", async () => {
    const el = await drawAll([
      decided(),
      workCard({ id: "w0", status: "approved", carriedOut: { ok: true }, raisedAt: "2026-10-29T00:00:01.500Z" }),
      workCard({ id: "w2", input: { taskId: "t2" }, status: "approved", carriedOut: { ok: true } }),
    ]);
    expect(badges(el)).toEqual({ started: null, raised: "Work card raised" });
  });
});
