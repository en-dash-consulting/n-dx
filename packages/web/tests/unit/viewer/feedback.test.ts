// @vitest-environment jsdom
/**
 * The bottom bar's Feedback button: its dialog, and the two links it builds.
 *
 * @see src/viewer/components/feedback.ts
 * @see src/viewer/components/feedback-model.ts
 */

import { describe, it, expect, afterEach } from "vitest";
import { h } from "preact";
import { act } from "preact/test-utils";
import { Feedback } from "../../../src/viewer/components/feedback.js";
import {
  FEEDBACK_EMAIL,
  FEEDBACK_REPO,
  ISSUE_URL_LIMIT,
  MAILTO_URL_LIMIT,
  emailLink,
  environmentLines,
  feedbackBody,
  feedbackProblem,
  issueLink,
  type FeedbackDraft,
} from "../../../src/viewer/components/feedback-model.js";
import { renderToDiv, cleanupRenderedDiv } from "../../helpers/preact-test-support.js";

const draft = (over: Partial<FeedbackDraft> = {}): FeedbackDraft => ({
  kind: "bug",
  title: "Plan page hangs",
  details: "Open Plan.\nIt never loads.",
  environment: ["n-dx 1.2.3"],
  ...over,
});

describe("feedback links", () => {
  it("fills a new GitHub issue with the title, body and label", () => {
    const { url, truncated } = issueLink(draft());
    const parsed = new URL(url);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(`https://github.com/${FEEDBACK_REPO}/issues/new`);
    expect(parsed.searchParams.get("title")).toBe("Plan page hangs");
    expect(parsed.searchParams.get("labels")).toBe("bug");
    expect(parsed.searchParams.get("body")).toBe("Open Plan.\nIt never loads.\n\nEnvironment:\n- n-dx 1.2.3");
    expect(truncated).toBe(false);
  });

  it("labels a change request as an enhancement", () => {
    expect(new URL(issueLink(draft({ kind: "change" })).url).searchParams.get("labels")).toBe("enhancement");
  });

  it("fills an email with a tagged subject and CRLF line ends", () => {
    const { url } = emailLink(draft({ kind: "change", environment: [] }));
    expect(url.startsWith(`mailto:${FEEDBACK_EMAIL}?`)).toBe(true);
    const query = new URLSearchParams(url.slice(url.indexOf("?") + 1).replace(/\+/g, "%2B"));
    expect(query.get("subject")).toBe("[n-dx change request] Plan page hangs");
    expect(query.get("body")).toBe("Open Plan.\r\nIt never loads.");
  });

  it("escapes characters that would end a query value", () => {
    const { url } = issueLink(draft({ title: "a & b = c # d?" }));
    expect(new URL(url).searchParams.get("title")).toBe("a & b = c # d?");
  });

  it("cuts a body that does not fit the link and says so", () => {
    const long = draft({ details: "é\n😀 ".repeat(4000) });
    const issue = issueLink(long);
    const email = emailLink(long);
    expect(issue.truncated).toBe(true);
    expect(issue.url.length).toBeLessThanOrEqual(ISSUE_URL_LIMIT);
    expect(email.truncated).toBe(true);
    expect(email.url.length).toBeLessThanOrEqual(MAILTO_URL_LIMIT);
    // Still valid URI text: no surrogate pair was split.
    expect(new URL(issue.url).searchParams.get("body")).toContain("Paste the full text here");
  });

  it("measures the URL as the browser serialises it", () => {
    // `encodeURIComponent` keeps `'`; an https URL sends it as `%27`.
    const quoted = draft({ details: "'error', ".repeat(1000), environment: [] });
    for (const { url } of [issueLink(quoted), emailLink(quoted)]) {
      expect(new URL(url).href).toBe(url);
    }
    const issue = issueLink(quoted);
    expect(issue.truncated).toBe(true);
    expect(new URL(issue.url).href.length).toBeLessThanOrEqual(ISSUE_URL_LIMIT);
  });

  it("shortens a subject too long to leave room for the note, and still fits", () => {
    const long = draft({ kind: "change", title: "\u610f".repeat(200), details: "x".repeat(400), environment: [] });
    const email = emailLink(long);
    expect(email.truncated).toBe(true);
    expect(email.url.length).toBeLessThanOrEqual(MAILTO_URL_LIMIT);
    const query = new URLSearchParams(email.url.slice(email.url.indexOf("?") + 1).replace(/\+/g, "%2B"));
    expect(query.get("subject")).toMatch(/^\[n-dx change request\] \u610f+\u2026$/);
    expect(query.get("body")).toContain("Paste the full text here");
    // The same title fits a GitHub link whole.
    const issue = issueLink(long);
    expect(new URL(issue.url).searchParams.get("title")).toBe("\u610f".repeat(200));
  });

  it("leaves the Environment section out when there are no lines", () => {
    expect(feedbackBody(draft({ environment: [] }))).toBe("Open Plan.\nIt never loads.");
  });

  it("reports only the version and the browser", () => {
    expect(environmentLines({ version: "1.2.3", userAgent: "UA" })).toEqual(["n-dx 1.2.3", "Browser: UA"]);
    expect(environmentLines({})).toEqual([]);
  });

  it("asks for a title, then for details", () => {
    expect(feedbackProblem({ title: " ", details: "x" })).toBe("Add a title.");
    expect(feedbackProblem({ title: "x", details: "" })).toBe("Add some details.");
    expect(feedbackProblem({ title: "x", details: "y" })).toBeNull();
  });
});

