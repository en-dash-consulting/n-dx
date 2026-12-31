// Work a file starts and leaves for a later file to set off. `leave` is called
// from the leaking file's test, so the work's async context is that file's;
// `setOff` is called from the later file's test, and resolves with what the
// work threw (the guard's refusal), or null.

const KEY = Symbol.for("n-dx.unit-tier-guard-leak");

/**
 * @param {string} name
 * @param {() => unknown} work
 */
export function leave(name, work) {
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  const done = released.then(work).then(
    () => null,
    (error) => error,
  );
  globalThis[KEY] ??= new Map();
  globalThis[KEY].set(name, { release, done });
}

/** @param {string} name */
export function setOff(name) {
  const leak = globalThis[KEY]?.get(name);
  if (!leak) throw new Error(`no leak named ${name}: the leaking file did not run first in this worker`);
  leak.release();
  return leak.done;
}
