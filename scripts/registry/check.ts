/**
 * The registry's check job (docs/public-ci.md, "The registry"): whether a listing pull request may
 * go to review, judged from GitHub's facts, ./rules.mjs and the app's own listing check
 * (src/core/plugins/listingCheck.ts). It holds no secret and runs nothing the files hold. What it
 * passes on for review is the listing, its files as text and its pictures.
 */

import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type * as ListingCheck from "../../src/core/plugins/listingCheck.ts";
import type * as PluginSource from "../../src/core/plugins/pluginSource.ts";
import type * as Listings from "../../src/shared/listings.ts";
import type { ItemFacts } from "./inside.mjs";
import type * as Rules from "./rules.mjs";
import { LISTING_REPORT } from "../intake-labels.mjs";
import { openModuleRunner, REPO_ROOT } from "../moduleRunner.ts";
import { fileAt, gitHub } from "./github.mjs";
import { itemFacts, previewRefusals } from "./inside.mjs";
import {
  changedListing,
  changeRefusals,
  isListingId,
  LISTING_BYTES_CAP,
  listingPath,
  quoted,
  REGISTRY_BRANCH,
  readFiles,
  reportedId,
  reportedVersion,
  reportsPicture,
} from "./rules.mjs";

type Picture = Rules.Picture;
type GitHub = ReturnType<typeof gitHub>;
export type ReviewFile = { path: string; bytes: Buffer };

/** The app's own code, loaded by `main` and handed in by tests. */
export type AppTools = {
  checkListing: (source: ListingCheck.ListingSource) => Promise<ListingCheck.ListingVerdict>;
  fetchFiles: (source: { repository: string; commit: string; folder?: string }) => Promise<ReviewFile[]>;
  parseListing: (value: unknown) => { listing: Listings.Listing } | { why: string };
};

export type Checked =
  | { action: "done"; why: string }
  /** A report with nothing to review, which still gets a reply. */
  | { action: "answered"; head: string; author: number; why: string }
  | { action: "refused"; head: string; author: number; why: string[] }
  /** A take-back: it lists nothing new, so it needs no review. */
  | { action: "takeback"; head: string; author: number; input: { listing: Listings.Listing; files: [] } }
  /** A maintainer's or the hourly start's: what a listed version holds, read again with no review. */
  | { action: "details"; item: ItemFacts }
  /** A maintainer's: the item stays listed and its pictures do not. */
  | { action: "pictures-down"; id: string }
  | {
      action: "review";
      head: string;
      author: number;
      /** A listing pull request's alone: what its new version holds. */
      item?: ItemFacts;
      /** A report about the listed picture, which harmless files do not answer. */
      picture?: boolean;
      input: {
        listing: Listings.Listing;
        files: { path: string; text: string }[];
        pictures: Picture[];
        report?: string;
      };
    };

type Version = Listings.Listing["versions"][number];

const newest = (listing: Listings.Listing) => listing.versions[listing.versions.length - 1] as Version;

const sourceOf = ({ repository, folder }: Listings.Listing, { commit }: Version) => ({
  repository,
  commit,
  ...(folder === undefined ? {} : { folder }),
});

function read(tools: AppTools, text: string) {
  try {
    return tools.parseListing(JSON.parse(text));
  } catch {
    return { why: "it is not JSON." };
  }
}

