---
"@n-dx/web": patch
---

`ndx start` now also serves an early preview of simpler project pages at `/app/`, beside the dashboard, which is unchanged.

The preview has its window, its sidebar and the home page, which shows your project's own requests. It follows the project while you can see it, asks for nothing while it is hidden, and says so when the project stops answering. Nothing can be started or changed from it yet. Through the hub the address is `/p/<id>/app/`. The pages ship as built files, so installing n-dx pulls in no new packages.
