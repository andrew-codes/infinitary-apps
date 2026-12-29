import {
  PROJECT_FILE_CHANGES_KEPT,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FOLDER,
  PROJECT_SETTINGS_PATH,
  type ProjectFileBlob,
  type ProjectFileChange,
  type ProjectSettingChange,
  panelFolderOf,
  projectSettingChanges,
  runbookFolderOf,
  settingsOf,
} from "@shared/projectFiles";
import { resolveCommit } from "../workspace/changeReading";
import { git } from "../workspace/git";
import { rewrittenRange } from "../workspace/landedRange";

/**
 * A repository's `.infinitary` folder as committed at one version
 * (docs/project-files.md, "Reading the files"): every file under it by
 * path, with its text, or why its text is not taken. Only git's object
 * store is read, never the checked-out folder, so uncommitted edits and
 * other branches never reach a rule.
 */
export async function readProjectFolder(
  repoDir: string,
  commit: string,
): Promise<Map<string, ProjectFileBlob>> {
  const listing = await git(
    repoDir,
    ["ls-tree", "-r", "-z", "--long", commit, "--", `${PROJECT_FOLDER}/`],
    { trim: false },
  );
  const files = new Map<string, ProjectFileBlob>();
  for (const entry of listing.split("\0")) {
    if (!entry) continue;
    // `<mode> <type> <object> <size>\t<path>`; a submodule's size is `-`.
    const tab = entry.indexOf("\t");
    const [, type, object, size] = entry.slice(0, tab).trim().split(/\s+/);
    const path = entry.slice(tab + 1);
    // A runbook's or panel's folder is read whole as its own (`runbookFolders.ts`), within the installer's bounds.
    if (runbookFolderOf(path) !== undefined || panelFolderOf(path) !== undefined) continue;
    if (type !== "blob" || !object) {
      files.set(path, { notText: true });
      continue;
    }
    if (Number(size) > PROJECT_FILE_MAX_BYTES) {
      files.set(path, { tooLarge: true });
      continue;
    }
    const text = await git(repoDir, ["cat-file", "blob", object], { trim: false });
    // A NUL or a byte that is not UTF-8 (read back as U+FFFD) is no text file.
    files.set(path, text.includes("\0") || text.includes("�") ? { notText: true } : { text });
  }
  return files;
}

/**
 * The commits between `from` and `to` that touched any of `paths`, newest
 * first; undefined when `from` is not an ancestor of `to`, such as after the
 * default branch was rewritten.
 */
export async function commitsTouching(
  repoDir: string,
  from: string,
  to: string,
  paths: readonly string[],
): Promise<string[] | undefined> {
  if (from === to) return [];
  const ancestor = await git(repoDir, ["merge-base", "--is-ancestor", from, to]).then(
    () => true,
    () => false,
  );
  if (!ancestor) return undefined;
  const out = await git(repoDir, ["rev-list", `${from}..${to}`, "--", ...paths]);
  return out.split("\n").filter(Boolean);
}

/**
 * The commits a merge that counts as the captain's brought onto the default
 * branch: for a local land or a plain Git host's push, every commit from
 * the one the branch stood at before, `from`, to `sha`. For a GitHub rebase
 * with a distinct `source`, count the matching suffix or just the confirmed
 * tip if the source is missing or unmatched. Otherwise count a merge's
 * second side or the single squash or batch commit. An absent tip returns
 * undefined so the approval cache retries after a fetch.
 */
export async function commitsLanded(
  repoDir: string,
  sha: string,
  from?: string,
  source?: string,
): Promise<string[] | undefined> {
  if (from) {
    if (source && source !== sha) {
      const commits = await rewrittenRange(repoDir, from, sha, source).catch(() => undefined);
      if (commits?.length) return commits;
      return (await resolveCommit(repoDir, sha)) ? [sha] : undefined;
    }
    const out = await git(repoDir, ["rev-list", `${from}..${sha}`]).catch(() => undefined);
    return out?.split("\n").filter(Boolean);
  }
  const parents = await git(repoDir, ["rev-list", "--parents", "-n", "1", sha]).catch(() => "");
  const [self, first, ...rest] = parents.split(/\s+/).filter(Boolean);
  if (!self) return undefined;
  if (!first || rest.length === 0) return [self];
  const out = await git(repoDir, ["rev-list", `${first}..${self}`]).catch(() => "");
  return out.split("\n").filter(Boolean);
}

/**
 * What a change does under `.infinitary/` between two versions, for its
 * merge card's line (docs/project-files.md, "On a merge card"). A rename
 * reads as a removal and an addition, since the file name is the rule's key.
 */
export async function projectFileChanges(
  repoDir: string,
  base: string,
  head: string,
): Promise<ProjectFileChange[]> {
  const out = await git(
    repoDir,
    ["diff", "--name-status", "-z", "--no-renames", base, head, "--", `${PROJECT_FOLDER}/`],
    { trim: false },
  );
  const parts = out.split("\0");
  const changes: ProjectFileChange[] = [];
  for (let at = 0; at + 1 < parts.length && changes.length < PROJECT_FILE_CHANGES_KEPT; at += 2) {
    const status = parts[at];
    const path = parts[at + 1];
    if (!status || !path) continue;
    changes.push({ path, change: status === "A" ? "add" : status === "D" ? "remove" : "edit" });
  }
  return changes;
}

/**
 * What a change does under `.infinitary/` between two versions, for its
 * merge card's line (docs/project-files.md, "On a merge card"): each file it
 * touches, and each setting it changes when it touches `settings.json`.
 */
export async function projectFolderChanges(
  repoDir: string,
  base: string,
  head: string,
): Promise<{ projectFiles?: ProjectFileChange[]; projectSettings?: ProjectSettingChange[] }> {
  const projectFiles = await projectFileChanges(repoDir, base, head);
  const projectSettings = projectFiles.some((one) => one.path === PROJECT_SETTINGS_PATH)
    ? await projectSettingsChanges(repoDir, base, head)
    : undefined;
  return {
    ...(projectFiles.length ? { projectFiles } : {}),
    ...(projectSettings?.length ? { projectSettings } : {}),
  };
}

/**
 * What a change does to each setting `settings.json` sets between two
 * versions; undefined when either version's file is faulty, so the line
 * names only the file.
 */
export async function projectSettingsChanges(
  repoDir: string,
  base: string,
  head: string,
): Promise<ProjectSettingChange[] | undefined> {
  const [before, after] = await Promise.all(
    [base, head].map(async (commit) => {
      const folder = await readProjectFolder(repoDir, commit);
      return settingsOf(folder.get(PROJECT_SETTINGS_PATH));
    }),
  );
  if (!before || !after || !("settings" in before) || !("settings" in after)) return undefined;
  return projectSettingChanges(before.settings, after.settings);
}
