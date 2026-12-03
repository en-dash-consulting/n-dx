import { describe, it, expect } from "vitest";
import { goConfig } from "../../src/go.js";
import { typescriptConfig } from "../../src/typescript.js";
import { pythonConfig } from "../../src/python.js";
import { javaConfig, javaSecondaryConfig } from "../../src/java.js";
import { isPhpDocrootName, phpConfig, PHP_DOCROOT_DIRECTORIES, PHP_REPOSITORY_ONLY_EXTENSIONS } from "../../src/php.js";
import { getLanguageConfig, mergeLanguageConfigs } from "../../src/detect.js";
import { isExceptedSubdirectory, markerMatches, skipsDirectory, type LanguageConfig } from "../../src/registry.js";

// ── Go config ────────────────────────────────────────────────────────────────

describe("goConfig", () => {
  it("has id 'go'", () => {
    expect(goConfig.id).toBe("go");
  });

  it("includes vendor/ in skipDirectories", () => {
    expect(goConfig.skipDirectories.has("vendor")).toBe(true);
  });

  it("includes _test.go in testFilePatterns", () => {
    const match = goConfig.testFilePatterns.some((p) => p.test("handler_test.go"));
    expect(match).toBe(true);
  });

  it("does not match regular .go files as test files", () => {
    const match = goConfig.testFilePatterns.some((p) => p.test("handler.go"));
    expect(match).toBe(false);
  });

  it("includes go.mod in configFilenames", () => {
    expect(goConfig.configFilenames.has("go.mod")).toBe(true);
  });

  it("includes go.sum in configFilenames", () => {
    expect(goConfig.configFilenames.has("go.sum")).toBe(true);
  });

  it("includes .golangci.yml in configFilenames", () => {
    expect(goConfig.configFilenames.has(".golangci.yml")).toBe(true);
  });

  it("has .go in extensions", () => {
    expect(goConfig.extensions.has(".go")).toBe(true);
  });

  it("has go.mod as moduleFile", () => {
    expect(goConfig.moduleFile).toBe("go.mod");
  });

  it("recognises generated file patterns (_gen.go, .pb.go, wire_gen.go)", () => {
    expect(goConfig.generatedFilePatterns.some((p) => p.test("user_gen.go"))).toBe(true);
    expect(goConfig.generatedFilePatterns.some((p) => p.test("user.pb.go"))).toBe(true);
    expect(goConfig.generatedFilePatterns.some((p) => p.test("wire_gen.go"))).toBe(true);
  });

  it("matches main.go as entry point", () => {
    expect(goConfig.entryPointPatterns.some((p) => p.test("main.go"))).toBe(true);
    expect(goConfig.entryPointPatterns.some((p) => p.test("cmd/api/main.go"))).toBe(true);
  });
});

// ── TypeScript config ────────────────────────────────────────────────────────

describe("typescriptConfig", () => {
  it("has id 'typescript'", () => {
    expect(typescriptConfig.id).toBe("typescript");
  });

  it("includes node_modules/ in skipDirectories", () => {
    expect(typescriptConfig.skipDirectories.has("node_modules")).toBe(true);
  });

  it("includes .test. and .spec. in testFilePatterns", () => {
    const matchTest = typescriptConfig.testFilePatterns.some((p) => p.test("app.test.ts"));
    const matchSpec = typescriptConfig.testFilePatterns.some((p) => p.test("app.spec.ts"));
    expect(matchTest).toBe(true);
    expect(matchSpec).toBe(true);
  });

  it("includes __tests__/ in testFilePatterns", () => {
    const match = typescriptConfig.testFilePatterns.some((p) => p.test("__tests__/app.ts"));
    expect(match).toBe(true);
  });

  it("has package.json as moduleFile", () => {
    expect(typescriptConfig.moduleFile).toBe("package.json");
  });

  it("includes tsconfig.json in configFilenames", () => {
    expect(typescriptConfig.configFilenames.has("tsconfig.json")).toBe(true);
  });

  it("includes package.json in configFilenames", () => {
    expect(typescriptConfig.configFilenames.has("package.json")).toBe(true);
  });

  it("has .ts and .tsx in extensions", () => {
    expect(typescriptConfig.extensions.has(".ts")).toBe(true);
    expect(typescriptConfig.extensions.has(".tsx")).toBe(true);
  });
});

