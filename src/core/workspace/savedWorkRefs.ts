import { existsSync, statSync } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { LostSave, SavedWorkPage } from "../storage/savedWork";
import { git, gitFailure } from "./git";
import {
  AWAY_COPY_REF_PREFIX,
  KEPT_REF_PREFIX,
  keptRefsFor,
  OLDER_KEPT_REF_PREFIX,
} from "./workspaceService";

/**
 * Saved work named again (docs/task-record.md, "Saved work named again"): a
 * closed task's unmerged work is one commit that only its hidden ref names,
 * so a project folder without the ref - as a move of the first mate that
 * carried only branches and tags left it - still holds the work until git's
 * own cleanup deletes it, and nothing can start from it. At each launch the
 * refs the record names and a folder lacks are made again.
 */

/** How many saves one read of the record takes. */
const PAGE = 2_000;

/**
 * Single saves git may refuse in a row before the rest of a project waits for
 * the next launch: a folder git cannot write, such as on a full disk, refuses
 * every one of thousands, each at the cost of a few git runs.
 */
const MAX_REFUSED = 20;

/**
 * What git keeps in a repository's folder while it cleans up there: the first
 * is `git gc`'s own, the second `git maintenance run`'s around any cleanup it starts.
 */
const CLEANUP_LOCKS = ["gc.pid", "objects/maintenance.lock"];

/** The age at which `git gc` takes such a file as left by a cleanup that died. */
const CLEANUP_LOCK_LEFT_MS = 12 * 60 * 60 * 1000;

/** Where the record's saves live, and no other ref does. */
const SAVED_WORK = [KEPT_REF_PREFIX, OLDER_KEPT_REF_PREFIX, AWAY_COPY_REF_PREFIX];
/** A task's id and, on an away copy's ref, the moment it moved. */
const SAVE = /^[A-Za-z0-9_-]+(?:\/[0-9]+)?$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * Reads every save the record names and makes again each ref its project's
 * folder lacks, one project after another. A project that is not here, or
 * whose folder git cannot read or is cleaning up, is passed over until the
 * next launch.
 */
export async function nameSavedWorkAgain(options: {
  page: (after: number, limit: number) => Promise<SavedWorkPage>;
  /** The folder of a project's repository here, the default workspace's for null. */
  folderOf: (repoId: string | null) => string | undefined;
  signal: AbortSignal;
  log: (line: string) => void;
}): Promise<void> {
  const { page, folderOf, signal, log } = options;
  // Each project is looked up once: a lookup reads the record on the main thread.
  const folders = new Map<string | null, string | undefined>();
  const byFolder = new Map<string, Map<string, string>>();
  for (let after: number | null = 0; after !== null && !signal.aborted; ) {
    const { saves, next }: SavedWorkPage = await page(after, PAGE);
    for (const { repoId, ref, sha } of saves) {
      if (!folders.has(repoId)) folders.set(repoId, folderOf(repoId));
      const folder = folders.get(repoId);
      if (!folder || !savesWork(ref) || !COMMIT.test(sha)) continue;
      const refs = byFolder.get(folder) ?? new Map<string, string>();
      byFolder.set(folder, refs);
      // A task saved again has its newest save last, in its place by age too.
      refs.delete(ref);
      refs.set(ref, sha);
    }
    after = next;
  }
  for (const [folder, refs] of byFolder) {
    if (signal.aborted) return;
    if (!existsSync(join(folder, ".git"))) continue;
    try {
      const { made, left } = await makeMissingRefs(folder, refs, signal);
      if (made || left)
        // i18n-exempt: a log line
        log(`[workspace] saved work named again in ${folder}: ${made} made, ${left} left`);
    } catch (caught) {
      if (signal.aborted) return;
      // i18n-exempt: a log line
      log(`[workspace] saved work in ${folder} was not looked at: ${gitFailure(caught)}`);
    }
  }
}

/**
 * Finds again where the work of `lost` tasks was saved, whose records no
 * longer say: the ref a close saves on is named by the task's id, so the
 * project's folder still answers. Only a commit made at or after the task's
 * close is its save; an older one is from before the task was opened again
 * or moved, and its last copy may have held nothing that was not merged.
 */
export async function findLostSaves(options: {
  lost: readonly LostSave[];
  folderOf: (repoId: string | null) => string | undefined;
  found: (taskId: string, save: { ref: string; sha: string }) => void;
  signal: AbortSignal;
  log: (line: string) => void;
}): Promise<void> {
  const { lost, folderOf, found, signal, log } = options;
  for (const repoId of new Set(lost.map((task) => task.repoId))) {
    if (signal.aborted) return;
    const folder = folderOf(repoId);
    if (!folder) continue;
    const here = await access(join(folder, ".git")).then(
      () => true,
      () => false,
    );
    if (!here) continue;
    try {
      const listed = await git(
        folder,
        [
          "for-each-ref",
          // i18n-exempt: git's own format, never shown to a person
          "--format=%(refname) %(objectname) %(committerdate:unix)",
          KEPT_REF_PREFIX,
          OLDER_KEPT_REF_PREFIX,
        ],
        { signal },
      );
      const saves = new Map(
        listed.split("\n").map((line) => {
          const [ref = "", sha = "", madeAt = ""] = line.split(" ");
          return [ref, { ref, sha, madeAt: Number(madeAt) }] as const;
        }),
      );
      for (const { taskId, closedAt } of lost.filter((task) => task.repoId === repoId)) {
        const save = keptRefsFor(taskId)
          .map((ref) => saves.get(ref))
          .find((each) => each !== undefined);
        // Git keeps whole seconds.
        if (save && COMMIT.test(save.sha) && save.madeAt >= Math.floor(closedAt / 1000))
          found(taskId, { ref: save.ref, sha: save.sha });
      }
    } catch (caught) {
      if (signal.aborted) return;
      // i18n-exempt: a log line
      log(`[workspace] saved work in ${folder} was not looked for: ${gitFailure(caught)}`);
    }
  }
}

