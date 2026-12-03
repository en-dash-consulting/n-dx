/**
 * The one module in the web package that reads or writes the per-user
 * credential store (tests/unit/server/connections/connection-policy.test.ts
 * enforces it). A connection's token is the store entry
 * {@link connectionCredentialName} names for its id and server; it is read on
 * every connect and never cached on disk, logged or returned from a route.
 * Settings lists the `connection:` entries no connection uses, by name and
 * origin, and deletes them ({@link unusedConnectionCredentials}).
 */

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import {
  credentialFingerprint,
  credentialStorePath,
  hasStoredCredential,
  setCredential,
  storedCredential,
  storedCredentialNames,
  unsetCredential,
  type CredentialStoreOptions,
} from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";

/**
 * Metadata revision for auth verdict invalidation, without reading entries or
 * invoking credential helpers. Store rewrites affect all store consumers;
 * external helper/keychain changes still require bounded verdict freshness.
 */
export function credentialStoreRevision(): string {
  const path = credentialStorePath();
  try {
    const stat = statSync(path, { throwIfNoEntry: false });
    return JSON.stringify([path, stat ? [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, stat.mode] : null]);
  } catch (err) {
    // Preserve unreadability as an input; the preflight decides usability.
    return JSON.stringify([path, (err as NodeJS.ErrnoException).code ?? "unreadable"]);
  }
}

/**
 * The store entry holding the credential connection `id` keeps for the server
 * at `url`: `connection:<id>:<scheme>:<host>:<port>`. Scoped by origin, so
 * two projects that declare one id at different servers each keep their own,
 * and a credential is never found for a server it was not stored for. A host
 * the name pattern cannot spell is named by a hash of the origin instead.
 */
export function connectionCredentialName(id: string, url: string): string {
  const parsed = new URL(url);
  const scheme = parsed.protocol.slice(0, -1);
  const host = parsed.hostname.replace(/^\[(.*)\]$/, "$1");
  const port = parsed.port || (scheme === "https" ? "443" : "80");
  if (/^[a-z0-9.:-]+$/.test(host)) return `connection:${id}:${scheme}:${host}:${port}`;
  return `connection:${id}:${createHash("sha256").update(parsed.origin).digest("hex").slice(0, 16)}`;
}

/**
 * The entry a connection's credential lived in before it was scoped by
 * origin, and the entry naming the origin it was bound to (none when it was
 * stored before binding existed).
 */
function legacyNames(id: string): { credential: string; origin: string } {
  return { credential: `connection:${id}`, origin: `connection-origin:${id}` };
}

/**
 * Whether the unscoped entry an older n-dx kept for `id` belongs to `url`'s
 * server: bound to its origin, or stored before binding existed, in which
 * case it is bound here, to the server configured at its first use — or, for
 * an OAuth record, to the server its own `url` names. One bound to another
 * origin is that server's and is never used for this one.
 */
function legacyEntryIsFor(id: string, url: string, options: CredentialStoreOptions): boolean {
  const names = legacyNames(id);
  if (!hasStoredCredential(names.credential, options)) return false;
  const origin = new URL(url).origin;
  const owner = legacyOwner(id, options);
  if (owner.bound) return owner.origin === origin;
  const bindTo = owner.origin ?? origin;
  setCredential(names.origin, bindTo, options);
  return bindTo === origin;
}

/**
 * The origin `id`'s unscoped entry belongs to: the one it is bound to, else
 * the one an OAuth record's `url` names (an OAuth record knows its server, so
 * it is never bound to whichever server reads it first), else none.
 */
function legacyOwner(id: string, options: CredentialStoreOptions): { origin?: string; bound: boolean } {
  const names = legacyNames(id);
  const bound = storedCredential(names.origin, options)?.value;
  if (bound) return { origin: bound, bound: true };
  const value = storedCredential(names.credential, { ...options, runHelpers: false })?.value;
  if (!value?.startsWith("{")) return { bound: false };
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) && typeof parsed.url === "string" ? { origin: new URL(parsed.url).origin, bound: false } : { bound: false };
  } catch {
    return { bound: false };
  }
}

