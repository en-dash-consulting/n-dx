/**
 * Config reads and flag checks (`src/php-config.ts`) through the pack entry,
 * over `php-config`: PHP 5 `define()` flags and settings, a CodeIgniter-style
 * `$config` array, a returned settings array, ini/yaml/xml loaders,
 * host-selected tenant files, and LaunchDarkly, Unleash, helper and registry
 * checks. Skips when the grammar is not built.
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listFixtureFiles, skipUnlessGrammar } from "@n-dx/lang-runtime";
import { MAX_INCLUDE_CANDIDATES, pack, phpGrammarPath, phpPack } from "../../src/index.js";

const dir = join(import.meta.dirname, "..", "fixtures", "php-config");

async function analyze(kinds: Parameters<typeof pack.analyzeProject>[0]["kinds"] = ["configReads", "flagChecks"]) {
  const result = await pack.analyzeProject({ projectDir: dir, files: listFixtureFiles(dir, [...phpPack.config.extensions]), kinds });
  expect(result.degraded).toBeUndefined();
  return result;
}

const sorted = <T extends { path: string }>(facts: readonly T[]): T[] => [...facts].sort((a, b) => (a.path < b.path ? -1 : 1));

/** `file:line name → normalized mechanism [client] gated a-b` for every flag check. */
async function flags(): Promise<string[]> {
  return sorted((await analyze()).facts).flatMap((f) =>
    (f.flagChecks ?? []).map(
      (c) => `${f.path}:${c.position.line} ${c.name} → ${c.normalized} ${c.mechanism}${c.client ? ` ${c.client}` : ""}${c.gated ? ` gated ${c.gated.start}-${c.gated.end}` : ""}`,
    ),
  );
}

/** `file:line key source [sourceFile]` for every config read. */
async function reads(): Promise<string[]> {
  return sorted((await analyze()).facts).flatMap((f) =>
    (f.configReads ?? []).map((r) => `${f.path}:${r.position.line} ${r.key} ${r.source}${r.sourceFile ? ` ${r.sourceFile}` : ""}`),
  );
}

