export function ensureElectron(deps?: {
  require?: NodeJS.Require;
  run?: (installJs: string) => number | null;
}): boolean;
