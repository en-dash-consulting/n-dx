/**
 * Shared utilities for the web package.
 *
 * Framework-agnostic modules used by both the viewer and server layers.
 * Each module has zero external dependencies — integration with Preact
 * or other frameworks is handled by the consumer.
 */

export { DATA_FILES, ALL_DATA_FILES, SUPPLEMENTARY_FILES } from "./data-files.js";
export type { ViewId } from "./view-id.js";
export type { FeatureToggle, FeaturesResponse } from "./features.js";
export { PROJECT_LANGUAGES, isProjectLanguage } from "./project-languages.js";
export type { ProjectLanguage } from "./project-languages.js";
export { isRecord } from "./is-record.js";
export type { ViewerScope, SourcevisionScopeViewId } from "./view-routing.js";
export {
  HUB_PATH,
  HUB_SESSION_PATH,
  HUB_SIDECAR_API_PREFIX,
  HUB_SESSION_ROUTES,
  HUB_SESSION_CLOSE_MESSAGE,
  HUB_SIDECAR_HOST_LOCK_SEGMENTS,
  hubSessionUpstreamPath,
  PROJECT_PATH_PREFIX,
  WORKSPACE_PATH_PREFIX,
  detectBasePath,
  detectViewerBasePath,
  isHubChooserPath,
  projectIdFromBasePath,
  safeDecodeSegment,
  workspaceKeyFromBasePath,
  stripWorkspaceSlot,
  withBasePath,
  stripBasePath,
  webSocketUrl,
} from "./base-path.js";
export { isLoopbackHostOnPort, isLoopbackOriginOnPort, loopbackOrigin } from "./origin.js";
export { OAUTH_CALLBACK_PATH, formatSignInState, parseSignInState } from "./oauth-callback.js";
export type { SignInState } from "./oauth-callback.js";
export { PAGE_CSP, SAME_ORIGIN_FRAME_PAGE_CSP, STRICT_CSP, applySameOriginFramePolicy, applySecurityHeaders, applyStrictContentPolicy } from "./response-headers.js";
export type { HeaderSink } from "./response-headers.js";
export {
  V1_LEVELS,
  PRODUCT_TYPES,
  CHANGE_TYPES,
  ITEM_TYPES,
  TYPE_PARENTS,
  CHILD_TYPE,
  ITEM_TYPE_LABELS,
  ITEM_TYPE_PLURAL,
  ITEM_TYPE_EMOJI,
  ADDABLE_TYPES,
  CRITERIA_LABEL,
  canAddChildType,
  isItemType,
  isProductType,
  itemTypeOf,
  levelOf,
  isRootType,
  isWorkItemType,
  isContainerType,
  childTypeOf,
  childCarriesPriority,
  parentTypesOf,
  isValidParentType,
  itemTypeLabel,
  itemTypePlural,
  itemTypeEmoji,
  criteriaLabel,
} from "./item-type.js";
export type { ItemType, ItemTypeCarrier, V1Level, ProductType, ChangeType } from "./item-type.js";
export { FEATURE_DISABLED_HEADER, HUB_ADMISSION_HEADER, MAX_HEADER_QUEUE_ENTRIES, formatHubAdmissionHeader, parseHubAdmissionHeader } from "./hub-admission.js";
export type { HubAdmissionHeader, HubMemoryPressure, HubQueuedRequest } from "./hub-admission.js";
export { RUN_OPTION_SPECS, CONTEXT_NOTES_MAX_BYTES, checkRunOptions, resetsDeferred, runOptionArgs, workCommandArgs, checkRunMode, RUN_MODES, MAX_DASHBOARD_ITERATIONS, MIN_DASHBOARD_ITERATIONS } from "./run-options.js";
export type { RunOptionSpec, RunOptions, RunOptionKey, RunOptionsCheck, WorkCommand, RunMode, RunModeCheck } from "./run-options.js";
export {
  AUTH_HEADER_NAME,
  NONCE_HEADER_NAME,
  NONCE_QUERY_PARAM,
  TICKET_QUERY_PARAM,
  SESSION_STORAGE_KEY,
  AUTH_ROUTES,
  AUTH_HINT,
  BEARER_CHALLENGE,
  NONCE_TTL_MS,
  TICKET_TTL_MS,
  SESSION_IDLE_TTL_MS,
  SESSION_MAX_TTL_MS,
  tokensEqual,
  presentedToken,
  isAuthenticated,
  randomCredential,
  CredentialStore,
  requestAccess,
  splitQueryParam,
  authorizeUpgrade,
  urlWithNonce,
  authRouteOf,
  answerAuthRoute,
  authRequiredPage,
  authRequiredBody,
  wantsHtml,
  splitTokenQuery,
  removeTokenParam,
} from "./auth.js";
export { BROWSER_SESSION_SCRIPT, injectSessionScript } from "./browser-session.js";
export type { AuthHeaders, AuthRouteAnswer, CredentialStoreOptions, HandedOverSession, RequestAccess } from "./auth.js";
export {
  SOURCEVISION_SCOPE_VIEWS,
  REX_SCOPE_VIEWS,
  HENCH_SCOPE_VIEWS,
  CROSS_CUTTING_VIEWS,
  VIEWS_BY_SCOPE,
  buildValidViews,
  isKnownViewPath,
  resolveViewAlias,
  resolveViewAliasRoute,
} from "./view-routing.js";
export { OWN_WORKTREE_NOTE, WORKTREE_LANE_NOTE, laneSteps, laneWorktreeNote, stepRunOptions } from "./queue-plan.js";
export type { PlannedLane, PlannedTask, QueuePlan, StepRunOptions } from "./queue-plan.js";
export { SIDECAR_SESSION_ENDED_REASON } from "./sidecar-card.js";
export type { SidecarChangeSet, SidecarChangeSetItem, SidecarChangeSetEdit, SidecarChangeSetPlacement } from "./sidecar-card.js";
export type { SidecarLink } from "./sidecar-card.js";
export type { SidecarItemEdit, SidecarItemEditFields } from "./sidecar-card.js";
export type { SidecarItemStatus, SidecarStatusChange } from "./sidecar-card.js";
export type { SidecarHeldBy } from "./sidecar-card.js";
export type { SidecarChoice, SidecarChoiceAnswer, SidecarChoiceOption } from "./sidecar-card.js";
export type { SidecarCriterion, SidecarPlacement, SidecarPlacementCheck, SidecarPlacementRequest } from "./sidecar-card.js";
export type { SidecarCallProblem, SidecarExternalCall, SidecarFieldOption } from "./sidecar-card.js";
export { identityKey, parseIdentity } from "./people.js";
export type { KnownPerson, PersonSource } from "./people.js";
export { APP_CONTRACT, APP_STATE_PATH, APP_ACT_PATH, APP_PAGES_PATH, APP_KINDS } from "./app-contract.js";
export type { AppKind, AppNode, AppEdge, AppGap, AppState, AgreedLine, TryIt, WhereItIs } from "./app-contract.js";
export type {
  Draft, Asking, Answered, Reading, FileShown, ToSave, AppActs, AppActName, BuildRisk, Need, WayOn, ActReply,
} from "./app-contract.js";
