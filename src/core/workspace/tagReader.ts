import { Worker } from "node:worker_threads";
import { gitFailure } from "./git";
import {
  fetchTagCommits,
  heldCommits,
  heldCommitTimes,
  holds,
  type ProjectTag,
  projectTags,
  tipsHolding,
} from "./projectTags";

/**
 * How long one expression may take over a project's tag names. An expression
 * is the person's or an agent's and runs on a thread of its own, so a slow
 * one never holds the host; past this the thread is stopped and the read
 * fails.
 */
const MATCH_MS = 1000;

// i18n-exempt: code the matching thread runs
const MATCHER = `const { parentPort, workerData } = require("node:worker_threads");
const pattern = new RegExp(workerData.expression);
parentPort.postMessage(workerData.names.filter((name) => pattern.test(name)));`;

/** The names of `tags` that `expression` matches, on a thread of its own with a time limit. */
function matching(tags: readonly ProjectTag[], expression: string): Promise<Set<string>> {
  const names = tags.map((tag) => tag.name);
  if (!expression || names.length === 0) return Promise.resolve(new Set(names));
  return new Promise((resolve, reject) => {
    const worker = new Worker(MATCHER, { eval: true, workerData: { names, expression } });
    const done = () => {
      clearTimeout(timer);
      void worker.terminate();
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error(`The tag expression "${expression}" timed out after ${MATCH_MS} ms.`));
    }, MATCH_MS);
    worker.once("message", (matched: unknown) => {
      done();
      resolve(new Set(Array.isArray(matched) ? matched.map(String) : []));
    });
    worker.once("error", (caught) => {
      done();
      reject(caught);
    });
  });
}

/**
 * What a task read says of the first tag holding its merge: the tag, null
 * when the project's tags were read and none holds it, or why they could
 * not be read.
 */
export type FirstTagAnswer = { tag: string | null } | { unread: string };

/**
 * How many settled answers the reader keeps: one per wait, the waits of a
 * few hundred open tag-moment tasks and the rules over them, each a few
 * hundred bytes beside the listing it shares with the others.
 */
export const TAG_ANSWERS_KEPT = 2_000;

/** One read of a folder's tags, which the reads made meanwhile share. */
type Listing = {
  tags: ProjectTag[];
  /** Every name with its commit: two listings with the same give every read the same answer. */
  signature: string;
  /** The names each expression matched, worked out once for every read of this listing. */
  matched: Map<string, Promise<Set<string>>>;
};

/** An answer worked out from a listing, and whether a later read of that listing may reuse it. */
/** `at` is the tag's commit time in milliseconds, beside its name. */
type Worked = { tag: string | undefined; at?: number; settled: boolean };

/** An answer's tag with its time, when a tag holds the work and its time is known. */
function answerOf(worked: {
  tag: string | undefined;
  at?: number;
}): { tag: string; at: number } | undefined {
  return worked.tag !== undefined ? { tag: worked.tag, at: worked.at ?? 0 } : undefined;
}

/** A held commit's time, in milliseconds (`heldCommitTimes` reads seconds). */
function timeOf(times: ReadonlyMap<string, number>, commit: string): number {
  return (times.get(commit) ?? 0) * 1000;
}

/**
 * The one reader of which tag first holds merged work (docs/task-record.md,
 * "A tag wait" and "First tag of merged work"), shared by the tag waits and
 * a task's by-key read so both give one answer. It lists the tags of the
 * project's origin, never the folder's own, which its fetches never bring
 * (`projectTags`), and fetches only the commits of matching tags the folder
 * lacks.
 */
export class TagReader {
  /**
   * Each folder's tag listing while it is being read, which every read
   * meanwhile shares: the waits of one look, the rules one tick looks at
   * and a task read at the same moment. It is dropped once read, so the
   * next read lists the tags again.
   */
  private readonly listings = new Map<string, Promise<Listing>>();

  /**
   * Settled answers by folder, expression and commits, with the listing
   * each was worked out from. A commit's history and time never change, so
   * while origin lists the same tags the answer stands and a look asks git
   * nothing more for it; a look made after any tag came, moved or went
   * works it out again. A running app's look asked git about every wait
   * each time: one process per wait every five minutes, all started in one
   * turn (INF-15439).
   */
  private readonly answers = new Map<
    string,
    { signature: string; tag: string | undefined; at?: number }
  >();

  constructor(
    private readonly workspace: {
      oneFetchAtATime(repo: string, fetch: () => Promise<unknown>): Promise<void>;
    },
  ) {}

  /**
   * The earliest tag, by its commit's time, whose name matches `expression`
   * (any name when empty) and whose history holds every commit of
   * `commits`; undefined when none does. Throws when origin's tags or their
   * commits cannot be read, or the expression runs too long.
   */
  async firstHolding(
    folder: string,
    commits: readonly string[],
    expression: string,
  ): Promise<string | undefined> {
    return (await this.firstHoldingAt(folder, commits, expression))?.tag;
  }

