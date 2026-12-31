import type { Policy } from "@graview/core";

/**
 * WHO DECIDES. Everything in these pages is done by the person at this
 * computer. A build reports what it did to n-dx, and the server's answer
 * brings it here, so no act lets a page say what a build did.
 */
export const policy: Policy = {
  roles: ["owner"],
  grants: [{ roles: ["owner"], mutations: "*" }],
};
