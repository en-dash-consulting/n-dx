---
"@n-dx/lang-php": patch
---

With the PHP pack, an ODBC connection written as `odbc_connect('DSN=LegacyHR;…')` or `new PDO('odbc:DSN=LegacyHR')` now names `LegacyHR` as its database target.

Before, a connection string naming only a `DSN=` gave an unknown target, although a bare `odbc_connect('LegacyHR', …)` already named it. An ADO-style `Data Source=` is read as the server, like `Server=`. A credential key (`UID`, `PWD`, `user`, `password`) is never taken as a target.
