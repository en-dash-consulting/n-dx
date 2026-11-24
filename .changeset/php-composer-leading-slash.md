---
"@n-dx/lang-kit": patch
---

`ndx analyze` with the PHP pack now honours a root `composer.json`'s `exclude-from-classmap` entry written with a leading slash, such as `"/Tests/"`.

Composer joins autoload paths and exclude patterns to the package root, so a leading slash means that root. The Composer reader kept the slash for the root project, so the pattern matched no repository path and excluded classes stayed in the class map. Leading slashes are now dropped from every autoload path and exclude pattern; `config.vendor-dir` is unchanged.
