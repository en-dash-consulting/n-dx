/**
 * Types for tests/hermetic-harness.mjs, which the package e2e tests (TypeScript)
 * import. The implementation stays plain JS for the root suite.
 */

type Env = Record<string, string | undefined>;

export interface HarnessOptions {
  /** Let the child reach the network: no fetch recorder. */
  network?: boolean;
  /** Real tools the child needs beyond node and git; each one's directory joins the PATH. */
  tools?: string[];
  /** Keep the worker's whole PATH. Prefer `tools`. */
  ambientPath?: boolean;
}

export declare const FETCH_RECORDER_URL: string;
export declare function installWorkerEnv(): void;
export declare function harnessHome(): { home: string; tmp: string; vars: Record<string, string> };
export declare function claudeConfigDir(): string;
export declare function fetchLogPath(): string;
export declare function takeFetchedUrls(): string[];
export declare function hermeticPathEntries(): string[];
export declare function hermeticEnv(env?: Env, options?: HarnessOptions): Record<string, string>;
export declare function withHarnessEnv<T extends { env?: Env; harness?: HarnessOptions }>(
  opts?: T,
): Omit<T, "harness"> & { env: Record<string, string> };
