/**
 * PRD view — displays Rex PRD hierarchy with interactive tree.
 *
 * Loads PRD data from /data/prd.json (served by the unified web server)
 * or accepts it via props. Manages task selection, detail panel content,
 * add item form, bulk actions, and merge preview.
 *
 * This component is a thin render shell that composes focused hooks
 * for data fetching, WebSocket updates, CRUD actions, and deep-linking.
 *
 * @see ../hooks/use-prd-data.ts — data fetching, polling, dedup
 * @see ../hooks/use-prd-websocket.ts — WebSocket message pipeline
 * @see ../hooks/use-prd-actions.ts — CRUD mutation handlers
 * @see ../hooks/use-prd-deep-link.ts — deep-link resolution
 * @see ../hooks/use-toast.ts — toast notification state
 */

import { h } from "preact";
import type { VNode } from "preact";
import { ActionIcon, GhostCardsContext } from "../components/index.js";
import { useState, useEffect, useCallback, useMemo, useRef, useContext } from "preact/hooks";
import { PRDTree, ALL_STATUSES } from "../components/prd-tree/index.js";
import { AddItemForm } from "../components/prd-tree/add-item-form.js";
import { TaskDetail } from "../components/prd-tree/task-detail.js";
import type { PRDDetailProps } from "../hooks/index.js";
import { BulkActions } from "../components/prd-tree/bulk-actions.js";
import { MergePreview } from "../components/prd-tree/merge-preview.js";
import { PruneConfirmation } from "../components/prd-tree/prune-confirmation.js";
import { DeleteConfirmation } from "../components/prd-tree/delete-confirmation.js";
import { BrandedHeader, WorkspaceWriteStrip, InfoTip, FloatingNotice } from "../components/index.js";
import { CompletionTimeline } from "../components/prd-tree/completion-timeline.js";
import { TimelineGraph, readPRDArrangement, savePRDArrangement, type PRDArrangement } from "../components/prd-tree/timeline-graph.js";
import type { PRDDocumentData, ItemStatus } from "../components/prd-tree/index.js";
import type { DetailItem, NavigateTo } from "../types.js";
import {
  useToast,
  usePRDData,
  usePRDWebSocket,
  usePRDActions,
  usePRDDeepLink,
  usePersistentFilter,
  useFeatureToggle,
  useFacetState,
  useClaims,
  useProductRead,
  usePrdLayout,
} from "../hooks/index.js";
import { viewLabelFor } from "./view-meta.js";
import { ghostRowsByParent } from "../components/prd-tree/ghost-rows.js";
import { searchTree, collectAllTags, collectAllBranches } from "../components/prd-tree/tree-search.js";
import { FacetFilter } from "../components/prd-tree/facet-filter.js";

export interface PRDViewProps {
  /** Pre-loaded PRD data. If not provided, fetches from /data/prd.json. */
  prdData?: PRDDocumentData | null;
  /** Called when a PRD item is selected, to open the detail panel. */
  onSelectItem?: (detail: DetailItem | null) => void;
  /** Called with rendered TaskDetail content for the detail panel. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onDetailContent?: (content: VNode<any> | null) => void;
  /** When set, auto-select this task on mount (from deep-link URL). */
  initialTaskId?: string | null;
  /** Navigation callback for URL updates. */
  navigateTo?: NavigateTo;
  /** Reports the item selected in the tree (null when none), which the route never carries. */
  onSelectedItemChange?: (id: string | null) => void;
}

/** The ids of changes rex holds for placement, out of `GET /api/rex/changes`. */
export function pickInboxIds(body: Record<string, unknown>): ReadonlySet<string> {
  const rows = body.changes as Array<{ id: string; inbox?: boolean }>;
  return new Set(rows.filter((c) => c.inbox).map((c) => c.id));
}

const NO_INBOX: ReadonlySet<string> = new Set();

export type { PRDArrangement };

