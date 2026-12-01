// @vitest-environment jsdom
/**
 * Settings > Project > Connections > Stored credentials no connection uses:
 * each row names the connection id and the server's origin, never a secret,
 * and Unset deletes that entry alone; Delete all asks first, naming how many
 * go, and sends exactly the names it counted. Review of PR #1129 (comment
 * 4745966883).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { StoredCredentialsSection, type StoredCredentialRow } from "../../../src/viewer/views/connections-stored-credentials.js";
import type { Notice } from "../../../src/viewer/views/connections-api.js";

type Json = Record<string, unknown>;
interface Request { method: string; url: string; body: Json | null }

const OLD: StoredCredentialRow = { name: "connection:vault:https:old.example:443", id: "vault", origin: "https://old.example", legacy: false };
const HASHED: StoredCredentialRow = { name: "connection:wiki:0123456789abcdef", id: "wiki", legacy: false };
const LEGACY: StoredCredentialRow = { name: "connection:gone", id: "gone", legacy: true };

let container: HTMLDivElement;
let notices: Array<Notice | null>;

function stubApi(initial: StoredCredentialRow[]) {
  const requests: Request[] = [];
  let stored = [...initial];
  const respond = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(init.body) as Json) : null;
    requests.push({ method, url, body });
    if (method === "GET" && url === "/api/connections/credentials") return respond({ credentials: stored });
    if (method === "POST" && url === "/api/connections/credentials/delete-unused") {
      const names = body!.names as string[];
      stored = stored.filter((row) => !names.includes(row.name));
      return respond({ deleted: names });
    }
    const one = /^\/api\/connections\/credentials\/(.+)$/.exec(url);
    if (method === "DELETE" && one) {
      const name = decodeURIComponent(one[1]);
      stored = stored.filter((row) => row.name !== name);
      return respond({ deleted: [name] });
    }
    return respond({ error: "unexpected" }, 500);
  }));
  return requests;
}

async function settle() {
  for (let round = 0; round < 4; round++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }
}

async function mount() {
  await act(async () => {
    render(h(StoredCredentialsSection, { reloadKey: "", onNotice: (notice) => notices.push(notice) }), container);
  });
  await settle();
}

const rowNames = () => [...container.querySelectorAll<HTMLElement>("[data-credential]")].map((li) => li.dataset.credential);
const button = (text: string, scope: ParentNode = container) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  notices = [];
});

afterEach(() => {
  render(null, container);
  container.remove();
  vi.unstubAllGlobals();
});

describe("Stored credentials no connection uses", () => {
  it("lists each entry by connection id and server, with its entry name, and says where no origin is known", async () => {
    stubApi([OLD, HASHED, LEGACY]);
    await mount();
    expect(rowNames()).toEqual([OLD.name, HASHED.name, LEGACY.name]);
    const text = container.textContent ?? "";
    expect(text).toContain("https://old.example");
    expect(text).toContain("a server whose address is stored only as a hash");
    expect(text).toContain("no server recorded");
    expect(text).toContain("older entry");
    expect(text).toContain("shared by every project on this machine");
  });

  it("Unset deletes that entry alone and drops its row", async () => {
    const requests = stubApi([OLD, LEGACY]);
    await mount();
    const row = container.querySelector(`[data-credential="${OLD.name}"]`)!;
    await act(async () => { button("Unset", row).click(); });
    await settle();
    expect(requests.filter((r) => r.method === "DELETE").map((r) => r.url)).toEqual([`/api/connections/credentials/${encodeURIComponent(OLD.name)}`]);
    expect(rowNames()).toEqual([LEGACY.name]);
    expect(notices.at(-1)).toEqual({ kind: "ok", text: "Deleted the stored credential for vault at https://old.example." });
  });

  it("Delete all asks first, naming how many go, and sends the names it counted; Cancel sends nothing", async () => {
    const requests = stubApi([OLD, HASHED, LEGACY]);
    await mount();
    await act(async () => { button("Delete all").click(); });
    expect(container.textContent).toContain("Delete 3 stored credentials that no connection uses? This cannot be undone.");
    await act(async () => { button("Cancel").click(); });
    expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
    expect(rowNames()).toHaveLength(3);

    await act(async () => { button("Delete all").click(); });
    await act(async () => { button("Delete 3").click(); });
    await settle();
    expect(requests.filter((r) => r.method !== "GET")).toEqual([
      { method: "POST", url: "/api/connections/credentials/delete-unused", body: { names: [OLD.name, HASHED.name, LEGACY.name] } },
    ]);
    expect(notices.at(-1)).toEqual({ kind: "ok", text: "Deleted 3 stored credentials." });
    // None left: the section hides.
    expect(container.querySelector("#stored-credentials")).toBeNull();
  });

  it("shows nothing while no entry is left over", async () => {
    stubApi([]);
    await mount();
    expect(container.innerHTML).toBe("");
  });
});
