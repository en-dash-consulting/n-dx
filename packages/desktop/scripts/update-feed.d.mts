export const RELEASE_REPO: string;
export function feedFileName(arch: string): string;
export function downloadUrl(version: string, artifact: string): string;

export interface SquirrelFeed {
  currentRelease: string;
  releases: { version: string; updateTo: { version: string; name: string; notes: string; pub_date: string; url: string } }[];
}
export function buildFeed(input: { version: string; artifact: string; notes: string; pubDate: string }): SquirrelFeed;

export interface FeedOptions {
  version: string;
  notes: string;
  pubDate: string;
  out: string;
  artifacts: Record<string, string>;
}
export function parseFeedArgs(argv: string[], env: { defaultOut: string; now: Date }): FeedOptions;
export function writeFeeds(options: FeedOptions): string[];
