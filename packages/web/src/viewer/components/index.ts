/**
 * Dashboard panel components — public barrel.
 *
 * All cross-zone consumers should import from this barrel rather than
 * individual component files. This provides a single stable import surface
 * and makes it possible to split the zone later without auditing individual
 * import paths across consumer layers.
 */

// ── Panel components ─────────────────────────────────────────────────

export { ActiveTasksPanel } from "./active-tasks-panel.js";
export type { ActiveRun } from "./active-tasks-panel.js";
export { DetailPanel } from "./detail-panel.js";
export { LiveTab, PeekLink, jobTarget, runTarget, isCurrentWorktree, liveHref } from "./live-tab.js";
export type { LiveTabProps, PeekLinkProps, PeekTarget } from "./live-tab.js";
export { StartTaskButton } from "./start-task-button.js";
export type { StartTaskButtonProps } from "./start-task-button.js";
export { TaskStartControl } from "./task-start-control.js";
export type { TaskStartControlProps } from "./task-start-control.js";
export { ConfigChangedAccept, acceptedNotice } from "./config-changed-accept.js";
export { SandboxGateOffer, sandboxGateOf, sandboxOffNotice } from "./sandbox-gate-offer.js";
export type { SandboxGate } from "./sandbox-gate-offer.js";
export { PrepareTaskModal } from "./prepare-task-modal.js";
export type { PrepareTaskModalProps } from "./prepare-task-modal.js";
export { ReadyToRun } from "./ready-to-run.js";
export { ImpactFlags, ImpactTags, displayTitle, titleTooltip, sizeCell, useItemImpacts } from "./impact-tags.js";
export { deriveShortTitle, MAX_SHORT_TITLE_WORDS } from "./short-title.js";
export type { ItemImpact, ImpactMap } from "./impact-tags.js";
export type { ReadyToRunProps, ReadyTask, ReadySplit, ReadyGroups, ReadyQueue } from "./ready-to-run.js";
export { AssigneeFilter, AssigneeFilterPending, AssigneePicker, saveAssignee, useAssigneeFilter, usePeople } from "./assignee.js";
export type { AssigneeFilterState, AssigneePickerProps } from "./assignee.js";
export { isMine, pickerChoices, personLabel } from "./assignee-model.js";
export { EstimateChip, TypicalRun, estimateFor, estimateLine, estimateBasis, formatDuration, formatTokens as formatTokenCount, useRunEstimates } from "./run-estimate.js";
export type { RunEstimate, RunEstimates } from "./run-estimate.js";
export type { AssignableRow } from "./assignee-model.js";

// ── Banners ──────────────────────────────────────────────────────────

export { CrashRecoveryBanner } from "./crash-recovery-banner.js";
export {
  DegradationBanner,
  type DegradationBannerProps,
} from "./degradation-banner.js";
export { MemoryWarningBanner } from "./memory-warning.js";

// ── UI primitives ────────────────────────────────────────────────────

export {
  ProjectContext,
  type ProjectContextProps,
} from "./project-context.js";
export { PageTitle } from "./page-title.js";
export {
  CopyLinkButton,
  buildShareableUrl,
  type CopyLinkButtonProps,
} from "./copy-link-button.js";
export { CopyTextButton, type CopyTextButtonProps } from "./copy-text-button.js";
export { ConfigFooter, installRootLabel, identityLine, identityTooltip } from "./config-footer.js";
export type { ConfigFooterProps, ServerIdentity } from "./config-footer.js";
export { ElapsedTime, elapsedUntilNow } from "./elapsed-time.js";
export { ActionIcon } from "./action-icon.js";
export { useEscapeKey } from "./use-escape-key.js";
export type { ActionIconName } from "./action-icon.js";
export { updateFavicon, resetFavicon, FAVICON_PNGS, VIEW_TO_PRODUCT } from "./favicon.js";
export { ThemeToggle, initTheme } from "./theme-toggle.js";
export type { ThemePref } from "./theme-toggle.js";
export { SidebarDensitySelector, initDensity } from "./density-selector.js";
export { NdxLogoPng, ProductLogoPng, BrandedHeader } from "./logos.js";
export { AnalyzeControls } from "./analyze-controls.js";
export { EnrichmentGate } from "./enrichment-gate.js";
export { PollingSuspensionIndicator } from "./polling-suspension-indicator.js";
export { RefreshQueueStatus } from "./refresh-queue-status.js";
export { ActiveOperationsTray } from "./active-operations-tray.js";
export type { ActiveOperationsTrayProps } from "./active-operations-tray.js";
export { GitStatusChip } from "./git-status-chip.js";
export type { GitStatusChipProps } from "./git-status-chip.js";

