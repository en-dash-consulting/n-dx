/**
 * Where feedback goes and what it says: a prefilled GitHub issue or a
 * prefilled email. Both are links the browser opens, so the dashboard sends
 * nothing itself and holds no credential; the reader reviews the text in
 * GitHub or their mail client and submits it there.
 */

/** The repository whose issue tracker takes feedback. */
export const FEEDBACK_REPO = "en-dash-consulting/n-dx";

/** The mailbox that takes feedback by email. */
export const FEEDBACK_EMAIL = "n-dx@endash.us";

export type FeedbackKind = "bug" | "change";

export interface FeedbackKindInfo {
  id: FeedbackKind;
  label: string;
  /** GitHub label asked for on the issue; applied only for users who may label. */
  issueLabel: string;
  /** What the details field asks for. */
  prompt: string;
}

export const FEEDBACK_KINDS: readonly FeedbackKindInfo[] = [
  {
    id: "bug",
    label: "Bug report",
    issueLabel: "bug",
    prompt: "What happened, what you expected, and the steps that lead to it.",
  },
  {
    id: "change",
    label: "Change request",
    issueLabel: "enhancement",
    prompt: "What you want changed or added, and what it would let you do.",
  },
];

export interface FeedbackDraft {
  kind: FeedbackKind;
  title: string;
  details: string;
  /** Lines for the Environment section; empty leaves the section out. */
  environment: readonly string[];
}

/**
 * Longest URL either link carries. GitHub answers 414 a little past 8 000
 * characters, and mail clients on Windows stop near 2 000.
 */
export const ISSUE_URL_LIMIT = 7500;
export const MAILTO_URL_LIMIT = 1900;

const TRUNCATION_NOTE = "\n\n[Cut short to fit a link. Paste the full text here.]";

export function feedbackKind(kind: FeedbackKind): FeedbackKindInfo {
  return FEEDBACK_KINDS.find((k) => k.id === kind) ?? FEEDBACK_KINDS[0];
}

/** The version and browser lines a reader may attach. Never a path or a project name. */
export function environmentLines(input: { version?: string | null; userAgent?: string | null }): string[] {
  const lines: string[] = [];
  if (input.version) lines.push(`n-dx ${input.version}`);
  if (input.userAgent) lines.push(`Browser: ${input.userAgent}`);
  return lines;
}

/** The full text of the report, as the issue body and the email body carry it. */
export function feedbackBody(draft: FeedbackDraft): string {
  const parts = [draft.details.trim()];
  if (draft.environment.length > 0) {
    parts.push(["Environment:", ...draft.environment.map((l) => `- ${l}`)].join("\n"));
  }
  return parts.filter(Boolean).join("\n\n");
}

/** Whether a draft says enough to send. */
export function feedbackProblem(draft: Pick<FeedbackDraft, "title" | "details">): string | null {
  if (!draft.title.trim()) return "Add a title.";
  if (!draft.details.trim()) return "Add some details.";
  return null;
}

export interface FeedbackLink {
  url: string;
  /** The draft did not fit the link and was cut short (the body, and a very long heading too). */
  truncated: boolean;
}

/**
 * A URL as the browser will send it. `encodeURIComponent` leaves `'` alone,
 * but an https URL serialises it as `%27`, so a length taken before parsing
 * runs short of the request the browser actually makes.
 */
function serialized(url: string): string {
  return new URL(url).href;
}

/** Longest prefix of `text`, in code points, for which `fits` holds (0 when none does). */
function longestFit(text: string, fits: (prefix: string) => boolean): string {
  // Code points, so a cut never splits a surrogate pair into invalid URI text.
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(chars.slice(0, mid).join(""))) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join("");
}

/**
 * Build a link from a heading (the issue title, the email subject) and a body,
 * cutting the body until the whole URL fits. Encoding makes length uneven (a
 * newline is three characters, an emoji twelve), so the cut is found by
 * measuring, not computed. When even the note alone does not fit beside the
 * heading (a long title in a script that encodes to nine characters a letter),
 * the heading is cut too, with an ellipsis. Either way the Copy button still
 * carries the whole draft.
 */
function fitLink(heading: string, body: string, limit: number, build: (heading: string, body: string) => string): FeedbackLink {
  const url = (h: string, b: string) => serialized(build(h, b));
  const whole = url(heading, body);
  if (whole.length <= limit) return { url: whole, truncated: false };
  let head = heading;
  if (url(head, TRUNCATION_NOTE).length > limit) {
    head = `${longestFit(heading, (cut) => url(`${cut}\u2026`, TRUNCATION_NOTE).length <= limit)}\u2026`;
  }
  const kept = longestFit(body, (cut) => url(head, cut + TRUNCATION_NOTE).length <= limit);
  return { url: url(head, kept + TRUNCATION_NOTE), truncated: true };
}

/** A new-issue page on GitHub with the title, body and label filled in. */
export function issueLink(draft: FeedbackDraft): FeedbackLink {
  const { issueLabel } = feedbackKind(draft.kind);
  return fitLink(draft.title.trim(), feedbackBody(draft), ISSUE_URL_LIMIT, (title, body) => {
    const query = [
      `title=${encodeURIComponent(title)}`,
      `labels=${encodeURIComponent(issueLabel)}`,
      `body=${encodeURIComponent(body)}`,
    ].join("&");
    return `https://github.com/${FEEDBACK_REPO}/issues/new?${query}`;
  });
}

/** A `mailto:` link with the subject and body filled in. */
export function emailLink(draft: FeedbackDraft): FeedbackLink {
  const subject = `[n-dx ${feedbackKind(draft.kind).label.toLowerCase()}] ${draft.title.trim()}`;
  // Mail clients want CRLF line ends in a mailto body (RFC 6068).
  return fitLink(subject, feedbackBody(draft), MAILTO_URL_LIMIT, (subj, body) =>
    `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body.replace(/\n/g, "\r\n"))}`);
}
