import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { connectionTarget, endsInsideHost, envKey, isRequestKey, openHostValue, PHP_OUTBOUND_FUNCTIONS, PHP_OUTBOUND_METHODS, withoutCredentials } from "../../src/index.js";

const query = readFileSync(join(import.meta.dirname, "..", "..", "queries", "php-outbound", "outbound.scm"), "utf8");

/** The `#match?` regex the query gives `capture`, as tree-sitter compiles it. */
function predicate(capture: string): RegExp {
  const m = new RegExp(String.raw`\(#match\? @${capture.replace(".", "\\.")} "((?:[^"\\]|\\.)*)"\)`).exec(query);
  if (!m) throw new Error(`no #match? on @${capture}`);
  return new RegExp(JSON.parse(`"${m[1]}"`) as string);
}

describe("php outbound query", () => {
  it("matches every client function, in any case and with a leading \\", () => {
    const re = predicate("out.function");
    for (const name of PHP_OUTBOUND_FUNCTIONS) {
      expect(re.test(name), name).toBe(true);
      expect(re.test(name.toUpperCase()), name).toBe(true);
      expect(re.test(`\\${name}`), name).toBe(true);
    }
    expect(re.test("mail")).toBe(false);
    expect(re.test("App\\curl_init")).toBe(false);
  });

  it("matches every Guzzle and cache method, in any case", () => {
    const re = predicate("out.method");
    for (const name of PHP_OUTBOUND_METHODS) {
      expect(re.test(name), name).toBe(true);
      expect(re.test(name.toUpperCase()), name).toBe(true);
    }
    expect(re.test("send")).toBe(false);
  });
});

describe("endsInsideHost", () => {
  it("is true for text that ends inside a scheme or a host", () => {
    for (const prefix of ["http", "https:/", "https://api.", "db-", "tcp://cache"]) expect(endsInsideHost(prefix), prefix).toBe(true);
  });

  it("is false once the host ends, and for a scheme alone", () => {
    for (const prefix of ["https://", "https://api.example.test/", "https://db:", "/users/", "?id=", "smtp.example.test:"]) {
      expect(endsInsideHost(prefix), prefix).toBe(false);
    }
  });
});

describe("connectionTarget", () => {
  it("reads a DSN's driver and host", () => {
    expect(connectionTarget("mysql:host=db;port=3307;dbname=shop", "dsn")).toEqual({ target: { target: "db:3307", targetSource: "literal" }, driver: "mysql" });
    expect(connectionTarget("mysql:unix_socket=/tmp/mysql.sock;dbname=shop", "dsn").target.target).toBe("/tmp/mysql.sock");
    expect(connectionTarget("sqlsrv:Server=mssql,1433;Database=hr", "dsn").target.target).toBe("mssql,1433");
    expect(connectionTarget("oci:dbname=//oracle:1521/ORCL", "dsn").target.target).toBe("//oracle:1521/ORCL");
    expect(connectionTarget("sqlite::memory:", "dsn")).toEqual({ target: { target: ":memory:", targetSource: "literal" }, driver: "sqlite" });
  });

  it("is unknown for a DSN with no host value or no driver", () => {
    expect(connectionTarget("mysql:host=", "dsn").target.targetSource).toBe("unknown");
    expect(connectionTarget("no-driver", "dsn").target.targetSource).toBe("unknown");
  });

  it("finds the host value a computable part ends inside", () => {
    expect(openHostValue("mysql:host=db-")).toBe("db-");
    expect(openHostValue("host='pg-")).toBe("pg-");
    expect(openHostValue("mysql:host=")).toBe("");
    expect(openHostValue("mysql:host='")).toBe("");
    expect(openHostValue("mysql:host=db;dbname=")).toBeUndefined();
    expect(openHostValue("host='pg' ")).toBeUndefined();
    expect(openHostValue("host='pg'")).toBeUndefined();
  });

  it("reads a pg_connect string's host, quoted or not, and never its password", () => {
    expect(connectionTarget("host='pg' port=5433 password=secret", "pairs").target.target).toBe("pg:5433");
    expect(connectionTarget("dbname=local", "pairs").target.target).toBe("local");
  });

  it("reads an ODBC string's data source name, and an ADO Data Source as its host", () => {
    expect(connectionTarget("DSN=LegacyHR;UID=u;PWD=p", "pairs").target).toEqual({ target: "LegacyHR", targetSource: "literal" });
    expect(connectionTarget("odbc:DSN=LegacyHR", "dsn")).toEqual({ target: { target: "LegacyHR", targetSource: "literal" }, driver: "odbc" });
    expect(connectionTarget("Provider=SQLOLEDB;Data Source=mssql01;Initial Catalog=hr", "pairs").target.target).toBe("mssql01");
    // A host outranks the data source name, as for every other key.
    expect(connectionTarget("DSN=LegacyHR;Server=mssql01", "pairs").target.target).toBe("mssql01");
  });

  it("never takes a credential key as the target", () => {
    for (const text of ["UID=u;PWD=p", "user=etl password=secret", "uid=u;pwd=p;Password=x;User=y", "Driver={SQL Server};UID=sa;PWD=p"]) {
      expect(connectionTarget(text, "pairs").target).toEqual({ target: "", targetSource: "unknown" });
      expect(connectionTarget(`odbc:${text}`, "dsn").target.targetSource).toBe("unknown");
    }
  });

  it("drops a URI's user and password", () => {
    expect(connectionTarget("mysql://app:secret@db/app", "plain").target.target).toBe("mysql://db/app");
    expect(withoutCredentials("tcp://:secret@cache:6379")).toBe("tcp://cache:6379");
    expect(withoutCredentials("https://example.com/a@b")).toBe("https://example.com/a@b");
    expect(withoutCredentials("https://host:8080/x@y")).toBe("https://host:8080/x@y");
  });

  it("drops a password holding /, ?, # or @ whole", () => {
    expect(connectionTarget("mysql://app:pa/ss@db/app", "plain").target.target).toBe("mysql://db/app");
    expect(withoutCredentials("tcp://:se/cret@redis:6379")).toBe("tcp://redis:6379");
    expect(withoutCredentials("postgres://u:p#ss@h/db")).toBe("postgres://h/db");
    expect(withoutCredentials("pgsql://app:p@ss@pg/app")).toBe("pgsql://pg/app");
  });
});

