/**
 * What the hub's request handlers (routes.ts, proxy.ts) need of the hub.
 *
 * The `Hub` class hands itself to them, and they used to name it by its class,
 * which imported hub.ts from the modules hub.ts imports: an import cycle. They
 * name this instead, and `Hub` declares that it implements it, so the compiler
 * keeps the two in step: a member a handler starts using is added here, and
 * `Hub` must then provide it.
 *
 * @module hub/hub-host
 */

import type { CredentialStore } from "../shared/index.js";
import type { AdmissionGate, PublicQueueSnapshot } from "./admission.js";
import type { ListExtensions } from "./extensions.js";
import type { HubLiveWork } from "./live-work.js";
import type { FrameKeys } from "./frame-keys.js";
import type { ProjectRemoval, ProjectView, RegisterProjectInput, WorktreeRemoval } from "./project-view.js";
import type { HubSessionHostPicker } from "./session-host.js";
import type { SidecarManager } from "./sidecars.js";

/** `POST /api/hub/handover`'s body: an update names the holder whose hold must be in force. */
export interface HandOverRequest {
  forUpdate?: boolean;
  holder?: string;
}

/** How a hand-over went: what was written, or why nothing was. */
export type HandOverOutcome =
  | { ok: true; written: number; queued: number; dropped: number; epicRuns: number }
  | { ok: false; status: 403 | 409; error: string; liveWork?: HubLiveWork };

export interface HubHost {
  readonly admission: AdmissionGate;
  readonly credentials: CredentialStore | null;
  readonly frameKeys: FrameKeys;
  readonly hubHome: string;
  readonly keepAlive: boolean;
  readonly listExtensions: ListExtensions;
  readonly registryPath: string;
  readonly selfBin: string;
  readonly sessionHosts: HubSessionHostPicker;
  readonly sidecars: SidecarManager;
  readonly startedAt: string;
  readonly token: string | null;
  readonly listeningPort: number;
  readonly projectCount: number;

  beginForward(): () => void;
  exitIfEmpty(): void;
  faults(): string[];
  getProject(id: string): ProjectView | null;
  handOver(request?: HandOverRequest): Promise<HandOverOutcome>;
  listProjects(): ProjectView[];
  liveWork(): Promise<HubLiveWork>;
  queueSnapshot(projectId?: string): PublicQueueSnapshot;
  registerProject(input: RegisterProjectInput): Promise<{ created: boolean; project: ProjectView }>;
  removeProject(id: string): Promise<ProjectRemoval>;
  removeWorktree(id: string, worktree: string): Promise<WorktreeRemoval>;
  repairSelfBin(): boolean;
}
