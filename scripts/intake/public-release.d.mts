export const STORE_LOOKUP: string;
export const DESKTOP: "desktop";
export const IPHONE: "iPhone";
export const ANDROID: "Android";
export type ShippedIn = "desktop" | "iPhone" | "Android";
export type Store = { version: string; releasedAt: string };
export type PublicRelease = { name: string; url: string; prerelease: boolean; publishedAt: string };
export type Out = { release?: PublicRelease; waits?: string; failed?: boolean };
export function appOfPaths(paths: readonly string[]): ShippedIn;
export function appOfCommit(commit: string, cwd?: string): ShippedIn;
export function appOfLine(line: { commit: string; app: "iPhone" | "Android" | null }, cwd?: string): ShippedIn;
export function readStore(fetchImpl?: typeof fetch): Promise<Store | null>;
export function publicRelease(options: {
  work: readonly { commit: string; app: ShippedIn }[];
  releases: readonly { tag: string; url: string; prerelease: boolean; publishedAt: string }[];
  store: Store | null;
  repository: string;
  cwd?: string;
}): Out;
