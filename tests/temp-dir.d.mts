/**
 * Types for tests/temp-dir.mjs, which the package tests (TypeScript) import.
 * The implementation stays plain JS for the root suite.
 */

export declare const RM_RETRY: Readonly<{ maxRetries: number; retryDelay: number }>;
export declare function removeTempDir(dir: string): Promise<void>;
export declare function removeTempDirSync(dir: string): void;