/** The detail panel for the selected item: rendered here so usePRDActions imports no component. */
function renderDetail(props: PRDDetailProps) {
  return h(TaskDetail, props);
}

export function PRDView({ prdData, onSelectItem, onDetailContent, initialTaskId, navigateTo, onSelectedItemChange }: PRDViewProps) {
  // ── Arrangement (tree or timeline; remembered per browser) ─────
  const [arrangement, setArrangementState] = useState<PRDArrangement>(readPRDArrangement);
  const setArrangement = useCallback((next: PRDArrangement) => {
    setArrangementState(next);
    savePRDArrangement(next);
  }, []);

  // ── Toast notifications ────────────────────────────────────────
  const { toast, toastType, showToast } = useToast();

  // ── Data fetching & polling ────────────────────────────────────
  const {
    data, setData, loading, error,
    taskUsageById, rollupById, weeklyBudget,
    fetchPRDData, fetchTaskUsage,
  } = usePRDData(prdData);

  // ── Layout: a v2 tree says change, not epic or feature ─────────
  const layout = usePrdLayout();

  // ── Feature toggles ────────────────────────────────────────────
  const showTokenBudget = useFeatureToggle("rex.showTokenBudget", false);

  // ── Sidecar's proposed items as ghost rows (UX5), behind web.sidecar ──
  const proposals = useContext(GhostCardsContext);
  const ghostRows = useMemo(() => ghostRowsByParent(proposals), [proposals]);

  // ── Cross-worktree claims (read-only chips on claimed rows) ─────
  const { claimsById } = useClaims();

  // ── WebSocket real-time updates ────────────────────────────────
  usePRDWebSocket({ setData, fetchPRDData, fetchTaskUsage });

  // ── CRUD actions & UI state ────────────────────────────────────
  const actions = usePRDActions({
    data, setData,
    fetchPRDData, fetchTaskUsage,
    showToast,
    onSelectItem, onDetailContent,
    taskUsageById, weeklyBudget,
    showTokenBudget,
    navigateTo,
    renderDetail,
  });

  // ── Status filter (persists across view switches) ────────────
  const { activeStatuses, setActiveStatuses, hadPersistedSelection } = usePersistentFilter();

  // ── Per-status counts (recursive) for the status filter dropdown ──
  const statusCounts = useMemo(() => {
    const counts = Object.fromEntries(ALL_STATUSES.map((s) => [s, 0])) as Record<ItemStatus, number>;
    if (!data) return counts;
    function walk(items: any[]): void {
      for (const item of items) {
        if (item.status in counts) counts[item.status as ItemStatus]++;
        if (item.children) walk(item.children);
      }
    }
    walk(data.items);
    return counts;
  }, [data]);

  // ── Smart default: on a fresh load, show only pending when any pending
  //    tasks exist; otherwise show everything. Skipped once the user has a
  //    persisted selection so view switches don't clobber their choice. ──
  const smartDefaultAppliedRef = useRef(false);
  useEffect(() => {
    if (smartDefaultAppliedRef.current || hadPersistedSelection || !data) return;
    smartDefaultAppliedRef.current = true;
    setActiveStatuses(
      statusCounts.pending > 0
        ? new Set<ItemStatus>(["pending"])
        : new Set<ItemStatus>(ALL_STATUSES),
    );
  }, [data, hadPersistedSelection, statusCounts, setActiveStatuses]);

  // ── Inline tree search ──────────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Changes rex holds for placement: the tree's Inbox badge and facet. A v1
  // tree or a failed read has none.
  const inboxRead = useProductRead("/api/rex/changes", pickInboxIds);
  const inboxIds = inboxRead.state === "ready" ? inboxRead.data : NO_INBOX;

  // ── Facet filters (tags + status + branch + Inbox, URL-persisted) ────
  const {
    activeTags, searchFacets,
    activeBranch, setActiveBranch,
    setActiveTags,
    clearFacets, hasFacets,
    inboxOnly, setInboxOnly,
  } = useFacetState(inboxIds);

  // Collect all unique tags from the PRD for facet chip rendering
  const availableTags = useMemo(
    () => data ? collectAllTags(data.items) : [],
    [data],
  );

  // Collect all unique branch names for the toolbar branch filter
  const availableBranches = useMemo(
    () => data ? collectAllBranches(data.items) : [],
    [data],
  );

  // Prune stale active tags that no longer exist in the PRD
  useEffect(() => {
    if (activeTags.size === 0) return;
    const tagSet = new Set(availableTags);
    const pruned = new Set<string>();
    for (const tag of activeTags) {
      if (tagSet.has(tag)) pruned.add(tag);
    }
    if (pruned.size !== activeTags.size) {
      setActiveTags(pruned);
    }
  }, [availableTags, activeTags, setActiveTags]);

  const searchResult = useMemo(
    () => data ? searchTree(data.items, searchQuery, searchFacets) : null,
    [data, searchQuery, searchFacets],
  );

  // Keyboard shortcut: Ctrl+F / Cmd+F to focus the search input
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "f") {
        // Only intercept while the tree, and so its search box, is shown; the
        // timeline has no search, so the browser's own find stays available.
        if (!data || arrangement !== "tree" || !searchInputRef.current) return;
        e.preventDefault();
        searchInputRef.current.focus();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [data, arrangement]);

  // Clear search and facets on Escape when input is focused
  const handleSearchKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === "Escape") {
      setSearchQuery("");
      clearFacets();
      (e.target as HTMLInputElement).blur();
    }
  }, [clearFacets]);

  // ── Selected item, reported for Sidecar ────────────────────────
  const { selectedItemId } = actions;
  useEffect(() => {
    onSelectedItemChange?.(selectedItemId);
    return () => onSelectedItemChange?.(null);
  }, [selectedItemId, onSelectedItemChange]);

  // ── Deep-link resolution ───────────────────────────────────────
  const { deepLinkError, setDeepLinkError, highlightedTaskId, deepLinkExpandIds } =
    usePRDDeepLink({
      initialTaskId, loading, data,
      onSelectItem: actions.handleSelectItem,
    });

  // ── Detail panel sync ──────────────────────────────────────────
  // Keep the detail panel content in sync when selection or data changes.
  useEffect(() => {
    actions.syncDetailContent();
  }, [actions.syncDetailContent]);

  // ── Click-outside to clear bulk selection ─────────────────────
  // Clicks outside the `.prd-tree` container and the `.rex-bulk-bar`
  // deselect all items.
  useEffect(() => {
    if (actions.bulkSelectedIds.size === 0) return;

    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.closest(".prd-tree") ||
        target.closest(".rex-bulk-bar") ||
        target.closest(".merge-preview")
      ) {
        return;
      }
      actions.clearBulkSelection();
    };

    document.addEventListener("click", handler, true);
    return () => document.removeEventListener("click", handler, true);
  }, [actions.bulkSelectedIds.size, actions.clearBulkSelection]);

  // ── Render ─────────────────────────────────────────────────────

  if (loading) {
    return h("div", { class: "loading" }, "Loading PRD...");
  }

  if (error) {
    return h("div", { class: "prd-empty" },
      h("p", null, error),
    );
  }

  if (!data) {
    return h("div", { class: "prd-empty" },
      h("p", null, "No PRD data available."),
    );
  }

  // Item actions: in the tree's controls row, or beside the switch on the timeline,
  // so Add, Prune and the PRD Graph stay in reach in either arrangement.
  const itemActions = h("div", { class: "prd-filter-actions" },
    h("button", {
      class: `prd-search-action${actions.activeTab === "add" ? " active" : ""}`,
      onClick: () => { actions.setActiveTab(actions.activeTab === "add" ? null : "add"); actions.setAddParentId(null); },
      title: "Add item",
      "aria-label": "Add a new item to the PRD",
    }, "+"),
    h("button", {
      class: `prd-search-action${actions.activeTab === "prune" ? " active" : ""}`,
      onClick: () => { actions.setActiveTab(actions.activeTab === "prune" ? null : "prune"); },
      title: "Prune completed",
      "aria-label": "Remove completed subtrees",
    }, "\u2702"),
    navigateTo
      ? h("button", {
          class: "prd-search-action",
          onClick: () => navigateTo("merge-graph"),
          title: "PRD Graph \u2014 view PRD/merge linkage",
          "aria-label": "Open PRD graph",
        }, "\u29c9")
      : null,
  );

  return h(
    "div",
    { class: "prd-view" },

    // Branded header
    h("div", { class: "view-header" },
      h(BrandedHeader, { product: "rex", title: "Rex", class: "branded-header-rex" }),
      h("h2", { class: "section-header" }, viewLabelFor("prd", layout)),
    ),

    // Which tree an edit here lands in — shown only off the anchor.
    h(WorkspaceWriteStrip, null),

    // Deep-link error banner
    deepLinkError
      ? h("div", { class: "prd-deep-link-error", role: "alert" },
          h("span", null, deepLinkError),
          h("button", {
            class: "prd-deep-link-error-dismiss",
            onClick: () => setDeepLinkError(null),
            "aria-label": "Dismiss",
          }, h(ActionIcon, { name: "close" })),
        )
      : null,

    // Active panel
    actions.activeTab === "add"
      ? h(AddItemForm, {
          allItems: data.items,
          onSubmit: actions.handleAddItem,
          onCancel: () => { actions.setActiveTab(null); actions.setAddParentId(null); },
          defaultParentId: actions.addParentId,
        })
      : null,

    // Merge preview panel
    actions.activeTab === "merge" && actions.selectedItems.length >= 2
      ? h(MergePreview, {
          selectedItems: actions.selectedItems,
          onMergeComplete: actions.handleMergeComplete,
          onCancel: () => actions.setActiveTab(null),
        })
      : null,

    // Prune confirmation panel
    actions.activeTab === "prune"
      ? h(PruneConfirmation, {
          onPruneComplete: actions.handlePruneComplete,
          onCancel: () => actions.setActiveTab(null),
        })
      : null,

    // Arrangement switch: the tree, or the same items along a time axis. The
    // timeline has no search or filters (they narrow the tree), but keeps the
    // item actions here.
    h("div", { class: "prd-layout-bar" },
      arrangement === "timeline" ? itemActions : null,
      h("div", { class: "prd-layout-toggle", role: "group", "aria-label": "PRD layout" },
        (["tree", "timeline"] as const).map((a) =>
          h("button", {
            key: a,
            type: "button",
            class: `prd-layout-btn${arrangement === a ? " active" : ""}`,
            "aria-pressed": String(arrangement === a),
            onClick: () => setArrangement(a),
          }, a === "tree" ? "Tree" : "Timeline"),
        ),
      ),
    ),

    arrangement === "timeline"
      ? h(TimelineGraph, {
          items: data.items,
          onSelectItem: actions.handleSelectItem,
          onShowTree: () => setArrangement("tree"),
        })
      : null,

    // PRD tree — starts fully collapsed; the user expands what they need.
    arrangement === "timeline" ? null : h(PRDTree, {
      key: "prd",
      document: data,
      claimsById,
      taskUsageById,
      rollupById,
      weeklyBudget,
      showTokenBudget,
      defaultExpandDepth: 0,
      onSelectItem: actions.handleSelectItem,
      selectedItemId: actions.selectedItemId,
      bulkSelectedIds: actions.bulkSelectedIds,
      onBulkSelect: actions.handleBulkSelect,
      onInlineAddSubmit: actions.handleInlineAddItem,
      highlightedItemId: highlightedTaskId,
      deepLinkExpandIds,
      onRemoveItem: actions.handleRemoveItemFromTree,
      onUpdateItem: actions.handleItemUpdate,
      deletingItemId: actions.deletingItemId,
      activeStatuses,
      searchQuery: searchQuery || undefined,
      searchVisibleIds: searchResult?.visibleIds,
      searchMatchIds: searchResult?.matchIds,
      availableBranches,
      activeBranch,
      onBranchChange: setActiveBranch,
      inboxIds,
      ghostRows,
      titleInfo: layout === "v2"
        ? h("span", { class: "prd-title-tips" },
            h(InfoTip, { term: "Change" }),
            h(InfoTip, { term: "Task" }),
            h(InfoTip, { term: "Subtask" }),
            h(InfoTip, { term: "Inbox" }),
            h(InfoTip, { term: "Runs as one task" }),
          )
        : h(InfoTip, { term: "epic / feature / task" }),
      // Search, facets and item actions — one wrapping row beneath the summary.
      controls: h("div", { class: "prd-filter-bar" },
        h("div", { class: "prd-search-row" },
          h("input", {
            ref: searchInputRef,
            class: "prd-search-input",
            type: "search",
            placeholder: layout === "v2" ? "Search changes\u2026 (Ctrl+F)" : "Search tasks\u2026 (Ctrl+F)",
            value: searchQuery,
            "aria-label": "Search PRD tree",
            onInput: (e: Event) => setSearchQuery((e.target as HTMLInputElement).value),
            onKeyDown: handleSearchKeyDown,
          }),
          (searchQuery || hasFacets) && searchResult
            ? h("span", { class: "prd-search-count", "aria-live": "polite" },
                `${searchResult.matchCount} match${searchResult.matchCount !== 1 ? "es" : ""}`,
              )
            : null,
          searchQuery || hasFacets
            ? h("button", {
                class: "prd-search-clear",
                onClick: () => { setSearchQuery(""); clearFacets(); searchInputRef.current?.focus(); },
                "aria-label": "Clear search and facets",
                title: "Clear search and facets",
              }, h(ActionIcon, { name: "close" }))
            : null,
        ),
        // Facet filter chips (tags for search, statuses for tree visibility)
        h(FacetFilter, {
          availableTags,
          activeTags,
          activeStatuses,
          statusCounts,
          onTagsChange: setActiveTags,
          onStatusesChange: setActiveStatuses,
          inboxOnly,
          inboxCount: inboxIds.size,
          onInboxOnlyChange: setInboxOnly,
          onClearAll: () => { clearFacets(); setActiveStatuses(new Set(ALL_STATUSES)); },
        }),
        // Item actions, last so they wrap together on a narrow screen
        itemActions,
      ),
    }),

    // Bulk actions bar (floating at bottom)
    h(BulkActions, {
      selectedIds: actions.bulkSelectedIds,
      onClearSelection: () => { actions.clearBulkSelection(); actions.setActiveTab(null); },
      onActionComplete: fetchPRDData,
      onMerge: actions.handleOpenMerge,
    }),

    // Completion timeline — the timeline arrangement already shows the same completions.
    arrangement === "timeline" ? null : h(CompletionTimeline, { items: data.items }),

    // Toast notification (success = green, error = red)
    toast
      ? h(FloatingNotice, null, h("div", {
          class: `rex-toast${toastType === "error" ? " rex-toast-error" : ""}`,
          role: toastType === "error" ? "alert" : "status",
          "aria-live": toastType === "error" ? "assertive" : "polite",
        }, toast))
      : null,

    // Delete confirmation modal
    actions.deleteTarget
      ? h(DeleteConfirmation, {
          item: actions.deleteTarget,
          onConfirm: actions.handleConfirmDelete,
          onCancel: () => actions.setDeleteTarget(null),
        })
      : null,
  );
}
