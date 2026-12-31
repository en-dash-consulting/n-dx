---
"@n-dx/graview-face": patch
---

The product face's Page / Nearby / Map control stands beside the rail on a desktop, and along the foot on a phone, so it covers none of the rail's links.

The rail tells Graview its width through `--graview-nav-side`, and sets it to 0 at phone width, where the rail is a bar along the top.