/**
 * Drop `id`'s unscoped entry when it belongs to `url`'s server (bound to its
 * origin, or an OAuth record naming it): a scoped one replaces it. An entry
 * bound to no server may be another project's, so it is left for the project
 * that reads it first to bind.
 */
function dropLegacyEntry(id: string, url: string, options: CredentialStoreOptions): boolean {
  const names = legacyNames(id);
  if (!hasStoredCredential(names.credential, options)) return false;
  if (legacyOwner(id, options).origin !== new URL(url).origin) return false;
  unsetCredential(names.origin, options);
  return unsetCredential(names.credential, options);
}

/**
 * The credential connection `id` keeps for the server at `url`, from the
 * store alone (no environment variable can supply one), or undefined when none
 * is stored or its helper fails.
 */
export function connectionToken(id: string, url: string, options: CredentialStoreOptions = {}): string | undefined {
  const scoped = storedCredential(connectionCredentialName(id, url), options);
  if (scoped) return scoped.value;
  return legacyEntryIsFor(id, url, options) ? storedCredential(legacyNames(id).credential, options)?.value : undefined;
}

/**
 * Connection `id`'s entry for `url` parsed as a JSON object (an OAuth
 * connection keeps its client registration and tokens there), or undefined
 * when none is stored or it is not one. Read fresh on every call: another
 * process may have rotated it.
 */
