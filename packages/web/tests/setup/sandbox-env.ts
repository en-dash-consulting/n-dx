/**
 * The start route answers for hench's sandbox gate, which depends on the host:
 * Windows has no sandbox backend, and a Linux runner may have no bubblewrap.
 * With the sandbox switched off for the test process, every start test reads
 * the same on every host. Tests of the gate itself inject the setting and the
 * backend (`sandboxGateFor`'s `deps`), or set this variable themselves.
 */
process.env["NDX_SANDBOX"] = "off";