/** A listing pull request. */
export async function checkPull({ gh, number, tools }: { gh: GitHub; number: number; tools: AppTools }): Promise<Checked> {
  const pull = await gh.get(`/{repo}/pulls/${number}`);
  if (pull.state !== "open" || pull.base.ref !== REGISTRY_BRANCH)
    return { action: "done", why: "not an open pull request into the registry branch" };
  const head: string = pull.head.sha;
  const author: number = pull.user.id;
  const refused = (...why: string[]): Checked => ({ action: "refused", head, author, why });

  const changed = changedListing(await gh.all(`/{repo}/pulls/${number}/files?per_page=100`));
  if ("refusal" in changed) return refused(changed.refusal as string);
  const { id, path } = changed as { id: string; path: string };

  // One commit on the registry branch, so merging it brings in no other file's history.
  // GitHub has no comparison, a 404, for a parent that shares no history with the branch.
  const commit = await gh.get(`/{repo}/git/commits/${head}`);
  const onRegistry =
    pull.commits === 1 &&
    commit.parents.length === 1 &&
    ["ahead", "identical"].includes(
      (await gh.find(`/{repo}/compare/${commit.parents[0].sha}...${REGISTRY_BRANCH}`))?.status,
    );
  if (!onRegistry) return refused("Send one commit, made on the registry branch.");

  const tree = await gh.get(`/{repo}/git/trees/${commit.tree.sha}?recursive=1`);
  const entry = tree.tree.find((each: { path: string }) => each.path === path);
  if (entry?.mode !== "100644" || entry.size > LISTING_BYTES_CAP)
    return refused(`A listing is a plain file of at most ${LISTING_BYTES_CAP.toLocaleString("en-US")} bytes.`);

  const file = await fileAt(gh, path, head);
  const parsed = read(tools, file?.text ?? "");
  if ("why" in parsed) return refused(`${path}: ${quoted(parsed.why)}`);
  const { listing } = parsed;

  const beforeFile = await fileAt(gh, path, REGISTRY_BRANCH);
  const beforeRead = beforeFile ? read(tools, beforeFile.text) : null;
  if (beforeRead && "why" in beforeRead) throw new Error(`${path} on the registry branch is not a listing`);
  const why = changeRefusals({ id, listing, before: beforeRead?.listing ?? null, author: pull.user.login });
  if (why.length > 0) return refused(...why);

  const [owner, name] = new URL(listing.repository).pathname.slice(1).split("/");
  const repository = await gh.find(`/repos/${owner}/${name}`);
  if (!repository || repository.private) return refused("Its repository is not a public GitHub repository.");
  if (repository.id !== listing.repositoryId) return refused("repositoryId is not that repository's number.");
  if (repository.owner.id !== author)
    return refused("A listing is sent from the account that owns its repository.");

  if (beforeRead && listing.versions.length === beforeRead.listing.versions.length)
    return { action: "takeback", head, author, input: { listing, files: [] } };
  const listed = newest(listing);
  const { version } = listed;
  const source = sourceOf(listing, listed);
  const verdict = await tools.checkListing(source);
  if (!verdict.pass)
    return refused(
      ...verdict.refusals.map((each) =>
        quoted([each.file && each.file !== "." ? `${each.file}: ` : "", each.why, each.fix ? ` Fix: ${each.fix}` : ""].join("")),
      ),
    );
  if (verdict.id !== listing.id) return refused(`Its files add as ${quoted(verdict.id)}, not ${quoted(listing.id)}.`);
  if (verdict.kind !== listing.kind) return refused(`Its files are a ${verdict.kind}, not a ${listing.kind}.`);
  if (verdict.version !== version) return refused(`Its files say version ${quoted(verdict.version)}, not ${quoted(version)}.`);

  const files = await tools.fetchFiles(source);
  const readable = readFiles(files);
  if ("why" in readable) return refused(readable.why);
  const previews = listing.kind === "panel" ? previewRefusals(files) : [];
  if (previews.length > 0) return refused(...previews);
  const item = itemFacts({ id, kind: listing.kind, commit: listed.commit, files });
  return { action: "review", head, author, item, input: { listing, ...readable } };
}

/** A report form's issue: the listed files again, with the report's words as data. */
export async function checkReport({ gh, number, tools }: { gh: GitHub; number: number; tools: AppTools }): Promise<Checked> {
  const issue = await gh.get(`/{repo}/issues/${number}`);
  const labels = issue.labels.map((label: { name: string }) => label.name);
  if (issue.state !== "open" || issue.pull_request || !labels.includes(LISTING_REPORT))
    return { action: "done", why: "not an open listing report" };
  const author: number = issue.user.id;
  const id = reportedId(issue.body);
  const file = id && (await fileAt(gh, listingPath(id), REGISTRY_BRANCH));
  if (!file) return { action: "answered", head: "0".repeat(40), author, why: "it names no listing. Open a new report with the listing's id." };
  const parsed = read(tools, file.text);
  if ("why" in parsed) throw new Error(`${listingPath(id)} on the registry branch is not a listing`);
  const { listing } = parsed;
  if (listing.withdrawn?.reason === "harmful")
    return { action: "answered", head: newest(listing).commit, author, why: "the listing is already withdrawn as harmful." };
  const named = reportedVersion(issue.body);
  const version = named === null ? newest(listing) : listing.versions.find((each) => each.version === named);
  const forMaintainer = (head: string, why: string): Checked => ({ action: "refused", head, author, why: [why] });
  if (!version) return forMaintainer(newest(listing).commit, `It names version ${quoted(named)}, which is not listed.`);
  let files: ReviewFile[];
  try {
    files = await tools.fetchFiles(sourceOf(listing, version));
  } catch (error) {
    return forMaintainer(version.commit, `Its files could not be fetched: ${quoted((error as Error).message)}`);
  }
  const readable = readFiles(files);
  // A report is judged on every file or by a person, never on part of them.
  if ("why" in readable) return forMaintainer(version.commit, readable.why);
  return {
    action: "review",
    head: version.commit,
    author,
    picture: reportsPicture(issue.body),
    input: { listing, ...readable, report: String(issue.body ?? "").slice(0, 10_000) },
  };
}