describe("php config reads and flag checks", () => {
  it("reports constant, config, helper, SDK and env flag checks with the lines they gate", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    expect(await flags()).toEqual([
      // CodeIgniter's registry read in an `if`.
      "application/controllers/Shop.php:6 enable_hooks → enable_hooks config gated 6-8",
      // Inside isset() still counts; both reads of the key are checks.
      "application/libraries/Cart.php:4 features.wishlist → wishlist config gated 4-6",
      "application/libraries/Cart.php:4 features.wishlist → wishlist config gated 4-6",
      // A flag-like constant: the `if` gates its body through `else`.
      "checkout.php:4 FEATURE_NEW_CHECKOUT → new_checkout constant gated 4-10",
      // Defined with a boolean, negated, in an `elseif`: to the end of its `if`.
      "checkout.php:6 LEGACY_REPORTS → legacy_reports constant gated 6-10",
      // defined() of a flag-like name, as a ternary's condition.
      "checkout.php:13 FF_HOLIDAY_BANNER → holiday_banner constant gated 13-13",
      "checkout.php:14 FEATURE_DARK_MODE → dark_mode env getenv gated 14-16",
      // A single-statement `if`.
      "checkout.php:17 ENABLE_AUDIT → enable_audit env $_ENV gated 17-17",
      // A returned settings array read through the include's variable.
      "search.php:4 features.new_search → new_search config gated 4-4",
      // LaunchDarkly, imported; Unleash, built: a check whose result is stored gates nothing.
      "src/Flags.php:11 new-pricing → new_pricing sdk LaunchDarkly gated 11-13",
      "src/Flags.php:15 beta_dashboard → beta_dashboard sdk Unleash",
      "src/Flags.php:16 features.export → export config gated 16-18",
      "src/Flags.php:19 legacy-import → legacy_import function isFeatureEnabled",
      "src/Flags.php:19 quick_view → quick_view function ->isActive",
    ]);
    // Not flags: `defined('IN_SHOP')`, an include guard, and FEATURE_NEW_CHECKOUT passed to in_array() (checkout.php).
  });

  it("reports settings files, loaders and config constants with their consumers", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    expect(await reads()).toEqual([
      // A `$config[…]` settings file holds its leaf keys, nested arrays dotted.
      "application/config/config.php:3 base_url file application/config/config.php",
      "application/config/config.php:4 enable_hooks file application/config/config.php",
      "application/config/config.php:6 features.wishlist file application/config/config.php",
      "application/config/config.php:7 features.reviews.moderated file application/config/config.php",
      // A registry key held by one settings file; the `$config` local in page() makes Shop.php no settings file.
      "application/controllers/Shop.php:6 enable_hooks file application/config/config.php",
      "application/controllers/Shop.php:9 base_url file application/config/config.php",
      // A consumer that includes the settings file; a key no included file holds is unknown.
      "application/libraries/Cart.php:4 features.wishlist file application/config/config.php",
      "application/libraries/Cart.php:4 features.wishlist file application/config/config.php",
      "application/libraries/Cart.php:7 base_url file application/config/config.php",
      "application/libraries/Cart.php:8 smtp_host unknown",
      // Reads of constants a settings file defines, wherever they are read.
      "checkout.php:4 FEATURE_NEW_CHECKOUT define includes/configure.php",
      "checkout.php:6 LEGACY_REPORTS define includes/configure.php",
      "checkout.php:12 DB_SERVER define includes/configure.php",
      "checkout.php:20 FEATURE_NEW_CHECKOUT define includes/configure.php",
      // Host-selected tenant files are settings files.
      "config/tenant-a.example.com.php:2 dsn file config/tenant-a.example.com.php",
      "config/tenant-a.example.com.php:3 TENANT_NAME define config/tenant-a.example.com.php",
      "config/tenant-b.example.com.php:2 dsn file config/tenant-b.example.com.php",
      // define() in a file named as configuration.
      "includes/configure.php:3 FEATURE_NEW_CHECKOUT define includes/configure.php",
      "includes/configure.php:4 LEGACY_REPORTS define includes/configure.php",
      "includes/configure.php:5 DB_SERVER define includes/configure.php",
      "includes/configure.php:6 DIR_WS_IMAGES define includes/configure.php",
      // A returned array's keys, read through `$cfg = require …`.
      "search.php:3 app.name file settings.php",
      "search.php:4 features.new_search file settings.php",
      // Loaders with a computable path; the ini load's variable gives keys. A path held in a variable is not followed.
      "search.php:6 * ini conf/app.ini",
      "search.php:7 timeout ini conf/app.ini",
      "search.php:8 * yaml conf/app.yml",
      "settings.php:3 app.name file settings.php",
      "settings.php:3 app.debug file settings.php",
      "settings.php:4 features.new_search file settings.php",
      // No settings file holds features.export (nor features.php holds export).
      "src/Flags.php:16 features.export unknown",
      // The host-selected include reads each candidate whole, and the keys come from them.
      "tenant.php:3 * file config/tenant-a.example.com.php",
      "tenant.php:3 * file config/tenant-b.example.com.php",
      "tenant.php:4 dsn file config/tenant-a.example.com.php",
      "tenant.php:4 dsn file config/tenant-b.example.com.php",
    ]);
  });

  it("counts the tenant config sources in a php-host-include notice", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    expect((await analyze()).notices).toContain(
      "PHP: [php-host-include] 2 files chosen by the request's host name are tenant config sources: config/tenant-a.example.com.php, config/tenant-b.example.com.php.",
    );
  });

  it(`says a tenant list cut at ${MAX_INCLUDE_CANDIDATES} files was cut, with how many files matched`, async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const projectDir = await mkdtemp(join(tmpdir(), "lang-php-tenants-"));
    try {
      await mkdir(join(projectDir, "config"));
      await writeFile(join(projectDir, "index.php"), "<?php\ninclude 'config/' . $_SERVER['HTTP_HOST'] . '.php';\n");
      const tenants = Array.from({ length: 80 }, (_, i) => `config/t${String(i).padStart(2, "0")}.example.com.php`);
      for (const tenant of tenants) await writeFile(join(projectDir, tenant), "<?php\n$dsn = 'x';\n");
      const files = listFixtureFiles(projectDir, [...phpPack.config.extensions]);
      const result = await pack.analyzeProject({ projectDir, files, kinds: ["configReads"] });
      expect(result.notices).toContain(
        `PHP: [php-host-include] ${MAX_INCLUDE_CANDIDATES} files chosen by the request's host name are tenant config sources (cut at ${MAX_INCLUDE_CANDIDATES} of the 80 files an include matched): ${tenants.slice(0, 5).join(", ")}, and ${MAX_INCLUDE_CANDIDATES - 5} more.`,
      );
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it("takes no tenant config source from a host-selected include that any file at the repository root could match", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const projectDir = await mkdtemp(join(tmpdir(), "lang-php-root-tenants-"));
    try {
      await mkdir(join(projectDir, "lib"));
      await mkdir(join(projectDir, "config"));
      await writeFile(
        join(projectDir, "index.php"),
        [
          "<?php",
          "include __DIR__ . '/' . $_SERVER['HTTP_HOST'] . '.php';",
          "include './' . $_SERVER['SERVER_NAME'] . '.php';",
          "include __DIR__ . '/config/' . $_SERVER['HTTP_HOST'] . '.php';",
          "",
        ].join("\n"),
      );
      await writeFile(join(projectDir, "a.example.com.php"), "<?php\n$dsn = 'x';\n");
      await writeFile(join(projectDir, "lib", "db.php"), "<?php\n$dsn = 'y';\n");
      await writeFile(join(projectDir, "lib", "view.php"), "<?php\nfunction render() {}\n");
      await writeFile(join(projectDir, "config", "b.example.com.php"), "<?php\n$dsn = 'z';\n");
      const files = listFixtureFiles(projectDir, [...phpPack.config.extensions]);
      const result = await pack.analyzeProject({ projectDir, files, kinds: ["imports", "configReads"] });
      // The root-anchored includes still list their candidates, but only the config/ one names tenants.
      const index = result.facts.find((f) => f.path === "index.php");
      expect(index?.imports?.written?.map((w) => w.candidates?.length ?? 0)).toEqual([5, 5, 1]);
      expect(index?.configReads?.map((r) => `${r.position.line} ${r.key} ${r.source} ${r.sourceFile ?? ""}`)).toEqual([
        "4 * file config/b.example.com.php",
      ]);
      expect(result.facts.find((f) => f.path === "lib/view.php")?.configReads ?? []).toEqual([]);
      expect(result.notices).toContain(
        "PHP: [php-host-include] 1 file chosen by the request's host name is a tenant config source: config/b.example.com.php.",
      );
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it("takes tenant config sources from an include whose host name was passed through a call, and none from another variable passed to one", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const projectDir = await mkdtemp(join(tmpdir(), "lang-php-call-tenants-"));
    try {
      await mkdir(join(projectDir, "config"));
      await mkdir(join(projectDir, "themes"));
      await writeFile(
        join(projectDir, "index.php"),
        [
          "<?php",
          "$host = $_SERVER['HTTP_HOST'];",
          "$tenant = normalize_tenant($host);",
          'include "config/$tenant.php";',
          "$name = 'default';",
          "$theme = normalize_tenant($name);",
          'include "themes/$theme.php";',
          "",
        ].join("\n"),
      );
      await writeFile(join(projectDir, "config", "a.example.com.php"), "<?php\n$dsn = 'x';\n");
      await writeFile(join(projectDir, "themes", "dark.php"), "<?php\n$dsn = 'y';\n");
      const files = listFixtureFiles(projectDir, [...phpPack.config.extensions]);
      const result = await pack.analyzeProject({ projectDir, files, kinds: ["imports", "configReads"] });
      expect(result.notices).toContain(
        "PHP: [php-host-include] 1 file chosen by the request's host name is a tenant config source: config/a.example.com.php.",
      );
      expect(result.notices.some((n) => n.includes("[php-host-include] 1 include"))).toBe(true);
      expect(result.notices.some((n) => n.includes("[php-dynamic-include] 1 include"))).toBe(true);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it("records no value", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const json = JSON.stringify((await analyze()).facts.map(({ path, configReads, flagChecks }) => ({ path, configReads, flagChecks })));
    for (const value of ["db.internal", "images/", "https://shop.example.com/", "a.db", "mysql:host", "Shop'", "30", "true", "TRUE", "false", "FALSE"]) {
      expect(json).not.toContain(value);
    }
  });

  it("returns only the kinds asked for", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const onlyFlags = await analyze(["flagChecks"]);
    expect(onlyFlags.facts.some((f) => f.configReads !== undefined)).toBe(false);
    expect(onlyFlags.facts.some((f) => f.flagChecks !== undefined)).toBe(true);
    const neither = await analyze(["imports"]);
    expect(neither.facts.some((f) => f.configReads !== undefined || f.flagChecks !== undefined)).toBe(false);
  });
});
