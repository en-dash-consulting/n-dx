/**
 * Process-timeout tests give a helper program a short window before the kill.
 * On a slow host the helper may not have started when the window closes; that
 * attempt proves nothing about the kill, so it is inconclusive, not a failure.
 *
 * `untilStarted` runs `attempt` with each window in turn and returns the first
 * attempt whose helpers all started, or the last one, whose test then fails on
 * its own "not vacuous" assertion. Only a helper that never started earns a
 * second attempt: `onInconclusive` runs before the retry, so a test can fail
 * at once on a helper that started but survived the kill.
 *
 * Kept in step with packages/llm-client/tests/helpers/until-started.ts.
 */
export async function untilStarted<T>(options: {
  windowsMs: readonly number[];
  attempt: (windowMs: number) => Promise<T>;
  started: (outcome: T) => boolean | Promise<boolean>;
  onInconclusive?: (outcome: T) => void | Promise<void>;
}): Promise<{ outcome: T; windowMs: number }> {
  const { windowsMs, attempt, started, onInconclusive } = options;
  if (windowsMs.length === 0) throw new Error("untilStarted needs at least one window");
  let last: { outcome: T; windowMs: number } | undefined;
  for (const [index, windowMs] of windowsMs.entries()) {
    last = { outcome: await attempt(windowMs), windowMs };
    if (await started(last.outcome)) break;
    if (index < windowsMs.length - 1) await onInconclusive?.(last.outcome);
  }
  return last!;
}

/**
 * Source line that ends a helper program after `ms`, so one that started too
 * late to be killed or recorded cannot outlive the suite. Unref'd: it never
 * keeps a finished helper alive.
 */
export function boundedLifetime(ms = 60_000): string {
  return `setTimeout(() => process.exit(0), ${ms}).unref();`;
}
