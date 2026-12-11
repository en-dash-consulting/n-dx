/**
 * Plan's area control: one split button that fills the product map.
 *
 * The main part scans the code and suggests areas (rex's rules, built on the
 * sourcevision analysis when there is one). What happens next is the server's
 * to say, from `rex.areaScan`: `propose` answers with the areas and this
 * control lists them for review, adding only the ones left ticked; `write`
 * answers having added them. The caret's menu holds "New area", a short form
 * for one area typed by hand, with the Sidecar on hand to help word it.
 *
 * Nothing here refreshes the map: both writes broadcast `rex:prd-changed`,
 * which the product reads already follow.
 *
 * @module viewer/views/plan-area-scan
 */

import { h } from "preact";
import { useCallback, useContext, useEffect, useRef, useState } from "preact/hooks";
import { ActionIcon, AREA_SCAN_LABEL, InfoTip, NEW_AREA_LABEL, PlanWithSidecarContext } from "../components/index.js";
import { errorOrHttpStatus } from "../utils/response-error.js";
import { plural } from "../utils/format.js";
import type { AddAreasRequest, AddAreasResult, AreaScan, AreaScanOutcome, LookalikeArea, ScannedArea } from "./area-scan-model.js";

/** What the Sidecar is asked when it is opened from the New area form. */
export function newAreaSidecarPrompt(title: string, summary: string): string {
  const named = title.trim() ? ` I am calling it "${title.trim()}".` : "";
  const described = summary.trim() ? ` My summary so far: ${summary.trim()}` : "";
  return (
    "I want to add a new area to the product map so my Inbox changes have somewhere to go." +
    named +
    described +
    " Look at the code and the areas the map already has, then suggest a short name and a one-paragraph summary for it. Do not propose changes."
  );
}

/** Where a scanned area came from, in a few words. */
export function scannedAreaOrigin(area: ScannedArea): string {
  const files = area.files > 0 ? `, ${plural(area.files, "source file", "source files")}` : "";
  switch (area.source) {
    case "sourcevision-area":
      return `SourceVision area ${area.evidence}${files}`;
    case "sourcevision-zone":
      return `SourceVision zone ${area.evidence}${files}`;
    case "folder":
      return `Folder ${area.evidence}${files}`;
    default:
      return "The whole project";
  }
}

/** What the scan read, as the end of "Found 3 areas …". */
function scanBasis(scan: AreaScan): string {
  if (scan.basis === "analysis") return "from the SourceVision analysis";
  return scan.analysisPresent
    ? "from the folders, because no zone in the SourceVision analysis has enough source files to be an area"
    : "from the folders, because no SourceVision analysis was found. Run an analysis first for better areas";
}

/** What a finished scan found, for the status line. */
export function scanSummary(scan: AreaScan): string {
  const more = scan.more > 0 ? ` ${scan.more} more left for a later scan page.` : "";
  const lookalikes = scan.lookalikes.length > 0
    ? ` ${plural(scan.lookalikes.length, "more looks", "more look")} like an area already on the map.`
    : "";
  if (scan.areas.length === 0) {
    if (lookalikes) return `Found no new areas ${scanBasis(scan)}.${lookalikes}${more}`;
    return scan.skipped.length > 0
      ? `The map already has every area the code shows (${plural(scan.skipped.length, "match", "matches")}).`
      : "The scan found no areas to add.";
  }
  const skipped = scan.skipped.length > 0 ? ` ${plural(scan.skipped.length, "area", "areas")} already on the map left out.` : "";
  return `Found ${plural(scan.areas.length, "area", "areas")} ${scanBasis(scan)}.${skipped}${lookalikes}${more}`;
}

/** The look-alikes by name, for a scan that added areas without a review to list them in. */
export function lookalikeNote(lookalikes: readonly LookalikeArea[]): string {
  if (lookalikes.length === 0) return "";
  const named = lookalikes.map((a) => `${a.title} (like ${a.resembles})`).join(", ");
  return ` Left out because the map has a similar area: ${named}. Add any that is a different part with ${NEW_AREA_LABEL}.`;
}