// ── Registry lookup ──────────────────────────────────────────────────────────

describe("getLanguageConfig registry", () => {
  it("returns correct config per language id", () => {
    expect(getLanguageConfig("go")).toBe(goConfig);
    expect(getLanguageConfig("typescript")).toBe(typescriptConfig);
    expect(getLanguageConfig("javascript")).toBe(typescriptConfig);
  });

  it("returns undefined for unsupported languages", () => {
    expect(getLanguageConfig("rust")).toBeUndefined();
    expect(getLanguageConfig("cobol")).toBeUndefined();
  });

  it("configs satisfy the LanguageConfig interface shape", () => {
    const assertShape = (config: LanguageConfig) => {
      expect(typeof config.id).toBe("string");
      expect(typeof config.displayName).toBe("string");
      expect(config.extensions).toBeInstanceOf(Set);
      expect(config.parseableExtensions).toBeInstanceOf(Set);
      expect(Array.isArray(config.testFilePatterns)).toBe(true);
      expect(config.configFilenames).toBeInstanceOf(Set);
      expect(config.skipDirectories).toBeInstanceOf(Set);
      expect(Array.isArray(config.generatedFilePatterns)).toBe(true);
      expect(Array.isArray(config.entryPointPatterns)).toBe(true);
    };

    assertShape(goConfig);
    assertShape(typescriptConfig);
  });
});

// ── Conditional skip directories ─────────────────────────────────────────────

describe("skipsDirectory", () => {
  const holdsNothing = () => false;
  const holdsInit = (file: string) => file === "__init__.py";

  it("skips a Python env, build or dist directory unless it is a package", () => {
    for (const name of ["env", "build", "dist"]) {
      expect(skipsDirectory(pythonConfig, name, holdsNothing)).toBe(true);
      expect(skipsDirectory(pythonConfig, name, holdsInit)).toBe(false);
    }
  });

  it("always skips an unconditional name, and never asks about it", () => {
    let asked = false;
    expect(skipsDirectory(pythonConfig, ".venv", () => (asked = true))).toBe(true);
    expect(asked).toBe(false);
  });

  it("keeps a directory no rule names", () => {
    expect(skipsDirectory(pythonConfig, "src", holdsNothing)).toBe(false);
  });

  it("merged with TypeScript, build and dist stay skipped and env stays conditional", () => {
    const merged = mergeLanguageConfigs([pythonConfig, typescriptConfig]);
    expect(skipsDirectory(merged, "dist", holdsInit)).toBe(true);
    expect(skipsDirectory(merged, "build", holdsInit)).toBe(true);
    expect(skipsDirectory(merged, "env", holdsInit)).toBe(false);
    expect(skipsDirectory(merged, "env", holdsNothing)).toBe(true);
  });

  it("a merge with no conditional rules has no skipUnlessContains", () => {
    expect(mergeLanguageConfigs([goConfig, typescriptConfig])).not.toHaveProperty("skipUnlessContains");
    expect(mergeLanguageConfigs([goConfig, typescriptConfig])).not.toHaveProperty("skipBesideMarker");
  });
});

