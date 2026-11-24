---
"@n-dx/lang-kit": patch
---

`ndx analyze` with the PHP pack now honours a root `composer.json`'s `exclude-from-classmap` entry written with a leading slash, such as `"/Tests/"`.

Composer trims an exclude pattern's slashes and joins it to the package root, so a leading slash means that root. The Composer reader kept the slash for the root project, so the pattern matched no repository path and excluded classes stayed in the class map. Leading slashes are now dropped from every autoload path and exclude pattern. For a psr-4, psr-0, classmap or files path that is a choice: Composer reads `"/src/"` in the root package as the filesystem's `/src`, so the reader now resolves classes there that Composer itself would not load. `config.vendor-dir` is unchanged.
