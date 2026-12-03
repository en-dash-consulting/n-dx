/**
 * PHP language configuration.
 *
 * Defines extensions, skip directories, test file patterns, config filenames,
 * and entry points specific to PHP projects.
 *
 * @module lang-kit/php
 */

import type { LanguageConfig } from "./registry.js";
import { TYPESCRIPT_GENERATED_FILE_PATTERNS, TYPESCRIPT_SKIP_DIRECTORIES } from "./typescript.js";

/**
 * PHP extensions that other ecosystems use too: `.inc` (Pascal, assembly,
 * C includes), `.module` and `.install` (Drupal's PHP, but also unrelated
 * tools). They are PHP only in a repository detected as PHP: they are in
 * `phpConfig.extensions`, so they reach an inventory only when `phpConfig` is
 * one of its configs, and detection never counts them.
 */
export const PHP_REPOSITORY_ONLY_EXTENSIONS: ReadonlySet<string> = new Set([".inc", ".module", ".install"]);

/**
 * Document-root directories a legacy PHP site keeps all its code under, with
 * nothing PHP at the repository root. lang-php serves routes from them.
 * Detection is wider: an `index.php` directly inside any direct child
 * directory of the root, docroot or not, is the weak PHP marker, as a `.php`
 * file at the root is.
 */
export const PHP_DOCROOT_DIRECTORIES: readonly string[] = ["public", "web", "htdocs", "www", "public_html"];

/**
 * What a Symfony environment cache directly holds, whatever the
 * environment's name (`prod`, `dev`, or a project's own `staging`): the
 * compiled container, `App_KernelStagingContainer.php` (4 and later) or
 * `appStagingProjectContainer.php` (2 and 3), and from 3.4 a `Container…/`
 * directory beside it.
 */
const SYMFONY_CONTAINER_MARKERS: readonly string[] = ["*Container.php", "Container*/"];

/**
 * A docroot directory name, as a regex source: one of
 * {@link PHP_DOCROOT_DIRECTORIES}, Plesk's `httpdocs`, or a prefixed `htdocs`
 * (`default_htdocs`, `public-htdocs`), as hosting layouts with several sites
 * name theirs. lang-php's docroot routes and PHP's entry points both read it.
 */
const PHP_DOCROOT_NAME = `(?:${[...PHP_DOCROOT_DIRECTORIES, "httpdocs"].join("|")}|[A-Za-z0-9]+[_-]htdocs)`;
const PHP_DOCROOT_NAME_PATTERN = new RegExp(`^${PHP_DOCROOT_NAME}$`);

/** Whether a directory name is a PHP document root's (see {@link PHP_DOCROOT_DIRECTORIES}). */
export function isPhpDocrootName(name: string): boolean {
  return PHP_DOCROOT_NAME_PATTERN.test(name);
}

/**
 * The TypeScript config's skip directories without `build`: a PHP site keeps
 * copied-in libraries under `js/build/`, and an unconditional `build` would
 * override Python's and Java's conditional rules for it when configs merge.
 */
const PHP_SKIP_DIRECTORIES: ReadonlySet<string> = new Set(
  [...TYPESCRIPT_SKIP_DIRECTORIES].filter((name) => name !== "build"),
);

/**
 * `00` … `ff`: Twig's and Doctrine's file caches put each compiled file under
 * a directory named for the first two hex digits of its hash
 * (`cache/3f/3f2a….php`), so such a directory holding a `.php` file named
 * for its own prefix is a hashed cache, not source; `cache/db/driver.php`
 * is not.
 */
const HASH_PREFIX_DIRECTORIES: readonly string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/** What `cache/` passes over and skips inside itself (`skipUnlessContains`'s `!` entries): hashed and Symfony environment caches. */
const GENERATED_CACHE_EXCEPTIONS: readonly string[] = [
  ...SYMFONY_CONTAINER_MARKERS.map((marker) => `!*/${marker}`),
  ...HASH_PREFIX_DIRECTORIES.map((hex) => `!${hex}/${hex}*.php`),
];

