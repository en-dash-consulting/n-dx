---
"@n-dx/rex": patch
---

`rex analyze` and `ndx plan` now have the model write a short title (ten words or fewer) for proposed work whose title runs longer, stored on the change or task it creates.

A generated short title that an open item already shows is dropped rather than refusing the proposal, so that item falls back to its title cut to ten words; a short title you give with `rex add --short-title` is still refused on a clash. Rex also exports `deriveShortTitle`, `cleanGeneratedShortTitle` and `MAX_SHORT_TITLE_WORDS`.