// ── Status indicators ───────────────────────────────────────────────

export {
  useProjectStatus,
  SvFreshnessIndicator,
  RexCompletionIndicator,
  InboxIndicator,
  openInboxCount,
  inboxCountLabel,
  HenchActivityIndicator,
  INDICATOR_VIEWS,
  LIVE_INDICATOR_VIEWS,
  type ProjectStatus,
  type SourceVisionStatus,
  type RexStatus,
  type HenchStatus,
} from "./status-indicators.js";

// ── Search ──────────────────────────────────────────────────────────

export { SearchFilter } from "./search-filter.js";
export { SearchOverlay, useSearchOverlay } from "./search-overlay.js";

// ── Easter eggs ──────────────────────────────────────────────────────

export {
  NeolithicOverlay,
  useNeolithicOverlay,
  type NeolithicOverlayProps,
} from "./neolithic-overlay.js";
export {
  createTripleClickDetector,
  TRIPLE_CLICK_PROBABILITY,
  type TripleClickDetectorOptions,
} from "./triple-click-detector.js";

// ── Task link ───────────────────────────────────────────────────────

export {
  RexTaskLink,
  type RexTaskLinkProps,
  type TaskRef,
} from "./rex-task-link.js";

// ── Shell: top nav · stage links · bottom bar · settings overlay · commands sheet ──

export { TopNav } from "./top-nav.js";
export type { TopNavProps } from "./top-nav.js";
export { StageLinks } from "./stage-links.js";
export type { StageLinksProps } from "./stage-links.js";
export { TrackerLinkList, TrackerLinksEditor, resetTrackerLabel, useTrackerLabel } from "./tracker-links.js";
export type { TrackerLinksEditorProps } from "./tracker-links.js";
export { SidecarDock, SidecarButton } from "./sidecar-drawer.js";
export type { SidecarDockProps, SidecarDrawerProps, SidecarButtonProps } from "./sidecar-drawer.js";
export { StrengthChip } from "./strength-chip.js";
export type { GuessStrength } from "./strength-chip.js";
export { PlacementPreview, movePreview, placePreview } from "./placement-preview.js";
export type { PreviewModel } from "./placement-preview.js";
export { HubSessionDrawer, formatTokens, snapshotChipLabel } from "./hub-session-drawer.js";
export type { HubSessionDrawerProps } from "./hub-session-drawer.js";
export { PlaceWithSidecarContext, PlaceWithSidecarButton } from "./place-with-sidecar.js";
export { SidecarPlacementContext, createCardDrafts, draftOnTarget, useCardDraft, useCardDrafts } from "./sidecar-placement.js";
export type { CardDrafts, PlacementDraft, SidecarPlacementShare } from "./sidecar-placement.js";
export { TrackerCardForm } from "./tracker-card-form.js";
export type { TrackerCardFormProps } from "./tracker-card-form.js";
export { CreateInTrackerButton, TrackerChip, asTrackerChipRead, useTrackerChips } from "./tracker-chip.js";
export type { TrackerChipRead } from "./tracker-chip.js";
export { ExternalCallBody, ProblemList } from "./sidecar-external-call.js";
export type { ExternalCallEdit, ExternalCallBodyProps } from "./sidecar-external-call.js";
export { ItemEditBody, itemEditDraftOf, itemEditEdits } from "./sidecar-item-edit.js";
export type { ItemEditBodyProps, ItemEditDraft } from "./sidecar-item-edit.js";
export { StatusBody, statusLabel } from "./sidecar-status.js";
export { ChoiceBody, choiceAnswerOf, EMPTY_CHOICE_DRAFT } from "./sidecar-choice.js";
export type { ChoiceBodyProps, ChoiceDraft } from "./sidecar-choice.js";
export { PlanWithSidecarContext, PlanWithSidecarButton, PlanInAreaButton, planFirstTurn, planSurvivesAreaReport } from "./plan-with-sidecar.js";
export type { PlanWithSidecar } from "./plan-with-sidecar.js";
export { DescribeInSidecarContext, DescribeInSidecarButton } from "./describe-in-sidecar.js";
export type { DescribeInSidecar } from "./describe-in-sidecar.js";
export { DiagnoseInSidecarContext, DiagnoseInSidecarButton, RunVerdictChip, isFailedRun, newestRunIds } from "./diagnose-in-sidecar.js";
export { AskInSidecarContext, AskInSidecarButton } from "./ask-in-sidecar.js";
export type { AskInSidecar, AskInSidecarKind } from "./ask-in-sidecar.js";
export { GhostCardsContext, ghostChanges, ghostCountsByTarget } from "./ghost-changes.js";
export type { GhostChange } from "./ghost-changes.js";
export { BottomBar } from "./bottom-bar.js";
export type { BottomBarProps } from "./bottom-bar.js";
export { SettingsOverlay, useSettingsSections, settingsSectionAnchor } from "./settings-overlay.js";
export type { SettingsSection } from "./settings-overlay.js";
export type { SettingsOverlayProps } from "./settings-overlay.js";
export { SettingsFrame } from "./settings-frame.js";
export type { SettingsFrameProps } from "./settings-frame.js";
export { CommandsSheet } from "./commands-sheet.js";
export type { CommandsSheetProps } from "./commands-sheet.js";

