/**
 * A `.=` from a call the pack does not evaluate (`$url .= http_build_query($p)`)
 * appends an unknown part: it never resets what the variable held. The call's
 * text is not copied (only a stand-in is), yet outbound targets, embedded SQL
 * tables and host-based includes still read the value assigned before it.
 * Skips when the grammar is not built.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTreeSitterRunner, skipUnlessGrammar, type PackSourceFile } from "@n-dx/lang-runtime";
import { evaluatePath, extractPhpEmbeddedSql, pack, phpGrammarPath, phpPack } from "../../src/index.js";
import { readAssignments, UNKNOWN_CALL } from "../../src/php-assignments.js";
import { hostReader } from "../../src/php-include-notices.js";

async function parse(source: string): Promise<PackSourceFile> {
  const runner = createTreeSitterRunner();
  try {
    const result = await runner.parseSource({ pack: phpPack, grammarPath: phpGrammarPath() }, "x.php", source);
    if (result.status !== "parsed") throw new Error(result.status);
    return { path: "x.php", captures: result.captures };
  } finally {
    runner.dispose();
  }
}

describe("a compound assignment from a call the pack does not evaluate", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "php-assign-call-append-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps the outbound target assigned before it", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const source = [
      "<?php",
      "$url = 'https://api.example.test/v2/orders?';",
      "$url .= http_build_query($params);",
      "$ch = curl_init($url);",
      "$dsn = 'mysql:host=db.internal';",
      "$dsn .= sprintf(';dbname=%s', $db);",
      "$pdo = new PDO($dsn);",
      "",
    ].join("\n");
    writeFileSync(join(dir, "calls.php"), source);
    const result = await pack.analyzeProject({ projectDir: dir, files: ["calls.php"], kinds: ["imports", "outboundCalls"] });
    const calls = result.facts.find((f) => f.path === "calls.php")?.outboundCalls ?? [];
    expect(calls.map((c) => `${c.position.line} ${c.client} ${c.target} (${c.targetSource})`)).toEqual([
      "4 curl https://api.example.test/v2/orders? (literal)",
      "7 pdo_mysql db.internal (literal)",
    ]);
  });

  it("keeps the embedded SQL text assigned before it, the call as a placeholder", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const file = await parse(
      [
        "<?php",
        '$sql = "SELECT * FROM orders WHERE ";',
        "$sql .= implode(' AND ', $conds);",
        "mysql_query($sql);",
        "",
      ].join("\n"),
    );
    expect(extractPhpEmbeddedSql([file]).map((t) => `${t.line} ${t.name} ${t.via}`)).toEqual(["2 orders mysql_query"]);
  });

  it("keeps a host-based include host-based", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const file = await parse(
      [
        "<?php",
        "$f = 'config/' . $_SERVER['HTTP_HOST'];",
        "$f .= sprintf('/%s.php', $page);",
        "include $f;",
        "$g = 'config/';",
        "$g .= sprintf('%s.php', $_SERVER['SERVER_NAME']);",
        "include $g;",
        "",
      ].join("\n"),
    );
    const reads = hostReader(file);
    expect(reads("$f", { line: 4, column: 8 })).toBe(true);
    expect(reads("$g", { line: 7, column: 8 })).toBe(true);
  });

  it("copies none of the call's arguments unless they read the host name", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const file = await parse(
      [
        "<?php",
        "$a = 'x';",
        "$a .= array_merge($defaults, array('cache' => true));",
        "$b = $fn(array('big' => 1));",
        "$c = 'y';",
        "$c .= $fn(array('big' => 1));",
        "$d = 'z';",
        "$d .= trim($e);",
        "$g = 'w';",
        "$g .= sprintf('%s', $_SERVER['HTTP_HOST']);",
        "$h += count($rows);",
        "",
      ].join("\n"),
    );
    const assignments = readAssignments(file).map((a) => [a.name, a.operator ?? "=", a.value ?? null]);
    expect(assignments).toEqual([
      ["a", "=", "'x'"],
      ["a", ".=", UNKNOWN_CALL],
      // An `=` from such a call still leaves the value unknown.
      ["b", "=", null],
      ["c", "=", "'y'"],
      ["c", ".=", UNKNOWN_CALL],
      ["d", "=", "'z'"],
      ["d", ".=", "trim($e)"],
      ["g", "=", "'w'"],
      ["g", ".=", "sprintf('%s', $_SERVER['HTTP_HOST'])"],
      // Another compound operator from such a call is no append: the value is unknown.
      ["h", "=", null],
    ]);
    expect(evaluatePath(UNKNOWN_CALL, "x.php", () => undefined)).toBeUndefined();
  });
});
