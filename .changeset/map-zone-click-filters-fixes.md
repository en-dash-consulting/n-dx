---
"@n-dx/sourcevision": patch
"@n-dx/web": patch
---

Clicking a zone marked "!" on the Analysis page's Codebase map now filters Recommended fixes to that zone, as clicking it in the visuals tile does.

The embedded isometric map (`ndx iso` in embed mode, and the `/iso-map` skill's script) tells its host page which block the user clicked or picked with Enter, as an `ndx-iso-select` message. The dashboard accepts it only from the map's own frame, and filters only to a marked zone some fix touches, so the list is never filtered to nothing. Clicking still opens the zone's details in the map, and double-clicking still opens it; a second click on the same zone keeps the filter.