describe("skipsDirectory — PHP", () => {
  const at = (path: string, parentFiles: string[] = []) => ({
    path,
    parentHolds: (file: string) => parentFiles.includes(file),
  });
  const holdsNothing = () => false;

  it("skips vendor only beside composer.json, at any depth", () => {
    expect(skipsDirectory(phpConfig, "vendor", holdsNothing, at("vendor", ["composer.json"]))).toBe(true);
    expect(skipsDirectory(phpConfig, "vendor", holdsNothing, at("modules/shop/vendor", ["composer.json"]))).toBe(true);
    expect(skipsDirectory(phpConfig, "vendor", holdsNothing, at("vendor"))).toBe(false);
    expect(skipsDirectory(phpConfig, "vendor", holdsNothing, at("lib/vendor", ["index.php"]))).toBe(false);
  });

  // Laravel's public/vendor/ holds published package assets, with no composer.json beside it.
  it("skips a docroot's vendor in a repository whose root holds composer.json", () => {
    const rootHolds = (file: string) => file === "composer.json";
    for (const path of ["public/vendor", "apps/shop/web/vendor", "httpdocs/vendor", "site_htdocs/vendor"]) {
      expect(skipsDirectory(phpConfig, "vendor", holdsNothing, { ...at(path), rootHolds }), path).toBe(true);
      expect(skipsDirectory(phpConfig, "vendor", holdsNothing, { ...at(path), rootHolds: () => false }), path).toBe(false);
    }
  });

  // Laravel's vendor:publish copies package views and translations there for the app to customise.
  it("keeps any other vendor with no composer.json beside it, even under a root composer.json", () => {
    const rootHolds = (file: string) => file === "composer.json";
    for (const path of ["resources/views/vendor", "lang/vendor", "resources/lang/vendor", "web/modules/custom/m/js/vendor"]) {
      expect(skipsDirectory(phpConfig, "vendor", holdsNothing, { ...at(path), rootHolds }), path).toBe(false);
    }
  });

  it("without a place, a skipOnlyBeside name is skipped", () => {
    expect(skipsDirectory(phpConfig, "vendor", holdsNothing)).toBe(true);
  });

  it.each([".phpunit.cache", "cache", "tmp"])("skips %s unless it holds a .php file", (name) => {
    expect(skipsDirectory(phpConfig, name, holdsNothing)).toBe(true);
    expect(skipsDirectory(phpConfig, name, (marker) => markerMatches("Cache.php", marker))).toBe(false);
    expect(skipsDirectory(phpConfig, name, (marker) => markerMatches("page.html", marker))).toBe(true);
  });

  /** Whether a directory holding `entries` (a name ending in `/` is a directory) holds `marker`, as the walk answers it. */
  const holdsEntry = (entries: readonly string[], marker: string) =>
    marker.endsWith("/")
      ? entries.some((e) => e.endsWith("/") && markerMatches(e.slice(0, -1), marker.slice(0, -1)))
      : entries.some((e) => !e.endsWith("/") && markerMatches(e, marker));
  // A stand-in for the walk's I/O: `cache/` holding `subdir/` with `entries`.
  const holdsBelow = (subdir: string, ...entries: string[]) => (marker: string, except: readonly string[]) =>
    marker.startsWith("*/") &&
    !isExceptedSubdirectory(subdir, except, (m) => holdsEntry(entries, m)) &&
    holdsEntry(entries, marker.slice(2));

  it("keeps cache by a .php file one level down, except in a Symfony environment cache, whatever its name", () => {
    expect(skipsDirectory(phpConfig, "cache", holdsBelow("drivers", "file.php"))).toBe(false);
    for (const [env, container] of [
      ["prod", "App_KernelProdContainer.php"],
      ["dev", "appDevDebugProjectContainer.php"],
      ["staging", "appStagingProjectContainer.php"],
      ["qa", "srcApp_KernelQaContainer.php"],
    ]) {
      expect(skipsDirectory(phpConfig, "cache", holdsBelow(env!, container!, "annotations.php")), env).toBe(true);
    }
    // Symfony 3.4+: a Container…/ directory beside the loader.
    expect(skipsDirectory(phpConfig, "cache", holdsBelow("preprod", "ContainerAb3xYz/", "annotations.php"))).toBe(true);
    // A directory named like an environment but holding no container is source.
    expect(skipsDirectory(phpConfig, "cache", holdsBelow("dev", "driver.php"))).toBe(false);
    expect(skipsDirectory(phpConfig, "cache", holdsBelow("drivers", "readme.txt"))).toBe(true);
  });

  // Twig and Doctrine file caches: cache/<first two hex digits of the hash>/<hash>.php.
  it.each(["00", "3f", "a0", "ff"])("does not keep cache by a .php file under the hashed %s/", (dir) => {
    expect(skipsDirectory(phpConfig, "cache", holdsBelow(dir, `${dir}2a9c0d.php`))).toBe(true);
    expect(skipsDirectory(phpConfig, "cache", holdsBelow(dir, `${dir}5e6f.doctrinecache.php`))).toBe(true);
  });

  // A hex-named directory is a hashed cache only when its .php files are named for its prefix.
  it("keeps cache by a .php file under a two-letter directory that is not a hashed cache", () => {
    expect(skipsDirectory(phpConfig, "cache", holdsBelow("io", "driver.php"))).toBe(false);
    expect(skipsDirectory(phpConfig, "cache", holdsBelow("db", "driver.php"))).toBe(false);
  });

  // var/cache/ kept by drivers/file.php: the generated directories beside it stay out.
  it("skips an environment or hashed cache inside a kept cache, and nothing else there", () => {
    const inCache = (name: string, ...entries: string[]) =>
      skipsDirectory(phpConfig, name, (marker) => holdsEntry(entries, marker), at(`var/cache/${name}`));
    expect(inCache("staging", "App_KernelStagingContainer.php")).toBe(true);
    expect(inCache("prod", "ContainerAb3xYz/")).toBe(true);
    expect(inCache("3f", "3f2a9c0d.php")).toBe(true);
    expect(inCache("drivers", "file.php")).toBe(false);
    expect(inCache("db", "driver.php")).toBe(false);
    // Outside a cache/ the same directory is walked.
    expect(skipsDirectory(phpConfig, "staging", (marker) => holdsEntry(["App_KernelStagingContainer.php"], marker), at("src/staging"))).toBe(false);
  });

  it.each(["tmp", ".phpunit.cache"])("does not look below %s: compiled templates sit in its subdirectories", (name) => {
    expect(skipsDirectory(phpConfig, name, holdsBelow("views", "compiled.php"))).toBe(true);
  });

  it.each(["node_modules", "dist"])("skips a nested %s, as the TypeScript config does", (name) => {
    expect(skipsDirectory(phpConfig, name, holdsNothing, at(`web/themes/t/${name}`))).toBe(true);
  });

  it("skips the TypeScript skip directories except build, and reuses its generated patterns", () => {
    expect([...phpConfig.skipDirectories]).toEqual([...typescriptConfig.skipDirectories].filter((d) => d !== "build"));
    expect(phpConfig.generatedFilePatterns).toBe(typescriptConfig.generatedFilePatterns);
  });

  it("keeps a build directory: a PHP site copies libraries into one", () => {
    expect(skipsDirectory(phpConfig, "build", holdsNothing, at("js/build"))).toBe(false);
  });

  it("merged with Python, a build package holding __init__.py is kept", () => {
    const merged = mergeLanguageConfigs([pythonConfig, phpConfig]);
    expect(skipsDirectory(merged, "build", (file) => file === "__init__.py", at("build"))).toBe(false);
    expect(skipsDirectory(merged, "build", holdsNothing, at("build"))).toBe(true);
  });

  it("merged with Java, a build package below src/ is kept", () => {
    const merged = mergeLanguageConfigs([javaConfig, phpConfig]);
    expect(skipsDirectory(merged, "build", holdsNothing, at("src/main/java/com/acme/build", ["Foo.java"]))).toBe(false);
    expect(skipsDirectory(merged, "build", holdsNothing, at("build", ["pom.xml"]))).toBe(true);
  });

  it("labels minified JS generated and leaves first-party JS source", () => {
    const generated = (path: string) => phpConfig.generatedFilePatterns.some((p) => p.test(path));
    expect(generated("js/jquery.min.js")).toBe(true);
    expect(generated("js/app.bundle.js")).toBe(true);
    expect(generated("js/app.js")).toBe(false);
    expect(generated("src/Page.php")).toBe(false);
  });

  it("merged with TypeScript, cache and tmp are kept by TypeScript source too", () => {
    const merged = mergeLanguageConfigs([typescriptConfig, phpConfig]);
    const holdsTs = (marker: string) => markerMatches("index.ts", marker);
    for (const name of ["cache", "tmp", ".phpunit.cache"]) {
      expect(skipsDirectory(merged, name, holdsTs)).toBe(false);
      expect(skipsDirectory(merged, name, (marker) => markerMatches("Cache.php", marker))).toBe(false);
      expect(skipsDirectory(merged, name, (marker) => markerMatches("data.json", marker))).toBe(true);
    }
    // The look-ahead and its exceptions carry over to the merged extensions.
    expect(skipsDirectory(merged, "cache", holdsBelow("store", "index.ts"))).toBe(false);
    expect(skipsDirectory(merged, "cache", holdsBelow("prod", "index.ts", "App_KernelProdContainer.php"))).toBe(true);
  });

  it("merged with Python, literal markers gain no extension patterns", () => {
    const merged = mergeLanguageConfigs([pythonConfig, phpConfig]);
    expect(merged.skipUnlessContains?.get("env")).toEqual(["__init__.py", "__init__.pyi"]);
  });

  it("merged with Go, vendor is always skipped", () => {
    const merged = mergeLanguageConfigs([phpConfig, goConfig]);
    expect(skipsDirectory(merged, "vendor", holdsNothing, at("vendor"))).toBe(true);
  });

  it("merging keeps skipOnlyBeside and its root parents only when a config has them", () => {
    const merged = mergeLanguageConfigs([typescriptConfig, phpConfig]);
    expect(merged.skipOnlyBeside).toEqual(new Map([["vendor", ["composer.json"]]]));
    expect(merged.skipOnlyBesideRootParents).toEqual(phpConfig.skipOnlyBesideRootParents);
    expect(mergeLanguageConfigs([goConfig, typescriptConfig])).not.toHaveProperty("skipOnlyBeside");
    expect(mergeLanguageConfigs([goConfig, typescriptConfig])).not.toHaveProperty("skipOnlyBesideRootParents");
  });
});

