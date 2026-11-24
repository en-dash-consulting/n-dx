---
"@n-dx/web": patch
---

The Sidecar drawer's resize edge (experimental, off by default; enable with `web.sidecar`) restores the full wide width on End after a wide drawer is narrowed.

Its `aria-valuemax` also reports the full wide width while the drawer is narrowed, instead of the narrowed width, so assistive tech announces the real range.
