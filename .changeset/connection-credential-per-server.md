---
"@n-dx/web": patch
---

Settings > Connections (experimental, `web.sidecar`) keeps a connection's token or sign-in per server, so two projects using one connection id at different servers each connect with their own.

The per-user store entry is now `connection:<id>:<scheme>:<host>:<port>`, and Settings shows its name. A credential is never found for a server it was not stored for, so a project whose URL changes, or a removed connection whose id returns at another server, asks for a token or sign-in for the new server instead of refusing the old one. The old server's entry stays in the store after a URL change. Settings > Connections now lists it, with any other stored connection credential no connection uses, under "Stored credentials no connection uses": each row names the connection and the server, never the secret, and has Unset, and Delete all removes them all after a confirmation naming how many go. The store is shared by every project on the machine, so an entry a connection in another project the hub has registered uses is not listed; a project the hub has never registered is not seen.

A token an older n-dx stored as `connection:<id>` keeps working: one bound to a server is used only there, and one stored before binding existed is bound on first use to the server configured then (a sign-in to the server it was made for). Storing a token or signing in again for the server it belongs to replaces it with the per-server entry. One not yet bound to any server is left in place when another server's token is stored or deleted, so it stays for the project it was stored for.
