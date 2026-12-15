/**
 * What the dashboard view may navigate to.
 *
 * - `allow`: the hub's own origin (scheme, host and port all equal).
 * - `external`: another http(s) origin, handed to the system browser.
 * - `deny`: everything else — other schemes (`file:`, `javascript:`, custom
 *   protocols), unparseable URLs, and any URL carrying user info, which can
 *   disguise where a link really goes.
 */
export type NavigationVerdict = "allow" | "external" | "deny";

export function classifyNavigation(target: string, hubOrigin: string): NavigationVerdict {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return "deny";
  }
  if (url.username !== "" || url.password !== "") return "deny";
  if (url.protocol !== "http:" && url.protocol !== "https:") return "deny";
  return url.origin === hubOrigin ? "allow" : "external";
}

/** The one permission a hub page may have: writing to the clipboard (copy-link buttons). */
export const CLIPBOARD_WRITE = "clipboard-sanitized-write";

/** Whether a page at `requestingUrl` is granted `permission`: only clipboard write, only from the hub. */
export function permissionGranted(permission: string, requestingUrl: string, hubOrigin: string): boolean {
  return permission === CLIPBOARD_WRITE && classifyNavigation(requestingUrl, hubOrigin) === "allow";
}
