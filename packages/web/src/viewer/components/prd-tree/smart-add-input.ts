/**
 * Smart add input — natural language input with debounced proposal generation.
 *
 * Provides a text input field that sends debounced requests to the
 * smart-add-preview API endpoint. Displays loading states, structured
 * proposal previews with hierarchy, and confidence indicators.
 * Includes context selection (scope proposals under an epic/feature),
 * real-time character count, and example prompts for better input.
 * Proposals can be sent to the ProposalEditor for review or accepted directly.
 *
 * The `bar` layout is a single input row (no header, scope or examples) for
 * Plan's capture tile, whose More… opens the full form in the tile's modal.
 * The two are separate instances sharing one draft (`draft`, `images`,
 * `captureCount`). Switching `bar` on an already-mounted instance keeps what
 * has been typed.
 *
 * On a v2 PRD (`layout: "v2"`) there is no LLM breakdown: `rex add` makes one
 * change per text, titled from its first line, with the full text as its
 * description, in the Inbox. The panel says so instead of promising
 * proposals — see {@link V2_COPY}.
 */

import { h, Fragment } from "preact";
import type { ComponentChildren } from "preact";
import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo } from "preact/hooks";
import type { Dispatch, StateUpdater } from "preact/hooks";
import { ProposalEditor, ProposalStats, proposalCounts } from "./proposal-editor.js";
import type { RawProposal } from "./proposal-editor.js";
import { isContainerType, isRootType, itemTypeLabel, itemTypeOf } from "../../external.js";
import { TargetRow, TargetSearch, requestPlacement, type PlacementTarget } from "./change-placement.js";
import { PlanWithSidecarButton } from "../plan-with-sidecar.js";
import { useProductRead } from "../../hooks/index.js";
import type { AreaDetail, PlacementRelation, PlacementStrength, ProductMap } from "../../views/product-model.js";
import { errorMessage } from "../../utils/format.js";
import { errorOrHttpStatus } from "../../utils/response-error.js";
import {
  AttachImageButton,
  AttachmentPreview,
  checkImageFiles,
  imageFilesOf,
  readPendingImage,
  uploadAttachments,
  useImageInputSupport,
  type PendingImage,
} from "./image-attachments.js";

// ── Types ────────────────────────────────────────────────────────────

export interface SmartAddInputProps {
  /** Called when proposals are accepted and PRD should be refreshed. */
  onPrdChanged: () => void;
  /** One input row: hides the header, scope selector and example prompts. */
  bar?: boolean;
  /** Rendered after Generate in the `bar` row (e.g. a "More" toggle). */
  barAction?: ComponentChildren;
  /** The served PRD's layout; v2 captures a change into the Inbox. Defaults to v1. */
  layout?: "v1" | "v2";
  /** Open a change's detail panel; "Amends…" lands there after Add. */
  onOpenChange?: (id: string) => void;
  /**
   * v2: capture a change in this area. The suggested placement and the search
   * offer only its capabilities and the constraints binding it; nothing
   * chosen still lands the change in the Inbox.
   */
  area?: CaptureArea;
  /**
   * The description, held by the caller: two instances given the same draft
   * (Plan's capture tile and its More modal) show one text. Without it the
   * instance keeps its own.
   */
  draft?: string;
  /** Called with the new description; required with `draft`. */
  onDraftChange?: (text: string) => void;
  /** The images waiting to be attached, held by the caller like `draft`. */
  images?: PendingImage[];
  /** Updates `images`; required with it. Takes a value or an updater, like a state setter. */
  onImagesChange?: Dispatch<StateUpdater<PendingImage[]>>;
  /**
   * Counts captures among the instances sharing a draft. When it moves and
   * this instance did not capture, its preview is dropped: the change it
   * shows was added elsewhere.
   */
  captureCount?: number;
  /** Called when this instance adds to the PRD, before `onPrdChanged`; it should move `captureCount`. */
  onCaptured?: () => void;
}

/** The area a capture is limited to, as the area read gives it. */
export type CaptureArea = Pick<AreaDetail, "id" | "slug" | "title" | "capabilities" | "constraints">;

/** The product map a capture in `area` searches: that area and the constraints binding it. */
export function areaSearchMap(area: CaptureArea): ProductMap {
  return {
    // A search map: nothing reads its open-change counts.
    areas: [{ id: area.id, slug: area.slug, title: area.title, capabilities: area.capabilities, openChangeIds: [] }],
    constraints: area.constraints,
  };
}

interface QualityIssue {
  level: string;
  path: string;
  message: string;
}

/**
 * One ranked capability or constraint the change could be placed on, as
 * `completePreviewPlacement` in `server/routes-rex/placement.ts` sends it.
 */
interface PlacementCandidate {
  /** Id of the target; `title` names it when the server could resolve it. */
  target: string;
  type?: "capability" | "constraint";
  relation?: string;
  title?: string;
  displayId?: string;
  score?: number;
  strength?: PlacementStrength;
  reasons?: string[];
  area?: string;
}

/** What a preview card does on Add: leave its change in the Inbox (`target: null`) or place it. */
export interface PlacementChoice {
  target: PlacementTarget | null;
  relation: PlacementRelation;
}

/** A card's outcome on Add; `none` is a change that needs no placement (a task under a change). */
type PlacementEffect = "none" | "inbox" | "place" | "amend";

