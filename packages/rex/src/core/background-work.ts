/**
 * Work a command starts after its write and does not wait on, such as a
 * generated short title (`analyze/short-title-generate.ts`).
 *
 * A command-line process awaits {@link whenBackgroundWorkSettles} before it
 * exits, so the work is not cut off; a server leaves it running. Tracked work
 * never rejects: a failure here must not turn a finished command into an error.
 *
 * Kept free of imports so the CLI entry point can await it without loading
 * the modules that do the work.
 *
 * @module core/background-work
 */

const pending = new Set<Promise<void>>();

/** Track `work` until it settles. The returned promise never rejects. */
export function trackBackgroundWork(work: Promise<unknown>): Promise<void> {
  const tracked: Promise<void> = work.then(
    () => { pending.delete(tracked); },
    () => { pending.delete(tracked); },
  );
  pending.add(tracked);
  return tracked;
}

/** Settles once all tracked work has, including work started meanwhile. */
export async function whenBackgroundWorkSettles(): Promise<void> {
  while (pending.size) await Promise.all([...pending]);
}
