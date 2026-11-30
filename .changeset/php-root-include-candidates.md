---
"@n-dx/lang-php": patch
---

With the PHP pack, a dynamic include anchored at the repository root, such as `include __DIR__ . '/' . $page . '.php';` in a root `index.php`, now lists the files it could load as candidates.

Before, a prefix that located to the repository root was treated as no prefix at all, so a suffix of only an extension gave no candidates and the include report undercounted includes with candidate files. An include with no computable prefix (`$name . '.php'`) still lists none. `'./' . $page . '.php'` in a subdirectory file still lists only its own directory's files: the root, looked up there only as the entry script's or docroot's directory, would otherwise fill the 50-file cap first. Candidates are never import edges. A host-selected include anchored the same way (`include __DIR__ . '/' . $_SERVER['HTTP_HOST'] . '.php';`) lists its candidates too, but none of them becomes a tenant config source, since every PHP file in the repository matches it.