/**
 * A change `rex add` would create on a v2 PRD, as the preview forwards it.
 *
 * A v2 tree has no levels, so there is nothing to render as an epic/feature/task
 * proposal: every add is one change, landing in the Inbox until it is placed.
 */
export interface PreviewChange {
  id: string;
  type: string;
  title: string;
  /** What the change does and why, drafted for a non-coder by the preview; Accept keeps it. */
  summary?: string;
  /** Ten words or fewer, drafted by the same call when the title runs longer; Accept keeps it. */
  shortTitle?: string;
  /** The full text, when the title had to be cut from it. */
  description?: string;
  needsPlacement?: boolean;
  placement?: { relation: PlacementRelation; tied?: boolean; shortlist: PlacementCandidate[] };
}

type PreviewState = "idle" | "loading" | "done" | "error";

/** Flattened scope option for the context dropdown. */
interface ScopeOption {
  id: string;
  title: string;
  itemType: string;
  depth: number;
}

// ── Constants ────────────────────────────────────────────────────────

/** Minimum input length before allowing submission. */
const MIN_INPUT_LENGTH = 10;

/** Example prompts to guide user input. */
const EXAMPLE_PROMPTS = [
  "Add user authentication with OAuth2 and JWT tokens",
  "Create a settings page with profile editing and notification preferences",
  "Add dark mode support with system preference detection",
  "Implement real-time search with debounced filtering and result highlights",
];

/** The panel's words. v1 generates proposals with an LLM; v2 captures a change. */
interface PanelCopy {
  title: string;
  subtitle: string;
  barPlaceholder: string;
  placeholder: string;
  inputLabel: string;
  wholeProject: string;
  scopeLabel: string;
  moreToGo: string;
  action: string;
  actionLabel: string;
  busy: string;
  loadingText: string;
}

const V1_COPY: PanelCopy = {
  title: "Smart Add",
  subtitle: "Describe what you want to build, then click Generate.",
  barPlaceholder: "Describe what to add to the plan…",
  placeholder: "Describe a feature, improvement, or idea...",
  inputLabel: "Smart add description",
  wholeProject: "Entire project (new epics)",
  scopeLabel: "Scope proposals under an existing epic or feature",
  moreToGo: "more to generate proposals",
  action: "Generate",
  actionLabel: "Generate proposals",
  busy: "Generating...",
  loadingText: "Analyzing description and generating proposals...",
};

// ── Placement choice (v2) ────────────────────────────────────────────

/** A preview candidate as a radio row's target. */
function candidateTarget(c: PlacementCandidate): PlacementTarget {
  return {
    target: c.target,
    ...(c.type ? { type: c.type } : {}),
    title: [c.displayId, c.title ?? c.target].filter(Boolean).join(" "),
    area: c.area ?? "",
    ...(c.strength ? { strength: c.strength } : {}),
    ...(c.reasons ? { reasons: c.reasons } : {}),
  };
}

/**
 * IB8: the top pick is pre-selected only when it is strong and the shortlist
 * is not tied; otherwise the change is left in the Inbox. A runner-up can
 * score strong too and be the wrong home, so anything less is a person's call.
 */
export function defaultPlacementChoice(change: PreviewChange): PlacementChoice {
  const placement = change.placement;
  const relation = placement?.relation ?? "touches";
  const top = placement?.shortlist[0];
  if (!change.needsPlacement || !top || top.strength !== "strong" || placement?.tied) return { target: null, relation };
  return { target: candidateTarget(top), relation };
}

function effectOf(change: PreviewChange, choice: PlacementChoice | undefined): PlacementEffect {
  if (!change.needsPlacement) return "none";
  if (!choice?.target) return "inbox";
  return choice.relation === "amends" ? "amend" : "place";
}

/** The primary button's words for what Add will do. */
export function acceptLabel(changes: PreviewChange[], choices: PlacementChoice[]): string {
  const effects = changes.map((c, i) => effectOf(c, choices[i]));
  const n = changes.length;
  if (n === 1) {
    switch (effects[0]) {
      case "place": return "Add 1 change & place it";
      case "amend": return "Add & amend…";
      case "inbox": return "Add to Inbox";
      default: return "Add 1 change";
    }
  }
  const placed = effects.filter((e) => e === "place").length;
  if (placed) return `Add ${n} changes & place ${placed}`;
  return effects.some((e) => e !== "none") ? `Add ${n} changes to the Inbox` : `Add ${n} changes`;
}

/** What follows Add, in the words of what was chosen; null when nothing needs placing. */
export function nextStepCopy(changes: PreviewChange[], choices: PlacementChoice[]): string | null {
  const effects = changes.map((c, i) => effectOf(c, choices[i]));
  if (effects.every((e) => e === "none")) return null;
  if (changes.length > 1) {
    return "Placed changes skip the Inbox; the rest wait there until placed. Next: add each change's tasks from its detail panel.";
  }
  switch (effects[0]) {
    case "place":
      return `It goes on ${choices[0].target!.title} and skips the Inbox. Next: add its tasks from its detail panel.`;
    case "amend":
      return "It goes to the Inbox, then its detail panel opens at Where it goes with Amends selected, to say what it changes.";
    default:
      return "It waits in the Inbox. Next: place it on the capability it changes, then add its tasks from its detail panel.";
  }
}

async function postJson<T>(url: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(await errorOrHttpStatus(res, fallback));
  }
  return await res.json() as T;
}

