---
"@n-dx/web": patch
---

`ndx start` now also serves an early preview of simpler project pages at `/app/`, beside the dashboard, which is unchanged.

The preview has its window, its sidebar and an outline of the home page. It can't read a project yet, and says so. Through the hub the address is `/p/<id>/app/`. The pages ship as built files, so installing n-dx pulls in no new packages.
