import { CREDENTIAL_NAME_PATTERN } from "@n-dx/llm-client";
import { describe, expect, it } from "vitest";
import { connectionCredentialName } from "../../../../src/server/connections/connection-credentials.js";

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
