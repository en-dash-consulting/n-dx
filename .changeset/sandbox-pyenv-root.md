---
"@n-dx/llm-client": patch
---

Test commands inside the tool sandbox now run a pyenv Python: `python3` no longer exits 126 when it is a pyenv shim.

The sandbox now grants the `PYENV_ROOT` directory read-only, beside the other toolchain roots it already reads from the environment (`NVM_DIR`, `GOPATH`, `CARGO_HOME`, `RUSTUP_HOME` and the rest). The shims pyenv puts on `PATH` are bash scripts under that directory, and the sandbox refused to read them. Nothing new is granted when `PYENV_ROOT` is unset, and the home-directory credential denies still apply.
