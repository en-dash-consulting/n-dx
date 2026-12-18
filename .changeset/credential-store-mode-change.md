---
"@n-dx/llm-client": patch
---

After you fix the permissions on a refused credential store (`chmod 600 ~/.ndx/credentials.json`), n-dx reads your keys again straight away, on Linux too.

Before, a running process could keep refusing the store until restart. It cached the refusal by the file's timestamps and size, and Linux often leaves those unchanged when two permission changes happen close together. The cache now keys on the file's permissions as well.