  /** `firstHolding`'s tag with its commit's time, in milliseconds. */
  async firstHoldingAt(
    folder: string,
    commits: readonly string[],
    expression: string,
  ): Promise<{ tag: string; at: number } | undefined> {
    const listing = await this.listing(folder);
    const key = [folder, expression, ...[...new Set(commits)].sort()].join("\0");
    const kept = this.answers.get(key);
    if (kept?.signature === listing.signature) {
      // Read again: it moves to the end, last to be dropped.
      this.answers.delete(key);
      this.answers.set(key, kept);
      return answerOf(kept);
    }
    const worked = await this.work(folder, listing, commits, expression);
    if (worked.settled) {
      this.answers.delete(key);
      this.answers.set(key, {
        signature: listing.signature,
        tag: worked.tag,
        ...(worked.at !== undefined ? { at: worked.at } : {}),
      });
      if (this.answers.size > TAG_ANSWERS_KEPT) {
        const oldest = this.answers.keys().next().value;
        if (oldest !== undefined) this.answers.delete(oldest);
      }
    }
    return answerOf(worked);
  }

  /**
   * `firstHolding`'s answer from git. Settled only when every commit and
   * every matching tag's commit is in the folder and its complete history
   * answered every tag at once; a merge not fetched yet, a shallow folder
   * or a failed read is worked out again by the next read.
   */
  private async work(
    folder: string,
    listing: Listing,
    commits: readonly string[],
    expression: string,
  ): Promise<Worked> {
    const names = await this.matching(listing, expression);
    const tags = listing.tags.filter((tag) => names.has(tag.name));
    if (tags.length === 0) return { tag: undefined, settled: true };
    const all = [...commits, ...tags.map((tag) => tag.commit)];
    let heldIds = await heldCommits(folder, all);
    const unfetched = tags.filter((tag) => !heldIds.has(tag.commit));
    if (unfetched.length) {
      // Read again inside the folder's fetch turn: a read at the same time may have fetched them.
      await this.workspace.oneFetchAtATime(folder, async () => {
        const fetched = await heldCommitTimes(
          folder,
          unfetched.map((tag) => tag.commit),
        );
        const missing = unfetched.filter((tag) => !fetched.has(tag.commit)).map((tag) => tag.name);
        if (missing.length) await fetchTagCommits(folder, missing);
      });
      heldIds = await heldCommits(folder, all);
    }
    // A merge commit the folder still lacks is in no tag it holds.
    if (commits.some((commit) => !heldIds.has(commit))) return { tag: undefined, settled: false };
    // Tags and ancestry listings name full ids, where a close may have saved a short one.
    const full = [...new Set(commits.map((commit) => heldIds.get(commit)?.commit ?? commit))];
    const times = new Map([...heldIds].map(([id, { time }]) => [id, time]));
    const present = tags
      .filter((tag) => times.has(tag.commit))
      .sort(
        (a, b) =>
          (times.get(a.commit) ?? 0) - (times.get(b.commit) ?? 0) ||
          // Tags on one commit share a time; numeric name order puts alpha.9 before alpha.10.
          a.name.localeCompare(b.name, "en", { numeric: true }),
      );
    const tips = present.map((tag) => tag.commit);
    const asked = await Promise.all(full.map((commit) => tipsHolding(folder, commit, tips)));
    const held = asked.filter((tipsOf) => tipsOf !== undefined);
    if (held.length === asked.length) {
      const first = present.find((tag) => held.every((tipsOf) => tipsOf.has(tag.commit)));
      return {
        tag: first?.name,
        ...(first ? { at: timeOf(times, first.commit) } : {}),
        settled: present.length === tags.length,
      };
    }
    found: for (const tag of present) {
      for (const commit of full) if (!(await holds(folder, commit, tag.commit))) continue found;
      return { tag: tag.name, at: timeOf(times, tag.commit), settled: false };
    }
    return { tag: undefined, settled: false };
  }

  /**
   * A task read's first tag: `firstHolding` for one merge commit, with a
   * failed read answered as unread, never as no tag.
   */
  async firstTag(folder: string, commit: string, expression: string): Promise<FirstTagAnswer> {
    try {
      return { tag: (await this.firstHolding(folder, [commit], expression)) ?? null };
    } catch (caught) {
      return { unread: gitFailure(caught) };
    }
  }

  /** The folder's tags, listed once for the reads made at the same time. */
  private listing(folder: string): Promise<Listing> {
    const reading = this.listings.get(folder);
    if (reading) return reading;
    const listing = projectTags(folder)
      .then((tags) => ({
        tags,
        signature: tags.map((tag) => `${tag.name} ${tag.commit}`).join("\n"),
        matched: new Map<string, Promise<Set<string>>>(),
      }))
      .finally(() => this.listings.delete(folder));
    this.listings.set(folder, listing);
    return listing;
  }

  /**
   * The names of a listing's tags `expression` matches, on one thread for
   * every read of the listing: a look started a thread for each wait.
   */
  private matching(listing: Listing, expression: string): Promise<Set<string>> {
    const known = listing.matched.get(expression);
    if (known) return known;
    const matched = matching(listing.tags, expression);
    listing.matched.set(expression, matched);
    return matched;
  }
}
