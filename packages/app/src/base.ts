/**
 * Where these pages are mounted, without the trailing slash. The project's own
 * server answers them at `/app`, the hub at `/p/<id>/app`, and either one at
 * `…/w/<key>/app` for another copy of the project. `pnpm dev` serves them at
 * the root, which is "".
 *
 * Read from the address, because one build serves all of them. A project may
 * itself be called "app", so the parts are matched in order.
 */
export const mountOf = (pathname: string): string => /^((?:\/p\/[^/]+)?(?:\/w\/[^/]+)?\/app)(?:\/|$)/.exec(pathname)?.[1] ?? "";

/** The project's own address, one step above its pages: its server's root, `/p/<id>` or `…/w/<key>`. */
export const projectOf = (mount: string): string => mount.replace(/\/app$/, "");