describe("isRequestKey", () => {
  it("is true for the request and script keys of $_SERVER", () => {
    for (const key of ["HTTP_HOST", "HTTP_X_FORWARDED_FOR", "REQUEST_URI", "REQUEST_METHOD", "QUERY_STRING", "REMOTE_ADDR", "SERVER_NAME", "SERVER_PORT", "SERVER_ADDR", "SCRIPT_NAME", "PHP_SELF", "DOCUMENT_ROOT", "HTTPS", "argv", "PHP_AUTH_USER", "CONTENT_TYPE", "SSL_SESSION_ID", "SSL_CLIENT_S_DN"]) {
      expect(isRequestKey(key), key).toBe(true);
    }
  });

  it("is false for anything else, case-sensitively", () => {
    for (const key of ["APP_ENV", "DB_HOST", "SERVER_ROLE", "https", "ARGV", "SSL_CERT_FILE", "SSL_CERT_DIR"]) expect(isRequestKey(key), key).toBe(false);
  });
});

describe("envKey", () => {
  it("names the variable of getenv, $_ENV and $_SERVER reads", () => {
    expect(envKey("getenv('A')")).toBe("A");
    expect(envKey('\\GETENV("B", true)')).toBe("B");
    expect(envKey("$_ENV['C']")).toBe("C");
    expect(envKey('$_SERVER [ "D" ]')).toBe("D");
    expect(envKey("$_SERVER[E]")).toBe("E");
  });

  it("is empty for a key that is not a literal, except $_SERVER's, which may be a request key", () => {
    expect(envKey("getenv($name)")).toBe("");
    expect(envKey("$_ENV[$name]")).toBe("");
    expect(envKey("$_SERVER[$name]")).toBeUndefined();
  });

  it("is undefined for request keys and other expressions", () => {
    expect(envKey("$_SERVER['HTTP_HOST']")).toBeUndefined();
    // Under CGI and Apache, getenv returns the request's meta-variables.
    expect(envKey("getenv('REMOTE_ADDR')")).toBeUndefined();
    expect(envKey("getenv('SSL_SESSION_ID')")).toBeUndefined();
    // $_ENV keeps every key.
    expect(envKey("$_ENV['HTTPS']")).toBe("HTTPS");
    expect(envKey("$_GET['A']")).toBeUndefined();
    expect(envKey("my_getenv('A')")).toBeUndefined();
  });
});
