/**
 * Hook to subscribe to a specific feature toggle value from the API.
 *
 * Fetches the toggle state once on mount and re-fetches whenever the
 * Project page saves a change (listens for the custom
 * `feature-toggle-changed` event on `window`).
 *
 * @see ../views/feature-toggles.ts — emits `feature-toggle-changed` after a save
 * @see ../../server/routes-features.ts — GET /api/features
 */

import { useState, useEffect, useCallback, useRef } from "preact/hooks";

/**
 * Subscribe to a single feature toggle by key.
 *
 * Reads `false` until the first answer, whatever the default: a gated surface
 * neither shows nor fetches before the server has said its feature is on, so a
 * project that stored `false` for an on-by-default toggle sees no flash and
 * sends no request its routes would refuse.
 *
 * @param key - Fully-qualified toggle key (e.g. `"rex.showTokenBudget"`).
 * @param defaultValue - Value when the first read cannot say: the request fails
 *   or its answer does not list `key`. A later failed re-read keeps the value.
 * @returns Current toggle value (updates reactively when changed via the UI).
 */
export function useFeatureToggle(key: string, defaultValue: boolean): boolean {
  const [enabled, setEnabled] = useState(false);
  const mountedRef = useRef(true);
  const settledRef = useRef(false);
  const defaultRef = useRef(defaultValue);
  defaultRef.current = defaultValue;

  const fetchToggle = useCallback(async () => {
    let answer: boolean | undefined;
    try {
      const res = await fetch("/api/features");
      if (res.ok) {
        const json = (await res.json()) as {
          toggles?: Array<{ key: string; enabled: boolean }>;
        };
        answer = json.toggles?.find((t) => t.key === key)?.enabled;
      }
    } catch {
      // No answer: the first read falls back to the default, a later one keeps its value.
    }
    if (!mountedRef.current) return;
    if (answer !== undefined) setEnabled(answer);
    else if (!settledRef.current) setEnabled(defaultRef.current);
    settledRef.current = true;
  }, [key]);

  // Initial fetch
  useEffect(() => {
    mountedRef.current = true;
    fetchToggle();
    return () => {
      mountedRef.current = false;
    };
  }, [fetchToggle]);

  // Re-fetch on toggle change events from the Project page
  useEffect(() => {
    const handler = () => {
      fetchToggle();
    };
    window.addEventListener("feature-toggle-changed", handler);
    return () => window.removeEventListener("feature-toggle-changed", handler);
  }, [fetchToggle]);

  return enabled;
}