describe("markerMatches", () => {
  it("matches a file name exactly, or by extension for a *.ext marker", () => {
    expect(markerMatches("__init__.py", "__init__.py")).toBe(true);
    expect(markerMatches("x__init__.py", "__init__.py")).toBe(false);
    expect(markerMatches("Cache.php", "*.php")).toBe(true);
    expect(markerMatches("Cache.phpx", "*.php")).toBe(false);
  });

  it("matches a marker with one * anywhere by what comes before and after it", () => {
    expect(markerMatches("App_KernelProdContainer.php", "*Container.php")).toBe(true);
    expect(markerMatches("ContainerAb3xYz", "Container*")).toBe(true);
    expect(markerMatches("3f2a9c.php", "3f*.php")).toBe(true);
    expect(markerMatches("3f.php", "3f*.php")).toBe(true);
    expect(markerMatches("3.php", "3f*.php")).toBe(false);
    expect(markerMatches("Kernel.php", "*Container.php")).toBe(false);
  });
});

describe("phpConfig", () => {
  it("lists the ambiguous extensions as parseable PHP extensions, and no other Drupal one", () => {
    for (const ext of PHP_REPOSITORY_ONLY_EXTENSIONS) {
      expect(phpConfig.extensions.has(ext)).toBe(true);
      expect(phpConfig.parseableExtensions.has(ext)).toBe(true);
    }
    for (const ext of [".theme", ".profile", ".engine", ".test"]) {
      expect(phpConfig.extensions.has(ext)).toBe(false);
      expect(phpConfig.parseableExtensions.has(ext)).toBe(false);
    }
  });

  it("marks the root's index.php and every docroot directory's as an entry point", () => {
    const entry = (path: string) => phpConfig.entryPointPatterns.some((p) => p.test(path));
    expect(PHP_DOCROOT_DIRECTORIES).toEqual(expect.arrayContaining(["www", "public_html"]));
    for (const dir of ["", ...PHP_DOCROOT_DIRECTORIES.map((d) => `${d}/`)]) expect(entry(`${dir}index.php`)).toBe(true);
    for (const path of ["src/index.php", "www/admin/index.php", "public_htmlx/index.php", "www/index.phpx"]) expect(entry(path)).toBe(false);
  });

  // Review of PR #1134: entry points read only the five-name list, while lang-php's docroot routes also read httpdocs and *_htdocs.
  it("marks a top-level index.php an entry point by the same docroot rule lang-php's routes read", () => {
    const entry = (path: string) => phpConfig.entryPointPatterns.some((p) => p.test(path));
    for (const dir of ["httpdocs", "default_htdocs", "public-htdocs", ...PHP_DOCROOT_DIRECTORIES]) {
      expect(isPhpDocrootName(dir)).toBe(true);
      expect(entry(`${dir}/index.php`)).toBe(true);
    }
    for (const dir of ["catalog", "src", "_htdocs", "htdocs_old", "httpdocsx"]) {
      expect(isPhpDocrootName(dir)).toBe(false);
      expect(entry(`${dir}/index.php`)).toBe(false);
    }
  });

  it("no other config claims an extension only PHP repositories own", () => {
    for (const config of [typescriptConfig, goConfig, pythonConfig, javaConfig]) {
      for (const ext of PHP_REPOSITORY_ONLY_EXTENSIONS) expect(config.extensions.has(ext)).toBe(false);
    }
  });

  it.each([
    ["tests/Unit/UserTest.php", true],
    ["src/UserTest.php", true],
    ["lib/user_test.php", true],
    ["phpunit.xml.dist", true],
    ["src/User.php", false],
  ])("treats %s as a test file: %s", (path, expected) => {
    expect(phpConfig.testFilePatterns.some((p) => p.test(path))).toBe(expected);
  });

  it.each([
    ["index.php", true],
    ["public/index.php", true],
    ["web/index.php", true],
    ["htdocs/index.php", true],
    ["www/index.php", true],
    ["public_html/index.php", true],
    ["admin/index.php", false],
  ])("treats %s as an entry point: %s", (path, expected) => {
    expect(phpConfig.entryPointPatterns.some((p) => p.test(path))).toBe(expected);
  });
});

