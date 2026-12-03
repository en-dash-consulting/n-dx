import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CREDENTIAL_NAME_PATTERN, setCredential, storedCredential } from "@n-dx/llm-client";
import { describe, expect, it } from "vitest";
import { connectionCredentialName, connectionCredentialRecord } from "../../../../src/server/connections/connection-credentials.js";
import { removeTestDir } from "../../../helpers/server-route-test-support.js";

describe("an OAuth record an older n-dx kept unbound as connection:<id>", () => {
  it("is bound to the server its url names, not to another server that reads it first", async () => {
    const ndxHome = mkdtempSync(join(tmpdir(), "connection-credentials-"));
    try {
      const record = { kind: "oauth", url: "https://a.example/mcp", tokens: { access_token: "access-0123456789" } };
      setCredential("connection:wiki", JSON.stringify(record), { ndxHome });

      expect(connectionCredentialRecord("wiki", "https://b.example/mcp", { ndxHome })).toBeUndefined();
      expect(storedCredential("connection-origin:wiki", { ndxHome })?.value).toBe("https://a.example");
      expect(connectionCredentialRecord("wiki", "https://a.example/mcp", { ndxHome })).toEqual(record);
    } finally {
      await removeTestDir(ndxHome);
    }
  });
});

describe("connectionCredentialName", () => {
  it("names the id and the server's origin, with the default port spelled out", () => {
    expect(connectionCredentialName("caos", "https://caos.example.com/mcp")).toBe("connection:caos:https:caos.example.com:443");
    expect(connectionCredentialName("caos", "http://127.0.0.1:4100/mcp?x=1")).toBe("connection:caos:http:127.0.0.1:4100");
    expect(connectionCredentialName("caos", "http://[::1]:4100/")).toBe("connection:caos:http:::1:4100");
  });

  it("is one name per origin: a path changes nothing, a scheme, host or port does", () => {
    const names = [
      "https://a.example/mcp",
      "http://a.example/mcp",
      "https://b.example/mcp",
      "https://a.example:8443/mcp",
    ].map((url) => connectionCredentialName("caos", url));
    expect(new Set(names).size).toBe(4);
    expect(connectionCredentialName("caos", "https://a.example/other")).toBe(names[0]);
    expect(connectionCredentialName("wiki", "https://a.example/mcp")).not.toBe(names[0]);
  });

  it("hashes an origin the store's name pattern cannot spell, and every name is a valid store name", () => {
    const odd = connectionCredentialName("caos", "https://my_host.example/mcp");
    expect(odd).toMatch(/^connection:caos:[0-9a-f]{16}$/);
    expect(odd).not.toBe(connectionCredentialName("caos", "https://my-host.example/mcp"));
    for (const url of ["https://my_host.example/", "http://[::1]:1/", "https://xn--bcher-kva.example/"]) {
      expect(connectionCredentialName("caos", url)).toMatch(CREDENTIAL_NAME_PATTERN);
    }
  });
});
