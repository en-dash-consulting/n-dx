/**
 * The bottom bar's Feedback button and the dialog it opens: a bug report or a
 * change request, sent as a prefilled GitHub issue or a prefilled email.
 *
 * Both sends are plain links (`feedback-model.ts`), so the dashboard posts
 * nothing and the reader sees the final text in GitHub or their mail client
 * before it leaves. The dialog stays open after a send: a blocked tab or a
 * machine with no mail client must not cost the reader what they wrote.
 */

import { h, Fragment } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ActionIcon } from "./action-icon.js";
import { BodyPortal } from "./body-portal.js";
import { CopyTextButton } from "./copy-text-button.js";
import { useEscapeKey } from "./use-escape-key.js";
import { useFocusTrap } from "../hooks/index.js";
import {
  FEEDBACK_EMAIL,
  FEEDBACK_KINDS,
  FEEDBACK_REPO,
  emailLink,
  environmentLines,
  feedbackBody,
  feedbackKind,
  feedbackProblem,
  issueLink,
  type FeedbackDraft,
  type FeedbackKind,
} from "./feedback-model.js";

export interface FeedbackProps {
  /** The running n-dx version, attached to the report when the reader allows it. */
  version?: string | null;
}

type Sent = "github" | "email";

function FeedbackModal({ version, onClose }: FeedbackProps & { onClose: () => void }) {
  const [kind, setKind] = useState<FeedbackKind>("bug");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [includeEnv, setIncludeEnv] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  useFocusTrap(dialogRef, true);
  useEffect(() => { titleRef.current?.focus(); }, []);

  const env = useMemo(
    () => environmentLines({ version, userAgent: typeof navigator === "undefined" ? null : navigator.userAgent }),
    [version],
  );
  const draft: FeedbackDraft = { kind, title, details, environment: includeEnv ? env : [] };
  const issue = issueLink(draft);
  const email = emailLink(draft);
  const info = feedbackKind(kind);

  /** Let the link open only when the draft says enough; otherwise say what is missing. */
  const send = (via: Sent) => (e: Event) => {
    const missing = feedbackProblem(draft);
    if (missing) {
      e.preventDefault();
      setProblem(missing);
      setSent(null);
      return;
    }
    setProblem(null);
    setSent(via);
  };

  const truncated = sent === "github" ? issue.truncated : sent === "email" ? email.truncated : false;

  return h(BodyPortal, null, h("div", { class: "feedback-overlay", onClick: onClose },
    h("div", {
      class: "feedback-modal",
      ref: dialogRef,
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "feedback-title",
      onClick: (e: Event) => e.stopPropagation(),
    },
      h("div", { class: "feedback-header" },
        h("h2", { id: "feedback-title" }, "Send feedback"),
        h("button", {
          type: "button",
          class: "feedback-close",
          onClick: onClose,
          "aria-label": "Close feedback",
          title: "Close (Esc)",
        }, h(ActionIcon, { name: "close" })),
      ),

      h("div", { class: "feedback-body" },
        h("div", { class: "feedback-kinds", role: "radiogroup", "aria-label": "Kind of feedback" },
          FEEDBACK_KINDS.map((k) =>
            h("label", { key: k.id, class: `feedback-kind${k.id === kind ? " selected" : ""}` },
              h("input", {
                type: "radio",
                name: "feedback-kind",
                value: k.id,
                checked: k.id === kind,
                onChange: () => setKind(k.id),
              }),
              k.label,
            )),
        ),

        h("label", { class: "feedback-field" },
          h("span", { class: "feedback-label" }, "Title"),
          h("input", {
            ref: titleRef,
            type: "text",
            class: "feedback-input",
            value: title,
            maxLength: 200,
            placeholder: kind === "bug" ? "What went wrong, in a line" : "What you want, in a line",
            onInput: (e: Event) => { setTitle((e.target as HTMLInputElement).value); setProblem(null); },
          }),
        ),

        h("label", { class: "feedback-field" },
          h("span", { class: "feedback-label" }, "Details"),
          h("textarea", {
            class: "feedback-input feedback-details",
            rows: 7,
            value: details,
            placeholder: info.prompt,
            onInput: (e: Event) => { setDetails((e.target as HTMLTextAreaElement).value); setProblem(null); },
          }),
        ),

        env.length > 0
          ? h("div", { class: "feedback-env" },
              h("label", { class: "feedback-env-toggle" },
                h("input", {
                  type: "checkbox",
                  checked: includeEnv,
                  onChange: (e: Event) => setIncludeEnv((e.target as HTMLInputElement).checked),
                }),
                "Include version and browser",
              ),
              includeEnv
                ? h("ul", { class: "feedback-env-lines" }, env.map((line) => h("li", { key: line }, line)))
                : null,
            )
          : null,

        h("p", { class: "feedback-note" },
          "Nothing is sent from this page. GitHub or your mail app opens with the text filled in, and you send it there. ",
          "GitHub issues are public: leave out code, paths and secrets.",
        ),

        h("div", { class: "feedback-status", role: "status", "aria-live": "polite" },
          problem
            ? h("span", { class: "feedback-problem" }, problem)
            : sent === "github"
              ? "GitHub opened in a new tab. Submit the issue there."
              : sent === "email"
                ? `Your mail app should open with a message to ${FEEDBACK_EMAIL}. If it did not, copy the text and send it yourself.`
                : null,
          !problem && truncated ? " The text was too long for a link and was cut short: copy it and paste it in." : null,
        ),
      ),

      h("div", { class: "feedback-footer" },
        h(CopyTextButton, {
          text: `${title.trim()}\n\n${feedbackBody(draft)}`,
          class: "feedback-copy",
          label: "Copy the feedback text",
          caption: "Copy text",
        }),
        h("a", {
          class: "feedback-send",
          href: email.url,
          onClick: send("email"),
          title: `Email ${FEEDBACK_EMAIL}`,
        }, "Send by email"),
        h("a", {
          class: "feedback-send feedback-send-primary",
          href: issue.url,
          target: "_blank",
          rel: "noopener noreferrer",
          onClick: send("github"),
          title: `New issue on ${FEEDBACK_REPO}`,
        }, "Open GitHub issue"),
      ),
    ),
  ));
}

/** The Feedback button; owns whether its dialog is open. */
export function Feedback({ version = null }: FeedbackProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);
  useEscapeKey(open, close);

  return h(Fragment, null,
    h("button", {
      ref: buttonRef,
      type: "button",
      class: "bottombar-feedback",
      onClick: () => setOpen(true),
      title: "Send feedback",
      // Stated, because the label drops at phone width (feedback.css).
      "aria-label": "Send feedback",
      "aria-haspopup": "dialog",
    },
      h("svg", {
        width: 14,
        height: 14,
        viewBox: "0 0 16 16",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      }, h("path", { d: "M2.5 3h11v8h-6l-3 2.5V11h-2z" })),
      h("span", { class: "bottombar-feedback-label" }, "Feedback"),
    ),
    open ? h(FeedbackModal, { version, onClose: close }) : null,
  );
}
