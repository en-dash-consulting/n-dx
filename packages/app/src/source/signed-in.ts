/**
 * Whether this page may ask its server for anything. The server puts a script
 * at the top of the page that signs it in and adds the credential to every
 * same-origin `fetch` after that. When it cannot, it has put its own notice on
 * the page, and nothing may be drawn over it. `pnpm dev` has no such script.
 */
export async function signedIn(): Promise<boolean> {
  const { ndxAuth } = globalThis as { ndxAuth?: { ready: Promise<{ ok: boolean }> } };
  return ndxAuth ? (await ndxAuth.ready).ok : true;
}