async function requestJson<T>(url: string, options: RequestInit, fallback: string): Promise<T> {
  const res = await fetch(url, options);
  if (!res.ok) throw new Error(await errorOrHttpStatus(res, fallback));
  return (await res.json()) as T;
}

type Status = { text: string; error: boolean } | null;

function addedNote(added: AddAreasResult["added"]): string {
  return `Added ${plural(added.length, "area", "areas")}: ${added.map((a) => a.title).join(", ")}. Each has a starting capability to place changes on.`;
}

/** The ticks an operator changed during one review, by area title. Kept across its pages. */
type ReviewChoices = ReadonlyMap<string, boolean>;
const NO_CHOICES: ReviewChoices = new Map();

/**
 * One page of a scan's proposals, each with a tick; only the ticked ones are
 * added. The ticks the operator changed live in the parent, so paging away and
 * back shows them as they were left.
 */
function ScanReview({ scan, offset, busy, choices, onChoose, onPage, onAdd, onCancel }: {
  scan: AreaScan;
  offset: number;
  busy: boolean;
  choices: ReviewChoices;
  onChoose: (title: string, ticked: boolean) => void;
  onPage: (offset: number) => void;
  onAdd: (areas: ScannedArea[]) => void;
  onCancel: () => void;
}) {
  const rows: (ScannedArea & { resembles?: string })[] = [...scan.areas, ...scan.lookalikes];
  // New areas start ticked. A look-alike starts unticked: the match with the map is a guess the operator settles.
  const ticked = (area: { title: string; resembles?: string }) => choices.get(area.title) ?? !area.resembles;
  const kept = rows.filter(ticked);
  const nextOffset = scan.nextOffset;
  const guide = scan.lookalikes.length > 0
    ? "Untick any you do not want, and tick a look-alike that is a different part."
    : "Untick any you do not want.";
  return h("div", { class: "area-scan-panel", role: "group", "aria-label": "Areas the scan suggests" },
    h("p", { class: "area-scan-panel-lead" }, `${scanSummary(scan)} ${guide} Nothing is added until you confirm.`),
    h("ul", { class: "area-scan-list" },
      rows.map((area) =>
        h("li", { key: area.title, class: `area-scan-row${area.resembles ? " area-scan-row--lookalike" : ""}` },
          h("label", { class: "area-scan-pick" },
            h("input", { type: "checkbox", checked: ticked(area), disabled: busy, onChange: () => onChoose(area.title, !ticked(area)) }),
            h("span", { class: "area-scan-text" },
              h("span", { class: "area-scan-title" }, area.title),
              h("span", { class: "area-scan-summary" }, area.summary),
              area.resembles
                ? h("span", { class: "area-scan-resembles" }, `Looks like ${area.resembles}, which is already on the map.`)
                : null,
              h("span", { class: "area-scan-origin" }, scannedAreaOrigin(area)),
            ),
          ),
        )),
    ),
    h("div", { class: "area-scan-actions" },
      h("button", { type: "button", class: "prep-btn prep-btn-primary", disabled: busy || kept.length === 0, onClick: () => onAdd(kept) },
        busy ? "Adding…" : `Add ${plural(kept.length, "area", "areas")}`),
      h("button", { type: "button", class: "prep-btn", disabled: busy, onClick: onCancel }, "Cancel"),
      offset > 0
        ? h("button", { type: "button", class: "prep-btn", disabled: busy, onClick: () => onPage(0) }, "First page")
        : null,
      nextOffset !== undefined
        ? h("button", { type: "button", class: "prep-btn", disabled: busy, onClick: () => onPage(nextOffset) }, "Next page")
        : null,
    ),
  );
}