export function connectionCredentialRecord(id: string, url: string, options: CredentialStoreOptions = {}): Record<string, unknown> | undefined {
  const value = connectionToken(id, url, options);
  if (!value?.startsWith("{")) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Store `record` as connection `id`'s entry for `url`, replacing what was there. */
export function setConnectionCredentialRecord(id: string, url: string, record: Record<string, unknown>, options: CredentialStoreOptions = {}): void {
  setConnectionToken(id, url, JSON.stringify(record), options);
}

/**
 * Store `token` as connection `id`'s entry for `url`, replacing what was
 * there. Throws (without the value in the message) for an empty or
 * multi-line token.
 */
export function setConnectionToken(id: string, url: string, token: string, options: CredentialStoreOptions = {}): void {
  setCredential(connectionCredentialName(id, url), token, options);
  dropLegacyEntry(id, url, options);
}

/** Remove connection `id`'s entry for `url`; whether there was one. Other servers' entries for the id stay. */
export function unsetConnectionCredential(id: string, url: string, options: CredentialStoreOptions = {}): boolean {
  const legacy = dropLegacyEntry(id, url, options);
  return unsetCredential(connectionCredentialName(id, url), options) || legacy;
}

/** A connection that keeps a credential (auth `token` or `oauth`): its id and its server's URL. */
export interface ConnectionServer {
  id: string;
  url: string;
}

/** A stored connection credential no current connection uses, as Settings lists it. Never its value. */
export interface UnusedConnectionCredential {
  /** The store entry's name. */
  name: string;
  /** The connection id it was stored for. */
  id: string;
  /**
   * The server it was stored for, as an origin. Absent when the name keeps
   * only a hash of the origin and no OAuth record in it names one, and on a
   * legacy entry bound to no server.
   */
  origin?: string;
  /** An entry an older n-dx kept as `connection:<id>`, before credentials were kept per server. */
  legacy: boolean;
}

const CONNECTION_PREFIX = "connection:";

/** The id and, for a scoped name, what follows it in a `connection:` entry's name. */
function splitConnectionName(name: string): { id: string; scope?: string } {
  const rest = name.slice(CONNECTION_PREFIX.length);
  const colon = rest.indexOf(":");
  return colon === -1 ? { id: rest } : { id: rest.slice(0, colon), scope: rest.slice(colon + 1) };
}

/**
 * The store entries `servers` use: each one's scoped entry, and an id's
 * legacy entry while one of them would still read it (bound to its origin,
 * or bound to none yet, which its first read binds).
 */
function connectionCredentialsInUse(servers: readonly ConnectionServer[], options: CredentialStoreOptions): Set<string> {
  const used = new Set<string>();
  for (const { id, url } of servers) {
    used.add(connectionCredentialName(id, url));
    const owner = legacyOwner(id, options).origin;
    if (owner === undefined || owner === new URL(url).origin) used.add(legacyNames(id).credential);
  }
  return used;
}

/** The origin `name` was stored for, read from the name, else from the OAuth record it holds. */
function storedOrigin(name: string, id: string, scope: string, options: CredentialStoreOptions): string | undefined {
  const spelled = /^(https?):(.+):(\d+)$/.exec(scope);
  if (spelled) {
    const [, scheme, host, port] = spelled;
    try {
      return new URL(`${scheme}://${host.includes(":") ? `[${host}]` : host}:${port}`).origin;
    } catch {
      return undefined;
    }
  }
  const value = storedCredential(name, { ...options, runHelpers: false })?.value;
  if (!value?.startsWith("{")) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!isRecord(parsed) || typeof parsed.url !== "string") return undefined;
    // Only when the record's own URL hashes to this name: the record says which server it is for.
    return connectionCredentialName(id, parsed.url) === name ? new URL(parsed.url).origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The stored `connection:` entries none of `servers` uses: entries for an
 * origin a connection has moved away from, for a connection no longer
 * declared, and legacy entries no connection would read. `servers` must be
 * every connection that may use the store, since it is shared by every
 * project of this user. Reads names and, for a hashed name, the OAuth record
 * that names its server; never runs a helper and never returns a value.
 */
export function unusedConnectionCredentials(
  servers: readonly ConnectionServer[],
  options: CredentialStoreOptions = {},
): UnusedConnectionCredential[] {
  const used = connectionCredentialsInUse(servers, options);
  return storedCredentialNames({ ...options, prefix: CONNECTION_PREFIX })
    .filter((name) => !used.has(name))
    .map((name) => {
      const { id, scope } = splitConnectionName(name);
      const origin = scope === undefined ? legacyOwner(id, options).origin : storedOrigin(name, id, scope, options);
      return { name, id, ...(origin && { origin }), legacy: scope === undefined };
    });
}

/**
 * Delete each of `names` when every one is a stored `connection:` entry none
 * of `servers` uses, with a legacy entry's origin binding; otherwise delete
 * nothing and answer the names refused.
 */
export function deleteUnusedConnectionCredentials(
  names: readonly string[],
  servers: readonly ConnectionServer[],
  options: CredentialStoreOptions = {},
): { deleted: string[] } | { refused: string[] } {
  const unused = new Set(unusedConnectionCredentials(servers, options).map((entry) => entry.name));
  const refused = names.filter((name) => !unused.has(name));
  if (refused.length > 0) return { refused };
  const deleted: string[] = [];
  for (const name of new Set(names)) {
    const { id, scope } = splitConnectionName(name);
    if (scope === undefined) unsetCredential(legacyNames(id).origin, options);
    if (unsetCredential(name, options)) deleted.push(name);
  }
  return { deleted };
}

/** Every secret an entry holds: the token itself, or an OAuth record's tokens and client secret. */
function connectionSecrets(id: string, url: string, options: CredentialStoreOptions): string[] {
  const value = connectionToken(id, url, options);
  if (!value) return [];
  const record = connectionCredentialRecord(id, url, options);
  if (!record) return [value];
  const secrets: string[] = [];
  const collect = (node: unknown, key: string): void => {
    if (typeof node === "string") {
      if (/token|secret/i.test(key) && node.length >= 8) secrets.push(node);
    } else if (node && typeof node === "object") {
      for (const [name, child] of Object.entries(node)) collect(child, name);
    }
  };
  collect(record, "");
  return secrets;
}

/**
 * `text` with every secret connection `id`'s entry for `url` holds replaced
 * by its fingerprint, for text that may echo one (a server's error body)
 * before it is stored or shown.
 */
export function withoutConnectionToken(id: string, url: string, text: string, options: CredentialStoreOptions = {}): string {
  return withoutSecrets(connectionSecrets(id, url, options), text);
}

/** `text` with each of `secrets` replaced by its fingerprint. */
export function withoutSecrets(secrets: Iterable<string>, text: string): string {
  let out = text;
  for (const secret of secrets) out = out.split(secret).join(`[token ${credentialFingerprint(secret)}]`);
  return out;
}