describe("Feedback", () => {
  let root: HTMLDivElement | undefined;

  afterEach(() => {
    if (root) cleanupRenderedDiv(root);
    root = undefined;
    document.body.innerHTML = "";
  });

  const open = () => {
    root = renderToDiv(h(Feedback, { version: "1.2.3" }));
    act(() => { root!.querySelector<HTMLButtonElement>(".bottombar-feedback")!.click(); });
    return document.querySelector<HTMLElement>(".feedback-modal")!;
  };
  const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  /** Click a link without letting jsdom try to navigate; report whether the link was allowed to open. */
  const clickLink = (a: HTMLAnchorElement): boolean => {
    let allowed = false;
    const guard = (e: Event) => { allowed = !e.defaultPrevented; e.preventDefault(); };
    // On the link itself, after the component's own handler: the dialog stops the click there.
    a.addEventListener("click", guard);
    act(() => { a.click(); });
    a.removeEventListener("click", guard);
    return allowed;
  };
  const links = (modal: HTMLElement) => {
    const [email, github] = Array.from(modal.querySelectorAll<HTMLAnchorElement>("a.feedback-send"));
    return { email, github };
  };
  const fill = (modal: HTMLElement, title: string, details: string) => {
    type(modal.querySelector<HTMLInputElement>("input.feedback-input")!, title);
    type(modal.querySelector<HTMLTextAreaElement>("textarea")!, details);
  };
  const status = (modal: HTMLElement) => modal.querySelector(".feedback-status")!.textContent;

  it("opens a dialog under <body> with the title field focused", () => {
    const modal = open();
    expect(modal.getAttribute("role")).toBe("dialog");
    expect(modal.getAttribute("aria-modal")).toBe("true");
    expect(root!.contains(modal)).toBe(false);
    expect(document.activeElement).toBe(modal.querySelector("input.feedback-input"));
  });

  it("puts no URL on the page until there is a title and details, and says what is missing", () => {
    const modal = open();
    // Buttons, not links: a middle-click or "Open link in new tab" has nothing to open.
    expect(modal.querySelectorAll("a.feedback-send")).toHaveLength(0);
    expect(modal.innerHTML).not.toContain("github.com/");
    expect(modal.innerHTML).not.toContain("mailto:");
    const actions = () => Array.from(modal.querySelectorAll<HTMLButtonElement>("button.feedback-send"));
    expect(actions().map((b) => b.textContent)).toEqual(["Send by email", "Open GitHub issue"]);

    act(() => { actions()[1]!.click(); });
    expect(status(modal)).toBe("Add a title.");
    expect(document.activeElement).toBe(modal.querySelector("input.feedback-input"));

    type(modal.querySelector<HTMLInputElement>("input.feedback-input")!, "Plan page hangs");
    expect(modal.querySelectorAll("a.feedback-send")).toHaveLength(0);
    act(() => { actions()[0]!.click(); });
    expect(status(modal)).toBe("Add some details.");
    expect(document.activeElement).toBe(modal.querySelector("textarea"));

    type(modal.querySelector<HTMLTextAreaElement>("textarea")!, "It never loads.");
    expect(modal.querySelectorAll("button.feedback-send")).toHaveLength(0);
    expect(links(modal).github.href).toContain("github.com/");
  });

  it("keeps the status about the link that was opened when the draft changes after", () => {
    const modal = open();
    fill(modal, "Plan page hangs", "Short.");
    expect(clickLink(links(modal).github)).toBe(true);
    expect(status(modal)).toContain("GitHub opened");
    // A longer draft now would be cut, but the one already opened was not.
    type(modal.querySelector<HTMLTextAreaElement>("textarea")!, "x\n".repeat(8000));
    expect(status(modal)).toContain("GitHub opened");
    expect(status(modal)).not.toContain("cut short");

    // And the reverse: a cut draft stays reported as cut after the text is shortened.
    expect(clickLink(links(modal).github)).toBe(true);
    expect(status(modal)).toContain("cut short");
    type(modal.querySelector<HTMLTextAreaElement>("textarea")!, "Short again.");
    expect(status(modal)).toContain("cut short");
  });

  it("builds both links from what was typed and stays open after a send", () => {
    const modal = open();
    type(modal.querySelector<HTMLInputElement>("input.feedback-input")!, "Add a dark map");
    type(modal.querySelector<HTMLTextAreaElement>("textarea")!, "The map is bright.");
    act(() => { modal.querySelector<HTMLInputElement>('input[value="change"]')!.click(); });

    const { email, github } = links(modal);
    const issue = new URL(github.href);
    expect(issue.searchParams.get("title")).toBe("Add a dark map");
    expect(issue.searchParams.get("labels")).toBe("enhancement");
    expect(issue.searchParams.get("body")).toContain("The map is bright.");
    expect(issue.searchParams.get("body")).toContain("n-dx 1.2.3");
    expect(github.target).toBe("_blank");
    expect(github.rel).toContain("noopener");
    expect(email.href.startsWith(`mailto:${FEEDBACK_EMAIL}?`)).toBe(true);

    expect(clickLink(github)).toBe(true);
    expect(modal.querySelector(".feedback-status")!.textContent).toContain("GitHub opened");
    expect(document.querySelector(".feedback-modal")).not.toBeNull();
  });

  it("leaves the version and browser out when the reader unticks them", () => {
    const modal = open();
    fill(modal, "Title", "Details.");
    act(() => { modal.querySelector<HTMLInputElement>(".feedback-env-toggle input")!.click(); });
    expect(new URL(links(modal).github.href).searchParams.get("body")).toBe("Details.");
    expect(modal.querySelector(".feedback-env-lines")).toBeNull();
  });

  it("closes on Escape, on the close button, and on the backdrop", () => {
    for (const close of [
      () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })),
      () => document.querySelector<HTMLButtonElement>(".feedback-close")!.click(),
      () => {
        const overlay = document.querySelector<HTMLElement>(".feedback-overlay")!;
        overlay.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        overlay.click();
      },
    ]) {
      open();
      act(() => { close(); });
      expect(document.querySelector(".feedback-modal")).toBeNull();
      expect(document.activeElement).toBe(root!.querySelector(".bottombar-feedback"));
      cleanupRenderedDiv(root!);
      root = undefined;
    }
  });

  it("keeps the dialog and the draft when a text selection is dragged out onto the backdrop", () => {
    const modal = open();
    fill(modal, "Plan page hangs", "Some details to select.");
    const textarea = modal.querySelector<HTMLTextAreaElement>("textarea")!;
    const overlay = document.querySelector<HTMLElement>(".feedback-overlay")!;
    // The press lands in Details; the release on the backdrop clicks their common ancestor.
    act(() => {
      textarea.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      overlay.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      overlay.click();
    });
    expect(document.querySelector(".feedback-modal")).not.toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>(".feedback-modal textarea")!.value).toBe("Some details to select.");
  });

  it("says before any link is offered that opening GitHub sends the draft", () => {
    const note = open().querySelector(".feedback-note")!.textContent!;
    expect(note).toContain("Opening GitHub sends this draft to GitHub");
    expect(note).toContain("public when you submit it");
    expect(note).not.toContain("Nothing is sent from this page");
  });
});