/** One area typed by hand. */
function NewAreaForm({ busy, onAdd, onCancel }: {
  busy: boolean;
  onAdd: (title: string, summary: string) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);
  const sidecar = useContext(PlanWithSidecarContext);
  useEffect(() => { titleRef.current?.focus(); }, []);
  return h("form", {
    class: "area-scan-panel",
    "aria-label": NEW_AREA_LABEL,
    onSubmit: (e: Event) => {
      e.preventDefault();
      if (title.trim()) onAdd(title, summary);
    },
  },
    h("p", { class: "area-scan-panel-lead" }, "An area is a part of the product that work is placed in. It starts with one capability, so you can place changes on it straight away."),
    h("label", { class: "area-scan-field" },
      h("span", { class: "area-scan-field-label" }, "Name"),
      h("input", {
        ref: titleRef,
        type: "text",
        class: "area-scan-input",
        value: title,
        maxLength: 120,
        required: true,
        disabled: busy,
        placeholder: "Checkout",
        onInput: (e: Event) => setTitle((e.currentTarget as HTMLInputElement).value),
      }),
    ),
    h("label", { class: "area-scan-field" },
      h("span", { class: "area-scan-field-label" }, "Summary (optional)"),
      h("textarea", {
        class: "area-scan-input",
        rows: 2,
        value: summary,
        maxLength: 2000,
        disabled: busy,
        placeholder: "What this part of the product covers.",
        onInput: (e: Event) => setSummary((e.currentTarget as HTMLTextAreaElement).value),
      }),
    ),
    h("div", { class: "area-scan-actions" },
      h("button", { type: "submit", class: "prep-btn prep-btn-primary", disabled: busy || !title.trim() }, busy ? "Adding…" : "Add area"),
      sidecar
        ? h("button", {
            type: "button",
            class: "prep-btn area-scan-sidecar",
            disabled: busy,
            title: "Ask the Sidecar to suggest a name and summary",
            onClick: () => sidecar.plan(newAreaSidecarPrompt(title, summary)),
          }, "Get help in Sidecar")
        : null,
      h("button", { type: "button", class: "prep-btn", disabled: busy, onClick: onCancel }, "Cancel"),
    ),
  );
}

