/**
 * Decides what each `before-quit` does while the updater's pre-quit step
 * (release the hold, stop the hub for an update) runs. No Electron import:
 * desktop.ts passes the event's `preventDefault` and `app.quit`.
 *
 * That step can take minutes. Until it has settled, every further quit —
 * a second Quit, Cmd-Q, a logout — is held and starts nothing: letting one
 * through would let Squirrel replace the bundle under a hub still running
 * from it. Once it has settled, success or failure, the next quit goes through.
 * `quitAndInstall` is never held: it runs only after the hub stopped.
 */

export interface QuitWork {
  /** `quitAndInstall` is under way. */
  readonly installing: boolean;
  /** Quitting needs {@link beforeQuit} first. */
  readonly quitNeedsWork: boolean;
  beforeQuit(): Promise<void>;
}

export class QuitGate {
  #state: "idle" | "running" | "settled" = "idle";

  constructor(private readonly onFailure: (err: unknown) => void) {}

  /** Handles one `before-quit`; returns true when the quit must be prevented. */
  handle(work: QuitWork, resume: () => void): boolean {
    if (work.installing || this.#state === "settled") return false;
    if (this.#state === "running") return true;
    if (!work.quitNeedsWork) return false;
    this.#state = "running";
    // Settled either way: a failed step must not trap the user in the app.
    void work
      .beforeQuit()
      .catch((err: unknown) => this.onFailure(err))
      .finally(() => {
        this.#state = "settled";
        resume();
      });
    return true;
  }
}
