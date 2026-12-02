---
"@n-dx/rex": patch
---

`rex analyze` and `ndx plan` now have the model write a short title (ten words or fewer) for proposed work whose title runs longer, stored on the item it creates.

A generated short title that an open item already shows is dropped rather than refusing the proposal, so that item shows its title; a short title you give with `rex add --short-title` is still refused on a clash. It is stored on a v2 change or task and, on a v1 tree, on the feature or task the accept creates, where it used to be asked for and dropped. Rex also exports `deriveShortTitle`, `displayTitle`, `needsShortTitle`, `cleanGeneratedShortTitle` and `MAX_SHORT_TITLE_WORDS`.