/**
 * Whether a name from the record is a saved-work ref: git reads the names
 * here a line at a time, so nothing else may reach it.
 */
function savesWork(ref: string): boolean {
  const prefix = SAVED_WORK.find((each) => ref.startsWith(each));
  return prefix !== undefined && SAVE.test(ref.slice(prefix.length));
}

/**
 * Makes each ref of `refs` (a ref to the commit it names, oldest first) that
 * this repository lacks and whose commit it holds whole, and changes nothing
 * else. Git itself refuses to make a ref whose name is taken, so one another
 * program makes meanwhile stays as it was made. A commit missing any file or
 * any part of its history gets no ref: a ref to it would fail every later
 * cleanup and copy of the person's repository. So would one made midway
 * through a cleanup, which read the refs before this one and deletes what none
 * of them named, so it makes none while git cleans up there. Answers how many
 * it made, and how many it left missing.
 */
export async function makeMissingRefs(
  repoDir: string,
  refs: ReadonlyMap<string, string>,
  signal?: AbortSignal,
): Promise<{ made: number; left: number }> {
  const stop = signal ? { signal } : {};
  const there = new Set(
    (await git(repoDir, ["for-each-ref", "--format=%(refname)", ...SAVED_WORK], stop)).split("\n"),
  );
  const missing = [...refs].filter(([ref]) => !there.has(ref)).reverse();
  if (!missing.length) return { made: 0, left: 0 };
  await refuseDuringCleanup(repoDir);
  const files = await savedWorkFiles(repoDir);
  // `--exclude-promisor-objects` also keeps git from asking a partial clone's
  // host for what is not here.
  const held = new Set(
    (
      await git(
        repoDir,
        [
          "rev-list",
          "--no-walk=unsorted",
          "--ignore-missing",
          "--exclude-promisor-objects",
          "--stdin",
        ],
        { input: lines(missing.map(([, sha]) => sha)), ...stop },
      )
    ).split("\n"),
  );
  const whole = await taken(
    missing.filter(([ref, sha]) => held.has(sha) && !files.has(ref)),
    (some) =>
      git(
        repoDir,
        [
          "rev-list",
          "--objects",
          "--quiet",
          "--ignore-missing",
          "--exclude-promisor-objects",
          "--stdin",
          "--not",
          "--all",
        ],
        { input: lines(some.map(([, sha]) => sha)), ...stop },
      ),
    signal,
  );
  // Asked again: one may have started since, beside a check that takes seconds.
  if (whole.length) await refuseDuringCleanup(repoDir);
  // No signal here: a transaction stopped halfway leaves git's lock files.
  const made = await taken(
    whole,
    (some) =>
      // i18n-exempt: git's own log of the ref
      git(repoDir, ["update-ref", "--no-deref", "-m", "name saved work again", "--stdin"], {
        input: lines(some.map(([ref, sha]) => `create ${ref} ${sha}`)),
      }),
    signal,
  );
  return { made: made.length, left: missing.length - made.length };
}

/**
 * Every saved-work name that holds a file of its own. Git lists no link to a
 * branch that is not there, and an older one (2.43) makes a ref over it.
 */
async function savedWorkFiles(repoDir: string): Promise<Set<string>> {
  const gitDir = await git(repoDir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const found = await Promise.all(
    SAVED_WORK.map((prefix) =>
      readdir(join(gitDir, prefix), { recursive: true, withFileTypes: true }).catch(
        (caught: NodeJS.ErrnoException) => {
          if (caught.code === "ENOENT") return [];
          throw caught;
        },
      ),
    ),
  );
  return new Set(
    found
      .flat()
      // Git itself clears an empty folder at a name it makes a ref of.
      .filter((entry) => !entry.isDirectory())
      .map((entry) => relative(gitDir, join(entry.parentPath, entry.name)).split(sep).join("/")),
  );
}

/** Throws while git cleans up in this repository, whoever started it. */
async function refuseDuringCleanup(repoDir: string): Promise<void> {
  const locks = await git(repoDir, [
    "rev-parse",
    "--path-format=absolute",
    ...CLEANUP_LOCKS.flatMap((lock) => ["--git-path", lock]),
  ]);
  const cleaning = locks.split("\n").some((lock) => {
    const madeAt = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
    return madeAt !== undefined && Date.now() - madeAt < CLEANUP_LOCK_LEFT_MS;
  });
  // i18n-exempt: a log line
  if (cleaning) throw new Error("git is cleaning up there");
}

const lines = (all: readonly string[]): string => all.map((line) => `${line}\n`).join("");

/**
 * The items `run` takes, which takes a list whole or not at all: all of them
 * at once, or, of a list it refuses, each half in turn, down to the single
 * ones it refuses, so one save git cannot use holds up no other.
 */
async function taken<T>(
  items: readonly T[],
  run: (some: readonly T[]) => Promise<unknown>,
  signal: AbortSignal | undefined,
): Promise<T[]> {
  let refused = 0;
  const each = async (some: readonly T[]): Promise<T[]> => {
    if (!some.length || refused >= MAX_REFUSED || signal?.aborted) return [];
    try {
      await run(some);
      refused = 0;
      return [...some];
    } catch {
      if (some.length === 1) {
        refused += 1;
        return [];
      }
      const half = Math.ceil(some.length / 2);
      return [...(await each(some.slice(0, half))), ...(await each(some.slice(half)))];
    }
  };
  return each(items);
}
