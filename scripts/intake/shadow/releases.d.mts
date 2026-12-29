import type { GitHubReader } from "./github.mjs";
export function readReleases(
  gh: Pick<GitHubReader, "readAll">,
  options?: { maxPages?: number },
): Promise<{ tag: string; name: string; prerelease: boolean; publishedAt: string; url: string; notes: string }[]>;