const V2_COPY: PanelCopy = {
  title: "Add to Inbox",
  subtitle: "Your text becomes one change in the Inbox: the first line is its title and the full text its description.",
  barPlaceholder: "Describe a change for the Inbox…",
  placeholder: "Describe a change: the first line becomes its title...",
  inputLabel: "Change description",
  wholeProject: "Inbox (new change)",
  scopeLabel: "Add under an existing change",
  moreToGo: "more to preview",
  action: "Preview",
  actionLabel: "Preview the change",
  busy: "Previewing...",
  loadingText: "Preparing the change...",
};

/** A capture in one area: v2's words, naming the area it is placed in. */
function areaCopy(area: CaptureArea): PanelCopy {
  return {
    ...V2_COPY,
    title: `Change in ${area.title}`,
    subtitle: `Your text becomes one change: the first line is its title and the full text its description. Place it on one of ${area.title}'s capabilities or constraints, or leave it in the Inbox.`,
  };
}

/**
 * Fit a one-row field to its text: once the description wraps, the field
 * grows a line at a time, so the wrapped lines keep the field's padding
 * instead of scrolling flush against its border. Rechecked when the text
 * changes and when the field's width does (the tile resizes); a height the
 * stylesheet caps scrolls past that.
 */
export function useAutoGrow(ref: { current: HTMLTextAreaElement | null }, enabled: boolean, text: string): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (!enabled) { el.style.height = ""; return undefined; }
    const fit = () => {
      el.style.height = "auto";
      // scrollHeight holds the text and the padding; the border is the rest of offsetHeight.
      if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return undefined;
    let width = el.clientWidth;
    const resize = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    resize.observe(el);
    return () => resize.disconnect();
  }, [ref, enabled, text]);
}

// ── Component ────────────────────────────────────────────────────────

