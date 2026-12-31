const TRIED = "ndx-app:reloaded-for";

/**
 * Reloads the page once for each contract number it can't read: a server that
 * was updated while the page was open serves a page that can. Answers false
 * when that was tried, or when this browser can't remember that it was, since
 * the page would then reload for ever.
 */
export function reloadFor(contract: number): boolean {
  try {
    if (sessionStorage.getItem(TRIED) === String(contract)) return false;
    sessionStorage.setItem(TRIED, String(contract));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