// ── Content ─────────────────────────────────────────────────────────

export { Guide } from "./guide.js";
export { GlobalFAQ } from "./faq.js";
export { Feedback } from "./feedback.js";
export type { FeedbackProps } from "./feedback.js";
export { ZoneSlideout } from "./zone-slideout.js";

// ── Constants ───────────────────────────────────────────────────────

export * from "./constants.js";

// ── Geometric decoration primitives ─────────────────────────────────

export {
  DecoConcentricArcs,
  type DecoConcentricArcsProps,
  DecoDotGrid,
  type DecoDotGridProps,
  DecoBorderCircle,
  type DecoBorderCircleProps,
  DecoRuledLines,
  type DecoRuledLinesProps,
  DecoLargeNumeral,
  type DecoLargeNumeralProps,
} from "./decorations.js";
export { WorkspaceSwitcher, buildWorkspaceOptions, workspaceUrl, fmtElapsed } from "./workspace-switcher.js";
export type { WorkspaceSwitcherProps, WorkspaceOption } from "./workspace-switcher.js";
export { WorkspaceWriteStrip, workspaceWriteNotice } from "./workspace-write-strip.js";
export type { WorkspaceWriteStripProps } from "./workspace-write-strip.js";
export { LanguageAnalysisStrip, buildLanguageStripGroups } from "./language-analysis-strip.js";
export type {
  LanguageAnalysisStripProps,
  LanguageAnalysisSummary,
  LanguageStripEntry,
  LanguageStripGroup,
} from "./language-analysis-strip.js";
export { GlossaryLine } from "./glossary-line.js";
export type { GlossaryLineProps } from "./glossary-line.js";
export { PixelIcon } from "./pixel-icons.js";
export type { PixelIconName, PixelIconProps, PixelTileName } from "./pixel-icons.js";
export { AREA_SCAN_LABEL, NEW_AREA_LABEL, AREA_SCAN_POINTER } from "./area-scan-hint.js";
export { InfoTip } from "./info-tip.js";
export type { InfoTipProps } from "./info-tip.js";
export { RepoTrustStrip, buildTrustNotice } from "./repo-trust-strip.js";
export type { RepoTrustStripProps, RepoTrustView, RepoTrustNotice, RepoTrustFindingView } from "./repo-trust-strip.js";
export { RunCommandControl } from "./run-command-control.js";
export { ServerUnavailableNotice, serverUnavailableCopy } from "./server-unavailable.js";
export type { ServerUnavailableNoticeProps, ServerUnavailableCopy } from "./server-unavailable.js";

export { FloatingNotice } from "./floating-notice.js";
