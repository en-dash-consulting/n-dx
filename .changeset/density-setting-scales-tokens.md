---
"@n-dx/web": patch
---

The dashboard's S / M / L density setting now changes text size, spacing, table rows and stage tile gaps and rows; before, it was saved but nothing on screen changed.

The setting rescales the shared type, spacing and tile tokens (`tokens.css`), so every view that uses them follows it; medium keeps today's sizes. Stage tiles measure the current track and gap when they fit their content, so tile heights stay correct at every density.
