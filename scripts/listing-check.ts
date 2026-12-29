import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type * as ListingCheck from "../src/core/plugins/listingCheck.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";

/**
 * Says whether a panel or runbook may be listed for others, with the code
 * the app judges it with before adding it (docs/personal-panels.md,
 * "Listing for others"). Prints one line that starts with Pass, or each
 * refusal with its file and its fix, and exits 0 or 1; 2 is a wrong call.
 */
const USAGE = `Usage:
  pnpm listing:check <folder>
  pnpm listing:check <repository address> --commit <40 characters> [--folder <folder in the repository>]`;

function readCall(): ListingCheck.ListingSource | undefined {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { commit: { type: "string" }, folder: { type: "string" } },
    });
    const [place, ...rest] = positionals;
    if (!place || rest.length > 0) return undefined;
    const { commit, folder } = values;
    if (commit !== undefined) return { repository: place, commit, ...(folder === undefined ? {} : { folder }) };
    return folder === undefined ? { folder: resolve(place) } : undefined;
  } catch {
    return undefined;
  }
}

const source = readCall();
if (!source) {
  console.error(USAGE);
  process.exitCode = 2;
} else {
  const runner = await openModuleRunner();
  try {
    const { checkListing } = await runner.import<typeof ListingCheck>(
      join(REPO_ROOT, "src", "core", "plugins", "listingCheck.ts"),
    );
    const verdict = await checkListing(source, join(REPO_ROOT, "resources", "runbooks"));
    if (verdict.pass) console.log(`Pass: ${verdict.kind} "${verdict.id}" can be listed.`);
    else {
      console.log("Refused:");
      for (const { why, file, fix } of verdict.refusals) {
        console.log(`- ${file && file !== "." ? `${file}: ` : ""}${why}`);
        if (fix) console.log(`  Fix: ${fix}`);
      }
      process.exitCode = 1;
    }
  } finally {
    await runner.close();
  }
}
