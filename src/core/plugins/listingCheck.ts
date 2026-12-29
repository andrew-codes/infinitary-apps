import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { listingCommitSchema, listingFolderSchema } from "@shared/listings";
import { BUILTIN_SURFACES } from "@shared/surfaces";
import { errorText } from "../personal/errorText";
import { Runbooks } from "../runbooks/runbooks";
import { checkInstallTree, type TreeRefusal } from "./installTree";
import { scanForListing } from "./listingScan";
import { fetchPluginSource, PluginSourceError } from "./pluginSource";

/**
 * Whether a panel or runbook may be listed for others, judged outside the
 * app: the files are fetched and judged by the installer's own code
 * (./pluginSource.ts, ./installTree.ts), as a fresh Infinitary with nothing
 * added would, and then by what a public listing refuses besides
 * (./listingScan.ts). Nothing the files hold runs.
 */

export type ListingSource =
  | { folder: string }
  | { repository: string; commit: string; folder?: string };

export type ListingRefusal = { why: string; file?: string; fix?: string };

export type ListingVerdict =
  | { pass: true; kind: "panel" | "runbook"; id: string; version: string }
  | { pass: false; refusals: ListingRefusal[] };

export async function checkListing(
  source: ListingSource,
  /** The app's built-in runbooks' folder, whose ids no listing may take. */
  builtinRunbooksDir: string,
): Promise<ListingVerdict> {
  const workDir = await mkdtemp(join(tmpdir(), "infinitary-listing-"));
  try {
    return await judge(source, builtinRunbooksDir, workDir);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function judge(
  source: ListingSource,
  builtinRunbooksDir: string,
  workDir: string,
): Promise<ListingVerdict> {
  let fetched: Awaited<ReturnType<typeof fetchPluginSource>>;
  try {
    fetched = await fetchPluginSource({ ...fetchOf(source), workDir });
  } catch (error) {
    const at = error instanceof PluginSourceError ? error.at : undefined;
    return { pass: false, refusals: [{ why: errorText(error), ...at }] };
  }
  const builtins = new Runbooks(builtinRunbooksDir, {
    getRunbookStates: () => ({}),
    setRunbookStates: () => {},
  }).builtins();
  const verdict = await checkInstallTree(fetched.dir, fetched.suggestedId, {
    cacheRoot: join(workDir, "check"),
    reservedIds: async () => BUILTIN_SURFACES.map((surface) => surface.id),
    builtins: () => builtins,
  });
  if ("answer" in verdict) return { pass: false, refusals: [{ why: verdict.answer }] };
  const files = await treeFiles(fetched.dir);
  const refusals: ListingRefusal[] = [];
  if ("refusal" in verdict) refusals.push(said(verdict, fetched.dir));
  const kind = files.some((file) => file.path === "runbook.json") ? "runbook" : "panel";
  refusals.push(...scanForListing(files, kind).map((found) => said(found, fetched.dir)));
  if (refusals.length > 0 || "refusal" in verdict) return { pass: false, refusals };
  const { version } = verdict.kind === "panel" ? verdict.checked : verdict.manifest;
  return { pass: true, kind: verdict.kind, id: verdict.id, version };
}

function fetchOf(source: ListingSource) {
  if (!("repository" in source)) return { source: "path" as const, spec: source.folder };
  const { repository, commit, folder } = source;
  if (!listingCommitSchema.safeParse(commit).success)
    throw new PluginSourceError(`"${commit}" is not a commit's whole 40 characters, in lowercase.`);
  if (folder !== undefined && !listingFolderSchema.safeParse(folder).success)
    throw new PluginSourceError(`"${folder}" is not a folder inside the repository.`);
  return {
    source: "git" as const,
    spec: `${repository}#${commit}`,
    asCommitted: true,
    ...(folder === undefined ? {} : { folder }),
  };
}

/** The refusal as printed: the working copy's own path means nothing to a reader. */
function said({ refusal, plain, file, fix }: TreeRefusal, dir: string): ListingRefusal {
  return { why: (plain ?? refusal).replaceAll(`${dir}${sep}`, ""), file, fix };
}

/** Every file under `dir`, by its path in it, in order. */
export async function treeFiles(dir: string) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  return Promise.all(
    paths.map(async (path) => ({
      path: relative(dir, path).split(sep).join("/"),
      bytes: await readFile(path),
    })),
  );
}