/**
 * Language config for PHP projects.
 *
 * Key PHP-specific behaviors:
 * - `.inc`, `.module` and `.install` count as PHP only in a repository
 *   detected as PHP (see {@link PHP_REPOSITORY_ONLY_EXTENSIONS}).
 * - Skip directories are the TypeScript config's except `build/`
 *   (`node_modules/`, `dist/`), and generated-file patterns are its own
 *   (`*.min.js`): a PHP site's themes ship them.
 * - `vendor/` is skipped only beside a `composer.json` (`skipOnlyBeside`), or
 *   directly inside a docroot of a repository whose root holds one
 *   (`skipOnlyBesideRootParents`), so a Composer app's `public/vendor/`
 *   assets are skipped too: legacy repositories without Composer commit
 *   hand-copied libraries under `vendor/`, and Laravel apps keep their own
 *   copies of package views and translations in `resources/views/vendor/`
 *   and `lang/vendor/`; those are source to inventory.
 * - `.phpunit.cache/`, `cache/` and `tmp/` are skipped only when they directly
 *   hold no `.php` file (`skipUnlessContains`), as Python's `env/` is skipped
 *   only when it is not a package. `cache/` is also kept by a `.php` file one
 *   level down (`includes/cache/drivers/file.php`), except in a Symfony
 *   environment cache, known by its compiled container whatever the
 *   environment's name (`app/cache/staging/appStagingProjectContainer.php`),
 *   or a hashed one (Twig's and Doctrine's `cache/3f/3f2a….php`), both
 *   generated and skipped inside a kept `cache/` too; `tmp/` is not, since
 *   compiled templates sit in its subdirectories.
 * - `*Test.php`, `*_test.php` and `tests/` / `test/` identify test files.
 * - `composer.json` is the module manifest.
 *
 * - Every extension is parseable (`.module` and `.install` hold Drupal's
 *   modules and their install hooks), but only by the opt-in `@n-dx/lang-php`
 *   pack: SourceVision has no other PHP parser, so without the pack PHP files
 *   are inventoried and classified only. Drupal's `.theme`, `.profile`,
 *   `.engine` and `.test` are not PHP here.
 */
export const phpConfig: LanguageConfig = {
  id: "php",
  displayName: "PHP",

  extensions: new Set([".php", ".phtml", ".php3", ".php4", ".php5", ...PHP_REPOSITORY_ONLY_EXTENSIONS]),

  parseableExtensions: new Set([".php", ".phtml", ".php3", ".php4", ".php5", ...PHP_REPOSITORY_ONLY_EXTENSIONS]),

  testFilePatterns: [
    /(?:^|\/)tests?\//,
    /Test\.php$/,
    /_test\.php$/,
    /(?:^|\/)phpunit\.xml(?:\.dist)?$/,
  ],

  configFilenames: new Set([
    "composer.json",
    "composer.lock",
    "php.ini",
    ".htaccess",
    "phpunit.xml",
    "phpunit.xml.dist",
  ]),

  skipDirectories: PHP_SKIP_DIRECTORIES,

  skipUnlessContains: new Map([
    [".phpunit.cache", ["*.php"]],
    ["cache", ["*.php", "*/*.php", ...GENERATED_CACHE_EXCEPTIONS]],
    ["tmp", ["*.php"]],
  ]),

  skipOnlyBeside: new Map([["vendor", ["composer.json"]]]),

  // A docroot's vendor/ in a Composer project holds published assets; the
  // names isPhpDocrootName accepts, its prefixed htdocs as patterns.
  skipOnlyBesideRootParents: new Map([["vendor", [...PHP_DOCROOT_DIRECTORIES, "httpdocs", "*_htdocs", "*-htdocs"]]]),

  generatedFilePatterns: TYPESCRIPT_GENERATED_FILE_PATTERNS,

  // The root's index.php and each top-level docroot's, by the docroot rule
  // lang-php's routes read (isPhpDocrootName). Detection is wider: an
  // index.php in any direct child directory marks a repository PHP.
  entryPointPatterns: [/^index\.php$/, new RegExp(`^${PHP_DOCROOT_NAME}/index\\.php$`)],

  moduleFile: "composer.json",
};