export function SmartAddInput({ onPrdChanged, bar, barAction, layout, onOpenChange, area, draft, onDraftChange, images: sharedImages, onImagesChange, captureCount, onCaptured }: SmartAddInputProps) {
  const copy = area ? areaCopy(area) : layout === "v2" ? V2_COPY : V1_COPY;
  const [ownInput, setOwnInput] = useState("");
  const shared = draft !== undefined && onDraftChange !== undefined;
  const input = shared ? draft : ownInput;
  const setInput = shared ? onDraftChange : setOwnInput;
  const [state, setState] = useState<PreviewState>("idle");
  const [proposals, setProposals] = useState<RawProposal[]>([]);
  const [changes, setChanges] = useState<PreviewChange[]>([]);
  // One placement choice per previewed change, by index.
  const [choices, setChoices] = useState<PlacementChoice[]>([]);
  const [confidence, setConfidence] = useState(0);
  const [qualityIssues, setQualityIssues] = useState<QualityIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [accepting, setAccepting] = useState(false);

  // v2 only: images attached to the change on Add, offered when the agent's model takes images.
  const imagesSupported = useImageInputSupport(layout === "v2");
  const [ownImages, setOwnImages] = useState<PendingImage[]>([]);
  const imagesShared = sharedImages !== undefined && onImagesChange !== undefined;
  const images = imagesShared ? sharedImages : ownImages;
  const setImages = imagesShared ? onImagesChange : setOwnImages;
  const imageCountRef = useRef(0);
  imageCountRef.current = images.length;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(textareaRef, !!bar, input);

  const addImageFiles = useCallback(async (files: File[]) => {
    const { accepted, problems } = checkImageFiles(files, imageCountRef.current);
    setError(problems.length ? problems.join(" ") : null);
    try {
      const read = await Promise.all(accepted.map(readPendingImage));
      if (read.length) setImages((prev) => [...prev, ...read]);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [setImages]);

  const removeImage = useCallback((key: string) => {
    setImages((prev) => prev.filter((image) => image.key !== key));
  }, [setImages]);

  // Context selection state
  const [scopeOptions, setScopeOptions] = useState<ScopeOption[]>([]);
  const [selectedScope, setSelectedScope] = useState("");
  const [scopeLoaded, setScopeLoaded] = useState(false);

  // Track the latest request to ignore stale responses
  const requestIdRef = useRef(0);

  // Abort controller for cancelling in-flight requests
  const abortRef = useRef<AbortController | null>(null);

  // What the last preview was generated from. A v2 accept re-runs the same
  // request with --accept, so it must replay what was previewed rather than
  // whatever the input and scope hold by the time Add is clicked.
  const previewedRef = useRef<{ text: string; parentId?: string } | null>(null);

  // ── Load scope options (epics & features) ─────────────────────────

  useEffect(() => {
    if (scopeLoaded) return;
    let cancelled = false;

    async function loadScopes() {
      try {
        const res = await fetch("/api/rex/prd");
        if (!res.ok) return;
        const doc = await res.json();
        if (cancelled) return;

        const options: ScopeOption[] = [];
        function walk(items: Array<{ id: string; title: string; type?: string; level?: string; children?: unknown[] }>, depth: number) {
          for (const item of items) {
            const itemType = itemTypeOf(item);
            if (isContainerType(itemType)) {
              options.push({ id: item.id, title: item.title, itemType, depth });
              if (isRootType(itemType) && Array.isArray(item.children)) {
                walk(item.children as typeof items, depth + 1);
              }
            }
          }
        }
        if (Array.isArray(doc.items)) walk(doc.items, 0);
        setScopeOptions(options);
      } catch {
        // Non-critical — scope selection simply stays empty
      } finally {
        if (!cancelled) setScopeLoaded(true);
      }
    }

    loadScopes();
    return () => { cancelled = true; };
  }, [scopeLoaded]);

  // Refresh scope options when PRD changes
  const refreshScopes = useCallback(() => {
    setScopeLoaded(false);
  }, []);

  // Character count derived state
  const charCount = input.length;
  const trimmedLength = input.trim().length;

  // ── Debounced preview ────────────────────────────────────────────

  const triggerPreview = useCallback(async (text: string, reqId: number, parentId?: string, areaId?: string) => {
    // Abort any in-flight request
    if (abortRef.current) {
      abortRef.current.abort();
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setState("loading");
    setError(null);

    try {
      const body: Record<string, string> = { text };
      if (parentId) body.parentId = parentId;
      if (areaId) body.area = areaId;

      const res = await fetch("/api/rex/smart-add-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      // Ignore stale responses
      if (reqId !== requestIdRef.current) return;

      if (!res.ok) {
        throw new Error(await errorOrHttpStatus(res, "Preview failed"));
      }

      const data = await res.json();

      // Ignore stale responses (double-check after await)
      if (reqId !== requestIdRef.current) return;

      setProposals(data.proposals ?? []);
      // A v2 PRD previews changes instead of proposals.
      const previewChanges: PreviewChange[] = data.preview ? (data.changes ?? []) : [];
      setChanges(previewChanges);
      setChoices(previewChanges.map(defaultPlacementChoice));
      setConfidence(data.confidence ?? 0);
      setQualityIssues(data.qualityIssues ?? []);
      setState("done");
    } catch (err) {
      // Ignore abort errors
      if (err instanceof DOMException && err.name === "AbortError") return;
      // Ignore stale responses
      if (reqId !== requestIdRef.current) return;
      setError(String(err));
      setState("error");
    }
  }, []);

  const handleInput = useCallback((text: string) => {
    setInput(text);
  }, [setInput]);

  /** Explicit submit — only way to trigger proposal generation. */
  const handleSubmit = useCallback(() => {
    const text = input.trim();
    if (text.length < MIN_INPUT_LENGTH) return;

    const reqId = ++requestIdRef.current;
    // The bar layout and an area capture hide the scope selector, so a scope
    // picked before switching must not silently apply.
    const parentId = (!bar && !area && selectedScope) || undefined;
    previewedRef.current = { text, ...(parentId ? { parentId } : {}) };
    triggerPreview(text, reqId, parentId, area?.id);
  }, [input, triggerPreview, selectedScope, bar, area]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  // A capture this instance made resets it as it lands; one made by another
  // instance sharing the draft (the tile's modal) resets it here, so a preview
  // left on screen cannot add the same change a second time.
  const capturedHereRef = useRef(false);
  const seenCaptureRef = useRef(captureCount);
  useEffect(() => {
    if (captureCount === seenCaptureRef.current) return;
    seenCaptureRef.current = captureCount;
    if (capturedHereRef.current) {
      capturedHereRef.current = false;
      return;
    }
    abortRef.current?.abort();
    requestIdRef.current++;
    previewedRef.current = null;
    setState("idle");
    setProposals([]);
    setChanges([]);
    setChoices([]);
    setConfidence(0);
    setQualityIssues([]);
    setEditing(false);
    setError(null);
  }, [captureCount]);

  /** A capture landed: tell the caller, and through it every instance sharing the draft. */
  const captured = useCallback(() => {
    if (onCaptured) {
      capturedHereRef.current = true;
      onCaptured();
    }
    onPrdChanged();
  }, [onCaptured, onPrdChanged]);

  // ── Accept proposals ─────────────────────────────────────────────

  const handleAccept = useCallback(async () => {
    if (proposals.length === 0) return;

    setAccepting(true);
    try {
      // Build the payload in the edited-proposals format (all selected).
      // Forward `existingId` from smart-placement so the server nests the new
      // work under the matched epic/feature instead of duplicating it.
      const payload = proposals.map((p) => ({
        epic: {
          title: p.epic.title,
          description: p.epic.description,
          ...(p.epic.existingId ? { existingId: p.epic.existingId } : {}),
        },
        features: p.features.map((f) => ({
          title: f.title,
          ...((f as { summary?: string }).summary ? { summary: (f as { summary?: string }).summary } : {}),
          description: f.description,
          ...(f.existingId ? { existingId: f.existingId } : {}),
          tasks: f.tasks.map((t) => ({
            title: t.title,
            ...((t as { summary?: string }).summary ? { summary: (t as { summary?: string }).summary } : {}),
            description: t.description,
            ...(t.acceptanceCriteria && t.acceptanceCriteria.length > 0
              ? { acceptanceCriteria: t.acceptanceCriteria }
              : {}),
            priority: t.priority,
            tags: t.tags,
            loe: t.loe,
            loeRationale: t.loeRationale,
            loeConfidence: t.loeConfidence,
            selected: true,
          })),
          selected: true,
        })),
        selected: true,
      }));

      const res = await fetch("/api/rex/proposals/accept-edited", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposals: payload }),
      });

      if (!res.ok) {
        throw new Error(await errorOrHttpStatus(res, "Accept failed"));
      }

      // Reset state
      setInput("");
      setProposals([]);
      setConfidence(0);
      setState("idle");
      refreshScopes();
      captured();
    } catch (err) {
      setError(String(err));
    } finally {
      setAccepting(false);
    }
  }, [proposals, captured, refreshScopes, setInput]);

  // ── Accept changes (v2 PRD) ──────────────────────────────────────

  const handleAcceptChanges = useCallback(async () => {
    const previewed = previewedRef.current;
    if (changes.length === 0 || !previewed) return;

    const effects = changes.map((c, i) => effectOf(c, choices[i]));
    setAccepting(true);
    setError(null);
    let created: Array<{ id: string }> = [];
    try {
      if (effects.includes("place")) {
        // A placed change skips the Inbox: each card is added on its own, with
        // `touches` naming its target, so rex's add rule places it in the same write.
        for (const [i, change] of changes.entries()) {
          const target = effects[i] === "place" ? choices[i].target!.target : null;
          try {
            created = [...created, await postJson<{ id: string }>("/api/rex/items", {
              title: change.title,
              ...(change.summary ? { summary: change.summary } : {}),
              ...(change.description ? { description: change.description } : {}),
              ...(target ? { touches: [target] } : {}),
            }, "Add failed")];
          } catch (err) {
            if (!created.length) throw err;
            const message = errorMessage(err);
            throw new Error(`${message} (${created.length} of ${changes.length} changes were added before it failed)`);
          }
        }
      } else {
        // One text is one change: its drafted summary and short title ride along so Accept writes what the preview drafted.
        const summary = changes.length === 1 ? changes[0].summary : undefined;
        const shortTitle = changes.length === 1 ? changes[0].shortTitle : undefined;
        const accepted = await postJson<{ changes?: Array<{ id: string }> }>(
          "/api/rex/smart-add-accept",
          { ...previewed, ...(summary ? { summary } : {}), ...(shortTitle ? { shortTitle } : {}) },
          "Accept failed",
        );
        created = accepted.changes ?? [];
      }

      // The change exists now; images go into its folder. A refusal here leaves
      // the change added without them, which the message says.
      let attachError: string | null = null;
      if (images.length && created.length) {
        try {
          await uploadAttachments(created.map((c) => c.id), images);
        } catch (err) {
          attachError = `The change was added, but its images were not attached: ${errorMessage(err)}`;
        }
      }

      setInput("");
      setImages([]);
      setChanges([]);
      setChoices([]);
      setState("idle");
      previewedRef.current = null;
      if (attachError) setError(attachError);
      refreshScopes();
      captured();

      // Amends…: the change is in the Inbox; its panel opens on the amendment.
      const amend = effects.indexOf("amend");
      const amendId = amend >= 0 ? created[amend]?.id : undefined;
      if (amendId && onOpenChange) {
        requestPlacement(amendId, { relation: "amends", ...(choices[amend].target ? { target: choices[amend].target! } : {}) });
        onOpenChange(amendId);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setAccepting(false);
    }
  }, [changes, choices, images, captured, onOpenChange, refreshScopes, setInput, setImages]);

  // ── Editor callbacks ─────────────────────────────────────────────

  const handleEditorAccepted = useCallback(() => {
    setEditing(false);
    setInput("");
    setProposals([]);
    setConfidence(0);
    setState("idle");
    refreshScopes();
    captured();
  }, [captured, refreshScopes, setInput]);

  // Scope label for display. Read before the editor's early return, so the
  // hooks run in the same order on every render.
  const scopeLabel = useMemo(() => {
    if (!selectedScope) return null;
    const opt = scopeOptions.find((o) => o.id === selectedScope);
    return opt ? `${opt.itemType}: ${opt.title}` : null;
  }, [selectedScope, scopeOptions]);

  // ── Render: Proposal editor mode ─────────────────────────────────

  if (editing && proposals.length > 0) {
    return h(
      "div",
      { class: "smart-add-panel" },
      h(ProposalEditor, {
        proposals,
        onAccepted: handleEditorAccepted,
        onCancel: () => setEditing(false),
      }),
    );
  }

  // ── Render: Input + preview ──────────────────────────────────────

  const { features: featureCount, tasks: taskCount } = proposalCounts(proposals);

  const panelClass = bar ? "smart-add-panel smart-add-panel-bar" : "smart-add-panel";

  return h(
    "div",
    { class: panelClass },

    // Header
    bar
      ? null
      : h("div", { class: "smart-add-header" },
          h("h3", { class: "smart-add-title" }, copy.title),
          h("p", { class: "smart-add-subtitle" }, copy.subtitle),
        ),

    // Context selection dropdown. An area capture adds a change, never a task under one.
    !bar && !area && scopeOptions.length > 0
      ? h("div", { class: "smart-add-scope" },
          h("label", { class: "smart-add-scope-label" }, "Scope"),
          h("select", {
            class: "smart-add-scope-select",
            value: selectedScope,
            onChange: (e: Event) => {
              setSelectedScope((e.target as HTMLSelectElement).value);
            },
            "aria-label": copy.scopeLabel,
          },
            h("option", { value: "" }, copy.wholeProject),
            scopeOptions.map((opt) =>
              h("option", { key: opt.id, value: opt.id },
                `${"  ".repeat(opt.depth)}${itemTypeLabel(opt.itemType)}: ${opt.title}`,
              ),
            ),
          ),
          selectedScope
            ? h("span", { class: "smart-add-scope-active" },
                `Adding under ${scopeLabel}`,
              )
            : null,
        )
      : null,

    // Example prompts (shown when idle and no input)
    !bar && state === "idle" && trimmedLength === 0
      ? h("div", { class: "smart-add-examples" },
          h("span", { class: "smart-add-examples-label" }, "Try something like:"),
          h("div", { class: "smart-add-examples-list" },
            EXAMPLE_PROMPTS.map((example, i) =>
              h("button", {
                key: i,
                type: "button",
                class: "smart-add-example-chip",
                onClick: () => handleInput(example),
                "aria-label": `Use example: ${example}`,
              }, example),
            ),
          ),
        )
      : null,

    // Input area
    h("div", { class: "smart-add-input-area" },
      h("textarea", {
        ref: textareaRef,
        class: "smart-add-textarea",
        value: input,
        placeholder: bar ? copy.barPlaceholder : copy.placeholder,
        onInput: (e: Event) => handleInput((e.target as HTMLTextAreaElement).value),
        onPaste: imagesSupported
          ? (e: ClipboardEvent) => {
              const files = imageFilesOf(e.clipboardData?.items);
              if (!files.length) return;
              e.preventDefault();
              void addImageFiles(files);
            }
          : undefined,
        rows: bar ? 1 : 4,
        "aria-label": copy.inputLabel,
      }),
      // Character count + status indicator
      h("div", { class: "smart-add-input-status" },
        // Character count (always visible when typing)
        charCount > 0
          ? h("span", {
              class: `smart-add-char-count${trimmedLength < MIN_INPUT_LENGTH ? " smart-add-char-count-warn" : ""}`,
            }, `${charCount} chars`)
          : null,
        // Min length hint
        trimmedLength > 0 && trimmedLength < MIN_INPUT_LENGTH
          ? h("span", { class: "smart-add-hint" },
              `${MIN_INPUT_LENGTH - trimmedLength} ${copy.moreToGo}`,
            )
          : null,
        // Loading badge
        state === "loading"
          ? h("span", { class: "smart-add-loading-badge" },
              h("span", { class: "smart-add-spinner", "aria-hidden": "true" }),
              ` ${copy.busy}`,
            )
          : null,
      ),
      // Generate button — sole trigger for proposal generation
      h("button", {
        class: "cmd-btn cmd-btn-primary smart-add-btn-generate",
        type: "button",
        disabled: trimmedLength < MIN_INPUT_LENGTH || state === "loading",
        onClick: handleSubmit,
        "aria-label": copy.actionLabel,
      }, state === "loading" ? copy.busy : copy.action),
      // v2 only: the Plan lens proposes a change set, which a v1 tree has no place for.
      layout === "v2" ? h(PlanWithSidecarButton, { text: input, areaId: area?.id, disabled: state === "loading" }) : null,
      bar ? barAction : null,
      // "+": attach images, when the agent's model takes them (v2 only). Last
      // in the row's DOM so the bar layout's positional rules keep their
      // targets; the stylesheet places it beside the input.
      imagesSupported
        ? h(AttachImageButton, { onFiles: (files: File[]) => void addImageFiles(files), disabled: accepting, count: images.length })
        : null,
    ),

    // Images waiting to be attached, below the entry box.
    imagesSupported
      ? h(AttachmentPreview, { images, onRemove: removeImage, disabled: accepting })
      : null,

    // Loading state with progress
    state === "loading"
      ? h("div", { class: "smart-add-loading", role: "status", "aria-live": "polite" },
          h("div", { class: "smart-add-loading-bar" },
            h("div", { class: "smart-add-loading-bar-fill" }),
          ),
          h("span", { class: "smart-add-loading-text" },
            copy.loadingText,
          ),
        )
      : null,

    // Error display
    error
      ? h("div", { class: "smart-add-error", role: "alert", "aria-live": "assertive" },
          h("span", { class: "smart-add-error-icon" }, "\u26A0"),
          h("span", null, error),
        )
      : null,

    // Results: v2 change preview — one change per description, each with the
    // placement the rules suggest. Accepting creates them in the Inbox.
    state === "done" && changes.length > 0
      ? h(Fragment, null,
          h("div", { class: "smart-add-stats" },
            h("span", { class: "smart-add-stat" },
              h("span", { class: "smart-add-stat-count" }, String(changes.length)),
              ` change${changes.length !== 1 ? "s" : ""}`,
            ),
          ),

          h(area ? AreaChangePreviewList : ChangePreviewList, {
            changes,
            choices,
            area,
            onChoose: (index: number, choice: PlacementChoice) =>
              setChoices((prev) => prev.map((c, i) => (i === index ? choice : c))),
          }),

          (() => {
            const next = nextStepCopy(changes, choices);
            return next ? h("p", { class: "smart-add-preview-desc smart-add-next-step" }, next) : null;
          })(),

          h("div", { class: "smart-add-actions" },
            h("button", {
              class: "cmd-btn cmd-btn-primary smart-add-btn-accept",
              onClick: handleAcceptChanges,
              disabled: accepting,
              type: "button",
            }, accepting ? "Adding..." : acceptLabel(changes, choices)),
          ),
        )
      : null,

    // Results: proposal preview
    state === "done" && proposals.length === 0 && changes.length === 0
      ? h("div", { class: "smart-add-empty" },
          h("p", null, "No proposals generated."),
          h("p", { class: "smart-add-empty-hint" },
            "Try a more detailed description or different phrasing.",
          ),
        )
      : null,

    state === "done" && proposals.length > 0
      ? h(Fragment, null,
          // Confidence bar
          h(ConfidenceBar, { confidence }),

          // Quality issues (if any)
          qualityIssues.length > 0
            ? h("div", { class: "smart-add-quality-issues" },
                h("span", { class: "smart-add-quality-icon" }, "\u26A0"),
                h("span", null, `${qualityIssues.length} quality warning${qualityIssues.length !== 1 ? "s" : ""}`),
              )
            : null,

          // Summary stats
          h(ProposalStats, { epics: proposals.length, features: featureCount, tasks: taskCount }),

          // Proposal hierarchy preview
          h("div", { class: "smart-add-preview" },
            proposals.map((proposal, pi) =>
              h(ProposalPreviewCard, { key: pi, proposal, index: pi }),
            ),
          ),

          // Action buttons
          h("div", { class: "smart-add-actions" },
            h("button", {
              class: "cmd-btn cmd-btn-secondary smart-add-btn-review",
              onClick: () => setEditing(true),
              disabled: accepting,
              type: "button",
            }, "\u270E Review & Edit"),
            h("button", {
              class: "cmd-btn cmd-btn-primary smart-add-btn-accept",
              onClick: handleAccept,
              disabled: accepting,
              type: "button",
            }, accepting
              ? "Accepting..."
              : `Accept All (${proposals.length + featureCount + taskCount} items)`,
            ),
          ),
        )
      : null,
  );
}

// ── Confidence Bar ──────────────────────────────────────────────────

interface ConfidenceBarProps {
  confidence: number;
}

function ConfidenceBar({ confidence }: ConfidenceBarProps) {
  const level =
    confidence >= 80 ? "high" :
    confidence >= 50 ? "medium" :
    "low";

  const label =
    level === "high" ? "High confidence" :
    level === "medium" ? "Moderate confidence" :
    "Low confidence";

  return h(
    "div",
    { class: "smart-add-confidence" },
    h("div", { class: "smart-add-confidence-header" },
      h("span", { class: "smart-add-confidence-label" }, label),
      h("span", { class: `smart-add-confidence-value smart-add-confidence-${level}` },
        `${confidence}%`,
      ),
    ),
    h("div", { class: "smart-add-confidence-track" },
      h("div", {
        class: `smart-add-confidence-fill smart-add-confidence-${level}`,
        style: { width: `${confidence}%` },
        role: "progressbar",
        "aria-valuenow": confidence,
        "aria-valuemin": 0,
        "aria-valuemax": 100,
        "aria-label": `Confidence: ${confidence}%`,
      }),
    ),
  );
}

// ── Change Preview Card (v2 PRD) ────────────────────────────────────

interface ChangePreviewListProps {
  changes: PreviewChange[];
  choices: PlacementChoice[];
  onChoose: (index: number, choice: PlacementChoice) => void;
  /** Set for an area capture; see {@link AreaChangePreviewList}. */
  area?: CaptureArea;
}

/** The previewed changes, with the product map their "Search all" fields share. */
function ChangePreviewList(props: ChangePreviewListProps) {
  const product = useProductRead<ProductMap>("/api/rex/product", (body) => body.map as ProductMap);
  const map = product.state === "ready" ? product.data ?? null : null;
  const mapError = product.state === "error" ? product.message : undefined;
  return h(ChangePreviewCards, { ...props, map, mapError });
}

/** The previewed changes of an area capture: the search covers only that area, so there is no map to read. */
function AreaChangePreviewList(props: ChangePreviewListProps) {
  const map = useMemo(() => (props.area ? areaSearchMap(props.area) : null), [props.area]);
  return h(ChangePreviewCards, { ...props, map });
}

function ChangePreviewCards({ changes, choices, onChoose, area, map, mapError }: ChangePreviewListProps & { map: ProductMap | null; mapError?: string }) {
  return h("div", { class: "smart-add-preview" },
    changes.map((change, ci) =>
      h(ChangePreviewCard, {
        key: change.id ?? ci,
        change,
        name: `smart-add-place-${ci}`,
        choice: choices[ci] ?? defaultPlacementChoice(change),
        onChoose: (choice: PlacementChoice) => onChoose(ci, choice),
        map,
        mapError,
        areaTitle: area?.title,
      }),
    ),
  );
}

interface ChangePreviewCardProps {
  change: PreviewChange;
  /** Radio group name, unique per card. */
  name: string;
  choice: PlacementChoice;
  onChoose: (choice: PlacementChoice) => void;
  map: ProductMap | null;
  mapError?: string;
  /** The area an area capture is limited to; names it in the placement legend. */
  areaTitle?: string;
}

function ChangePreviewCard({ change, name, choice, onChoose, map, mapError, areaTitle }: ChangePreviewCardProps) {
  const shortlist = change.placement?.shortlist ?? [];
  const targets = shortlist.map(candidateTarget);
  const chosen = choice.target;
  const searchPick = chosen && !targets.some((t) => t.target === chosen.target) ? chosen : null;
  const choose = (target: PlacementTarget | null) => onChoose({ ...choice, target });
  const inInbox = !!change.needsPlacement && (!chosen || choice.relation === "amends");

  return h(
    "div",
    { class: "smart-add-preview-card" },

    h("div", { class: "smart-add-preview-epic" },
      h("span", { class: "prd-level-badge prd-level-epic" }, "Change"),
      h("span", { class: "smart-add-preview-title smart-add-preview-title--wrap" }, change.title),
      inInbox ? h("span", { class: "smart-add-preview-count" }, "Inbox") : null,
    ),

    h("div", { class: "smart-add-preview-body" },
      change.summary
        ? h("p", { class: "smart-add-preview-summary" },
            h("span", { class: "smart-add-preview-summary-label" }, "In plain terms: "), change.summary)
        : null,
      change.description
        ? h("p", { class: "smart-add-preview-desc smart-add-preview-full-text" }, change.description)
        : null,
      change.needsPlacement
        ? h("div", { class: "cp-form smart-add-place" },
            h("fieldset", { class: "cp-shortlist" },
              h("legend", { class: "smart-add-preview-desc" }, areaTitle ? `Suggested placement in ${areaTitle}` : "Suggested placement"),
              !shortlist.length
                ? h("div", { class: "cp-shortlist-empty" },
                    areaTitle
                      ? `No placement suggested in ${areaTitle}. Search it, or leave it in the Inbox.`
                      : "No placement suggested. Search, or leave it in the Inbox.")
                : null,
              change.placement?.tied
                ? h("div", { class: "cp-shortlist-warning", role: "note", "data-warning": "tied" },
                    "Tied: the top matches score the same, so their order means nothing.")
                : null,
              targets.map((t) => h(TargetRow, { key: t.target, name, target: t, checked: chosen?.target === t.target, onChoose: choose })),
              searchPick ? h(TargetRow, { key: searchPick.target, name, target: searchPick, checked: true, onChoose: choose }) : null,
              h("label", { class: `cp-target smart-add-place-inbox${chosen ? "" : " is-checked"}`, "data-target": "" },
                h("input", { type: "radio", name, value: "", checked: !chosen, onChange: () => choose(null) }),
                h("span", { class: "cp-target-body" },
                  h("span", { class: "cp-target-head" }, h("span", { class: "cp-target-title" }, "Leave it in the Inbox")),
                  h("span", { class: "cp-target-detail" }, "Place it later from its detail panel or the Inbox."),
                ),
              ),
            ),
            h(TargetSearch, { map, mapError, onChoose: choose }),
            chosen
              ? h("fieldset", { class: "cp-relation" },
                  h("legend", { class: "task-section-label" }, "Relation"),
                  (["touches", "amends"] as const).map((r) =>
                    h("label", { key: r, class: "cp-relation-option" },
                      h("input", { type: "radio", name: `${name}-relation`, value: r, checked: choice.relation === r, onChange: () => onChoose({ ...choice, relation: r }) }),
                      r === "touches" ? "Touches" : "Amends…",
                    ),
                  ),
                )
              : null,
          )
        : null,
    ),
  );
}

// ── Proposal Preview Card ───────────────────────────────────────────

interface ProposalPreviewCardProps {
  proposal: RawProposal;
  index: number;
}

function ProposalPreviewCard({ proposal, index }: ProposalPreviewCardProps) {
  const [expanded, setExpanded] = useState(true);

  const taskCount = proposal.features.reduce((sum, f) => sum + f.tasks.length, 0);

  return h(
    "div",
    { class: "smart-add-preview-card" },

    // Epic header
    h("div", {
      class: "smart-add-preview-epic",
      onClick: () => setExpanded(!expanded),
      role: "button",
      tabIndex: 0,
      "aria-expanded": expanded,
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setExpanded(!expanded);
        }
      },
    },
      h("span", {
        class: `smart-add-preview-expand${expanded ? " open" : ""}`,
        "aria-hidden": "true",
      }, "\u25B6"),
      h("span", { class: "prd-level-badge prd-level-epic" }, "Epic"),
      h("span", { class: "smart-add-preview-title" }, proposal.epic.title),
      h("span", { class: "smart-add-preview-count" },
        `${proposal.features.length}F / ${taskCount}T`,
      ),
    ),

    // Expanded content
    expanded
      ? h("div", { class: "smart-add-preview-body" },
          proposal.epic.description
            ? h("p", { class: "smart-add-preview-desc" }, proposal.epic.description)
            : null,

          proposal.features.map((feature, fi) =>
            h("div", { key: fi, class: "smart-add-preview-feature" },
              h("div", { class: "smart-add-preview-feature-header" },
                h("span", { class: "prd-level-badge prd-level-feature" }, "Feature"),
                h("span", { class: "smart-add-preview-feature-title" }, feature.title),
                feature.description
                  ? h("span", { class: "smart-add-preview-feature-desc" },
                      ` \u2014 ${feature.description}`,
                    )
                  : null,
              ),
              feature.tasks.length > 0
                ? h("div", { class: "smart-add-preview-tasks" },
                    feature.tasks.map((task, ti) =>
                      h("div", { key: ti, class: "smart-add-preview-task" },
                        h("span", { class: "prd-level-badge prd-level-task" }, "Task"),
                        h("span", { class: "smart-add-preview-task-title" }, task.title),
                        task.priority
                          ? h("span", {
                              class: `prd-priority-badge prd-priority-${task.priority}`,
                            }, task.priority)
                          : null,
                        task.acceptanceCriteria && task.acceptanceCriteria.length > 0
                          ? h("span", { class: "smart-add-preview-ac-badge" },
                              `${task.acceptanceCriteria.length} AC`,
                            )
                          : null,
                      ),
                    ),
                  )
                : null,
            ),
          ),
        )
      : null,
  );
}