export function AreaScanControls() {
  const [phase, setPhase] = useState<"idle" | "scanning" | "adding">("idle");
  const [menuOpen, setMenuOpen] = useState(false);
  const [review, setReview] = useState<{ scan: AreaScan; offset: number } | null>(null);
  const [choices, setChoices] = useState<ReviewChoices>(NO_CHOICES);
  const [reviewAvailable, setReviewAvailable] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLButtonElement>(null);
  const busy = phase !== "idle";

  // The menu closes on Escape (returning focus to the caret) and on a click outside it.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setMenuOpen(false); caretRef.current?.focus(); }
    };
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [menuOpen]);

  // A review ends with its choices: the next one starts from the defaults.
  const closeReview = useCallback(() => {
    setReview(null);
    setChoices(NO_CHOICES);
  }, []);

  // With an offset this pages the review that is open, which keeps its choices; without one it is a fresh scan.
  const scan = useCallback(async (offset?: number) => {
    setPhase("scanning");
    setStatus(null);
    if (offset === undefined) closeReview();
    setFormOpen(false);
    try {
      const path = "/api/rex/product/areas/scan";
      const outcome = await requestJson<AreaScanOutcome>(
        offset === undefined ? path : `${path}?offset=${offset}`,
        { method: offset === undefined ? "POST" : "GET" },
        "The scan failed",
      );
      const { scan: found } = outcome;
      const moreNote = found.more > 0 ? ` ${found.more} more left for a later scan page.` : "";
      if (offset === undefined) setReviewAvailable(outcome.mode === "write" && found.nextOffset !== undefined);
      const reviewable = outcome.added.length === 0 && outcome.mode === "propose" && found.areas.length + found.lookalikes.length > 0;
      if (reviewable) setReview({ scan: found, offset: offset ?? 0 });
      else closeReview();
      if (outcome.added.length > 0) setStatus({ text: addedNote(outcome.added) + lookalikeNote(found.lookalikes) + moreNote, error: false });
      else if (!reviewable) setStatus({ text: scanSummary(found) + (outcome.mode === "write" ? lookalikeNote(found.lookalikes) : ""), error: false });
    } catch (err) {
      setStatus({ text: `${err instanceof Error ? err.message : String(err)}. The product map was not changed.`, error: true });
    } finally {
      setPhase("idle");
    }
  }, [closeReview]);

  const add = useCallback(async (request: AddAreasRequest): Promise<void> => {
    setPhase("adding");
    setStatus(null);
    try {
      const result = await requestJson<AddAreasResult>("/api/rex/product/areas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      }, "Could not add the area");
      closeReview();
      setFormOpen(false);
      setStatus(result.added.length > 0
        ? { text: addedNote(result.added), error: false }
        : { text: "Nothing was added: the map already has those areas.", error: false });
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : String(err), error: true });
    } finally {
      setPhase("idle");
    }
  }, [closeReview]);

  return h("div", { class: "area-scan", ref: rootRef },
    h("div", { class: "area-scan-bar" },
      h(InfoTip, { term: "area scan", label: AREA_SCAN_LABEL }),
      h("div", { class: "analyze-split" },
        h("button", {
          type: "button",
          class: "analyze-main area-scan-main",
          onClick: () => void scan(),
          disabled: busy,
          "aria-busy": phase === "scanning",
        },
          phase === "scanning"
            ? h("span", { class: "cmd-inline-spinner", "aria-hidden": "true" })
            : h(ActionIcon, { name: "refresh" }),
          phase === "scanning" ? "Scanning the code…" : AREA_SCAN_LABEL,
        ),
        h("button", {
          ref: caretRef,
          type: "button",
          class: "analyze-caret",
          onClick: () => setMenuOpen((v) => !v),
          disabled: busy,
          "aria-haspopup": "menu",
          "aria-expanded": String(menuOpen),
          "aria-label": "More ways to add areas",
        }, h(ActionIcon, { name: "chevron-down" })),
      ),
      menuOpen
        ? h("div", { class: "analyze-menu area-scan-menu", role: "menu", "aria-label": "Ways to add areas" },
            h("button", {
              type: "button",
              role: "menuitem",
              class: "analyze-menu-item",
              onClick: () => { setMenuOpen(false); closeReview(); setStatus(null); setFormOpen(true); },
            },
              h("span", { class: "analyze-menu-title" }, NEW_AREA_LABEL),
              h("span", { class: "analyze-menu-desc" }, "Add one area by hand, so you can place your items in it."),
            ),
          )
        : null,
    ),
    h("span", { role: "status", "aria-live": "polite", class: "area-scan-status-slot" },
      status && !status.error ? h("span", { class: "area-scan-status" }, status.text) : null),
    status?.error ? h("span", { class: "area-scan-status area-scan-status--err", role: "alert" }, status.text) : null,
    reviewAvailable && !review
      ? h("button", { type: "button", class: "prep-btn", disabled: busy, onClick: () => void scan(0) }, "Review remaining areas")
      : null,
    review
      ? h(ScanReview, {
          scan: review.scan,
          offset: review.offset,
          busy,
          choices,
          onChoose: (title, ticked) => setChoices((prev) => new Map(prev).set(title, ticked)),
          onPage: (offset) => void scan(offset),
          onAdd: (areas) => void add({ source: "scan", areas: areas.map((a) => ({ title: a.title, summary: a.summary })) }),
          onCancel: closeReview,
        })
      : null,
    formOpen
      ? h(NewAreaForm, {
          busy: phase === "adding",
          onAdd: (title, summary) => void add({ source: "manual", areas: [{ title, ...(summary.trim() ? { summary } : {}) }] }),
          onCancel: () => setFormOpen(false),
        })
      : null,
  );
}
