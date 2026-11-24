---
"@n-dx/lang-php": patch
---

With the PHP pack, a dynamic include anchored at the repository root, such as `include __DIR__ . '/' . $page . '.php';` in a root `index.php`, now lists the files it could load as candidates.

Before, a prefix that located to the repository root was treated as no prefix at all, so a suffix of only an extension gave no candidates and the include report undercounted includes with candidate files. An include with no computable prefix (`$name . '.php'`) still lists none. Candidates are never import edges.