/** What a listed item's newest version holds, for one no listing pull request's run has read. */
export async function checkListed({ gh, id, tools }: { gh: GitHub; id: string; tools: AppTools }): Promise<Checked> {
  const file = isListingId(id) ? await fileAt(gh, listingPath(id), REGISTRY_BRANCH) : null;
  if (!file) return { action: "done", why: "no such listing" };
  const parsed = read(tools, file.text);
  if ("why" in parsed) throw new Error(`${listingPath(id)} on the registry branch is not a listing`);
  const { listing } = parsed;
  const listed = newest(listing);
  const files = await tools.fetchFiles(sourceOf(listing, listed));
  return { action: "details", item: itemFacts({ id, kind: listing.kind, commit: listed.commit, files }) };
}

/** The app's own fetch, check and schema, loaded from this checkout. */
export async function appTools(runner: Awaited<ReturnType<typeof openModuleRunner>>): Promise<AppTools> {
  const core = join(REPO_ROOT, "src", "core", "plugins");
  const { checkListing, treeFiles } = await runner.import<typeof ListingCheck>(join(core, "listingCheck.ts"));
  const { fetchPluginSource } = await runner.import<typeof PluginSource>(join(core, "pluginSource.ts"));
  const { listingSchema } = await runner.import<typeof Listings>(join(REPO_ROOT, "src", "shared", "listings.ts"));
  return {
    checkListing: (source) => checkListing(source, join(REPO_ROOT, "resources", "runbooks")),
    fetchFiles: async ({ repository, commit, folder }) => {
      const workDir = mkdtempSync(join(tmpdir(), "infinitary-registry-"));
      try {
        const fetched = await fetchPluginSource({
          source: "git",
          spec: `${repository}#${commit}`,
          asCommitted: true,
          ...(folder === undefined ? {} : { folder }),
          workDir,
        });
        return await treeFiles(fetched.dir);
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    },
    parseListing: (value) => {
      const read = listingSchema.safeParse(value);
      return read.success
        ? { listing: read.data }
        : { why: read.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ") };
    },
  };
}

async function main() {
  const word = { type: "string" } as const;
  const { values } = parseArgs({ options: { pull: word, report: word, details: word, "pictures-down": word, out: word } });
  const number = Number(values.pull || values.report);
  const down = values["pictures-down"];
  if (!(values.details || down || (Number.isInteger(number) && number > 0)) || !values.out) {
    console.error("Usage: check.ts --pull N|--report N|--details ID|--pictures-down ID --out DIR");
    process.exit(2);
  }
  const gh = gitHub({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  const runner = await openModuleRunner();
  let checked: Checked;
  try {
    const tools = await appTools(runner);
    if (down) checked = { action: "pictures-down", id: down };
    else if (values.details) checked = await checkListed({ gh, id: values.details, tools });
    else checked = await (values.pull ? checkPull : checkReport)({ gh, number, tools });
  } finally {
    await runner.close();
  }
  mkdirSync(values.out, { recursive: true });
  const { input, ...facts } = checked as Extract<Checked, { action: "review" }>;
  writeFileSync(join(values.out, "check.json"), `${JSON.stringify(facts, null, 2)}\n`);
  if (input) writeFileSync(join(values.out, "input.json"), JSON.stringify(input));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `action=${checked.action}\n`);
  console.log(JSON.stringify(facts));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
