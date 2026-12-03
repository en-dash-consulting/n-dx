/**
 * Stored credentials no connection uses, in Settings > Project > Connections:
 * the per-user store's `connection:` entries that no connection of this
 * project, or of another project the hub registers, would read — a token or
 * sign-in kept for a server a connection has moved away from, for a
 * connection since removed, or an older n-dx's entry. Each row names the
 * connection id and the server's origin, never the secret, and has Unset;
 * Delete all deletes every row after a confirmation naming how many go.
 * Hidden while there are none.
 */

import { h } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { readError, send, type ReportNotice } from "./connections-api.js";
import { errorMessage } from "../utils/format.js";

/** One entry as `GET /api/connections/credentials` answers it. */
export interface StoredCredentialRow {
  name: string;
  id: string;
  /** The server it was stored for; absent when the store keeps only a hash of it, or an older entry is bound to none. */
  origin?: string;
  /** An entry an older n-dx kept as `connection:<id>`, before credentials were kept per server. */
  legacy: boolean;
}

const CREDENTIALS_PATH = "/api/connections/credentials";

/** Where a row's credential was for, as the row words it. */
export function storedCredentialServer(row: StoredCredentialRow): string {
  if (row.origin) return row.origin;
  return row.legacy ? "no server recorded" : "a server whose address is stored only as a hash";
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export interface StoredCredentialsProps {
  /** Changes whenever the connections do (one removed, a URL changed), so the list is read again. */
  reloadKey: string;
  onNotice: ReportNotice;
}

export function StoredCredentialsSection({ reloadKey, onNotice }: StoredCredentialsProps) {
  const [rows, setRows] = useState<StoredCredentialRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(CREDENTIALS_PATH);
      if (!res.ok) {
        setLoadError(await readError(res));
        return;
      }
      const body = (await res.json()) as { credentials?: StoredCredentialRow[] };
      setRows(Array.isArray(body.credentials) ? body.credentials : []);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const unset = async (row: StoredCredentialRow) => {
    const what = `the stored credential for ${row.id} at ${storedCredentialServer(row)}`;
    setBusy(true);
    onNotice(null);
    try {
      const res = await send("DELETE", `${CREDENTIALS_PATH}/${encodeURIComponent(row.name)}`);
      if (!res.ok) {
        onNotice({ kind: "error", text: `Could not delete ${what}: ${await readError(res)}` });
        await load();
        return;
      }
      setRows((current) => current?.filter((r) => r.name !== row.name) ?? current);
      onNotice({ kind: "ok", text: `Deleted ${what}.` });
    } catch (err) {
      onNotice({ kind: "error", text: `Could not delete ${what}: ${errorMessage(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const deleteAll = async (listed: StoredCredentialRow[]) => {
    setBusy(true);
    onNotice(null);
    try {
      // The names the confirmation counted, and no others: one stored since is not deleted unseen.
      const res = await send("POST", `${CREDENTIALS_PATH}/delete-unused`, { names: listed.map((row) => row.name) });
      if (!res.ok) {
        onNotice({ kind: "error", text: `Could not delete the stored credentials: ${await readError(res)}` });
        return;
      }
      const { deleted } = (await res.json()) as { deleted: string[] };
      onNotice({ kind: "ok", text: `Deleted ${plural(deleted.length, "stored credential", "stored credentials")}.` });
    } catch (err) {
      onNotice({ kind: "error", text: `Could not delete the stored credentials: ${errorMessage(err)}` });
    } finally {
      setConfirming(false);
      setBusy(false);
      await load();
    }
  };

  if (loadError) return h("p", { class: "connections-notice connections-notice--error", role: "alert" }, `Could not read the stored credentials: ${loadError}`);
  if (!rows || rows.length === 0) return null;

  return h("div", { class: "connections-stored", id: "stored-credentials" },
    h("h3", { class: "connections-subtitle" }, "Stored credentials no connection uses"),
    h("p", { class: "project-section-note" },
      "Tokens and sign-ins kept in your credential store for a server a connection no longer names, or for a connection since removed. ",
      "The store is shared by every project on this machine; none of these is used by a connection here or in another project the hub has registered. ",
      "A project the hub has never registered could still use one.",
    ),
    h("ul", { class: "connections-list" },
      rows.map((row) =>
        h("li", { key: row.name, class: "connections-row", "data-credential": row.name },
          h("div", { class: "connections-row-main" },
            h("span", { class: "connections-label" }, row.id),
            h("span", { class: "connections-transport" }, storedCredentialServer(row)),
            row.legacy ? h("span", { class: "connections-tools" }, "older entry") : null,
          ),
          h("div", { class: "connections-actions" },
            h("code", { class: "connections-reason" }, row.name),
            h("button", {
              type: "button",
              class: "connections-button connections-button--quiet",
              disabled: busy,
              "aria-label": `Unset the stored credential for ${row.id} at ${storedCredentialServer(row)}`,
              onClick: () => void unset(row),
            }, "Unset"),
          ),
        ),
      ),
    ),
    confirming
      ? h("div", { class: "connections-remove", role: "group", "aria-label": "Delete all stored credentials no connection uses" },
        h("p", { class: "connections-reason" },
          `Delete ${plural(rows.length, "stored credential", "stored credentials")} that no connection uses? This cannot be undone.`),
        h("div", { class: "connections-actions" },
          h("button", { type: "button", class: "connections-button connections-button--danger", disabled: busy, onClick: () => void deleteAll(rows) },
            `Delete ${rows.length}`),
          h("button", { type: "button", class: "connections-button connections-button--quiet", onClick: () => setConfirming(false) }, "Cancel"),
        ),
      )
      : h("div", { class: "connections-actions" },
        h("button", { type: "button", class: "connections-button", disabled: busy, onClick: () => setConfirming(true) }, "Delete all"),
      ),
  );
}
