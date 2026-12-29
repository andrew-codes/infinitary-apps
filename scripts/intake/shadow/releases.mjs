/**
 * The project's published releases for the drafter, the judge and the checker, read with no model.
 * The notes are the maintainer's own words; a draft release is never listed.
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gitHubReader } from "./github.mjs";

const NOTES_CHARS = 4_000;
const PAGES = 2;

export async function readReleases(gh, { maxPages = PAGES } = {}) {
  const releases = await gh.readAll("/{repo}/releases?per_page=100", { maxPages });
  return releases
    .filter((release) => !release.draft && release.published_at)
    .map((release) => ({
      tag: release.tag_name,
      name: release.name,
      prerelease: Boolean(release.prerelease),
      publishedAt: release.published_at,
      url: release.html_url,
      notes: String(release.body ?? "").slice(0, NOTES_CHARS),
    }));
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  if (!values.out) {
    console.error("Usage: releases.mjs --out FILE");
    process.exit(2);
  }
  const gh = gitHubReader({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  const releases = await readReleases(gh);
  writeFileSync(values.out, `${JSON.stringify(releases, null, 2)}\n`);
  console.log(`Read ${releases.length} published releases.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