describe("skipsDirectory — build output beside a module root", () => {
  const holdsNothing = () => false;
  const at = (path: string, parentFiles: string[] = []) => ({
    path,
    parentHolds: (file: string) => parentFiles.includes(file),
  });

  it.each(["target", "build", "out", "generated"])("javaConfig skips %s at the project root", (name) => {
    expect(skipsDirectory(javaConfig, name, holdsNothing, at(name))).toBe(true);
  });

  it.each(["pom.xml", "build.gradle", "build.gradle.kts"])("javaConfig skips target beside %s", (marker) => {
    expect(skipsDirectory(javaConfig, "target", holdsNothing, at("sub/target", [marker]))).toBe(true);
  });

  it.each(["target", "build", "out", "generated"])("javaConfig keeps a %s package below src/", (name) => {
    const path = `spring-aop/src/main/java/org/springframework/aop/${name}`;
    expect(skipsDirectory(javaConfig, name, holdsNothing, at(path))).toBe(false);
    // Below src/ even when the parent holds a build file.
    expect(skipsDirectory(javaConfig, name, holdsNothing, at(`src/${name}`, ["pom.xml"]))).toBe(false);
  });

  it("javaConfig keeps a target directory whose parent is not a module root", () => {
    expect(skipsDirectory(javaConfig, "target", holdsNothing, at("docs/target"))).toBe(false);
  });

  it("javaConfig always skips .gradle and generated-sources", () => {
    for (const name of [".gradle", "generated-sources"]) {
      expect(skipsDirectory(javaConfig, name, holdsNothing, at(`src/main/${name}`))).toBe(true);
    }
  });

  it("javaSecondaryConfig applies the same rule to target only", () => {
    expect(skipsDirectory(javaSecondaryConfig, "target", holdsNothing, at("target"))).toBe(true);
    expect(skipsDirectory(javaSecondaryConfig, "target", holdsNothing, at("svc/target", ["pom.xml"]))).toBe(true);
    expect(skipsDirectory(javaSecondaryConfig, "target", holdsNothing, at("svc/src/main/java/a/target"))).toBe(false);
    for (const name of ["build", "out", "generated"]) {
      expect(skipsDirectory(javaSecondaryConfig, name, holdsNothing, at(name))).toBe(false);
    }
  });

  it("without a place, a skipBesideMarker name is skipped as if at the root", () => {
    expect(skipsDirectory(javaConfig, "target", holdsNothing)).toBe(true);
  });

  it("merged with TypeScript, build stays skipped everywhere and target stays conditional", () => {
    const merged = mergeLanguageConfigs([typescriptConfig, javaSecondaryConfig]);
    expect(skipsDirectory(merged, "build", holdsNothing, at("src/main/java/a/build"))).toBe(true);
    expect(skipsDirectory(merged, "target", holdsNothing, at("src/main/java/a/target"))).toBe(false);
    expect(skipsDirectory(merged, "target", holdsNothing, at("target"))).toBe(true);
  });

  it("merged with Python, a directory either language calls source is kept", () => {
    const merged = mergeLanguageConfigs([javaConfig, pythonConfig]);
    const holdsInit = (file: string) => file === "__init__.py";
    // Python package beside a build file: kept.
    expect(skipsDirectory(merged, "build", holdsInit, at("build"))).toBe(false);
    // Java package below src/ without __init__.py: kept.
    expect(skipsDirectory(merged, "build", holdsNothing, at("src/main/java/a/build"))).toBe(false);
    // Neither: skipped.
    expect(skipsDirectory(merged, "build", holdsNothing, at("build"))).toBe(true);
  });
});
