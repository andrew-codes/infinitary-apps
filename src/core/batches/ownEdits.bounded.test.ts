import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { OwnEdits, ownVersion } from "./ownEdits";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): every pair below runs real git.
vi.setConfig({ testTimeout: 90_000 });

// Intent: INF-17168's ask, from INF-17152's finding that one old change held back every change
// after it: a clashing change waits for an earlier rebuild only when their own edits clash,
// generated files left out (docs/forge.md, "A change rebuilt while it waits"). As one rule: two
// waiting changes clash by their own edits exactly when both edit the same place themselves,
// whatever newer work of the default branch or work of other changes their versions carry, and a
// place in a generated file counts only where batches do not write those files again.
// Bounded check: every pair of changes over the places, starts and newer work below.

const PLACES = ["top", "end", "generated"] as const;
type Place = (typeof PLACES)[number];

/** Two places of one file, far enough apart that git reads them as separate edits, and one generated file. */
const PAGE = "src/page.ts";
const BUILT = "src/page.generated.ts";

/** What each place says in one version. */
type Texts = Record<Place, string>;
const BEFORE: Texts = { top: "before", end: "before", generated: "before" };

const wrote = (texts: Texts, places: readonly Place[], text: string): Texts =>
  Object.fromEntries(
    PLACES.map((place) => [place, places.includes(place) ? text : texts[place]]),
  ) as Texts;

/** What a change edits itself. */
const EDITS: Place[][] = [["top"], ["end"], ["generated"], ["top", "generated"]];

/** What the default branch changed since the old changes started. */
const NEWER: Place[][] = [[], ["top"], ["top", "end", "generated"]];

/** What the batch's other changes edit, in each version a change was rebuilt on. */
const OTHERS: Place[] = ["top", "generated"];

/**
 * Where a change starts: the default branch as it was or is now, a batch version made from
 * either, a batch version it then brought up to the default branch as it is now, or the default
 * branch as it is now while its record still names a batch version it no longer holds.
 */
const STARTS = [
  "old main",
  "new main",
  "batch on old main",
  "batch on new main",
  "batch, then new main",
  "new main, no longer on its batch",
] as const;
type Start = (typeof STARTS)[number];

/** One more start, for the second change of a pair: a batch version that carries the first change itself. */
type Change = { edits: Place[]; start: Start | "batch carrying the other" };
type Pushed = Change & { head: string; carried?: string };

const CHANGES = STARTS.flatMap((start) => EDITS.map((edits) => ({ edits, start })));

/** One repository holding every version of one case of newer work, written by git fast-import. */
class Versions {
  private readonly out: string[] = [];
  private mark = 0;

  commit(texts: Texts, from: number[], also = ""): number {
    this.mark += 1;
    const [parent, merged] = from;
    const files = {
      ".gitattributes": `${BUILT} linguist-generated\n`,
      [PAGE]: `top: ${texts.top}\n${"-\n".repeat(9)}end: ${texts.end}\n`,
      [BUILT]: `${texts.generated}\n`,
      "src/other.ts": `${also}\n`,
    };
    this.out.push(
      `commit refs/versions/${this.mark}`,
      `mark :${this.mark}`,
      "committer Ada Crew <ada@example.com> 0 +0000",
      "data 1",
      "x",
      ...(parent === undefined ? [] : [`from :${parent}`]),
      ...(merged === undefined ? [] : [`merge :${merged}`]),
    );
    for (const [path, text] of Object.entries(files))
      this.out.push(`M 100644 inline ${path}`, `data ${Buffer.byteLength(text)}`, text);
    this.out.push("");
    return this.mark;
  }

  /** The repository's folder, and each version's commit by its mark. */
  written(): { dir: string; head: (mark: number) => string } {
    const dir = join(scratchDir("infinitary-own-edits-"), "repo");
    execFileSync("git", ["init", "--quiet", dir]);
    execFileSync("git", ["-C", dir, "fast-import", "--quiet"], {
      input: `${this.out.join("\n")}\n`,
    });
    const heads = new Map(
      execFileSync("git", ["-C", dir, "for-each-ref", "--format=%(refname:lstrip=2) %(objectname)"])
        .toString()
        .trim()
        .split("\n")
        .map((line) => line.split(" ") as [string, string]),
    );
    return { dir, head: (mark) => heads.get(String(mark)) as string };
  }
}

/** Every change as the first and as the second of a pair: the two write different words. */
function project(newer: Place[]) {
  const versions = new Versions();
  const oldTexts = BEFORE;
  const newTexts = wrote(BEFORE, newer, "newer");
  const oldMain = versions.commit(oldTexts, []);
  const newMain = versions.commit(newTexts, [oldMain], "newer");
  const oldBatchTexts = wrote(oldTexts, OTHERS, "others");
  const newBatchTexts = wrote(newTexts, OTHERS, "others");
  const oldBatch = versions.commit(oldBatchTexts, [oldMain]);
  const newBatch = versions.commit(newBatchTexts, [newMain], "newer");

  type Marks = { head: number; carried?: number };
  const push = ({ edits, start }: { edits: Place[]; start: Start }, side: string): Marks => {
    const on = (texts: Texts, from: number[], also: string) =>
      versions.commit(wrote(texts, edits, side), from, also);
    switch (start) {
      case "old main":
        return { head: on(oldTexts, [oldMain], "") };
      case "new main":
        return { head: on(newTexts, [newMain], "newer") };
      case "batch on old main":
        return { head: on(oldBatchTexts, [oldBatch], ""), carried: oldBatch };
      case "batch on new main":
        return { head: on(newBatchTexts, [newBatch], "newer"), carried: newBatch };
      case "new main, no longer on its batch":
        return { head: on(newTexts, [newMain], "newer"), carried: oldBatch };
      case "batch, then new main": {
        const rebuilt = on(oldBatchTexts, [oldBatch], "");
        const both = wrote(wrote(newTexts, OTHERS, "others"), resolved(newer), `${side} settled`);
        return { head: on(both, [rebuilt, newMain], "newer"), carried: oldBatch };
      }
    }
  };
  const firsts = CHANGES.map((change) => ({ change, at: push(change, "first") }));
  const seconds = CHANGES.map((change) => ({ change, at: push(change, "second") }));
  const pairs: { change: Change; at: Marks }[][] = firsts.flatMap((first, i) =>
    seconds.slice(i).map((second) => [first, second]),
  );
  for (const first of firsts) {
    const { edits, start } = first.change;
    if (start !== "old main" && start !== "new main") continue;
    const [texts, main, also] =
      start === "old main" ? [oldTexts, oldMain, ""] : [newTexts, newMain, "newer"];
    const carrying = wrote(texts, edits, "first");
    const carried = versions.commit(carrying, [main], also);
    for (const own of EDITS) {
      const at = {
        head: versions.commit(wrote(carrying, own, "second"), [carried], also),
        carried,
      };
      const second = { change: { edits: own, start: "batch carrying the other" as const }, at };
      pairs.push([first, second], [second, first]);
    }
  }
  const { dir, head } = versions.written();
  const pushed = ({ change, at }: { change: Change; at: Marks }): Pushed => ({
    ...change,
    head: head(at.head),
    ...(at.carried === undefined ? {} : { carried: head(at.carried) }),
  });
  return {
    dir,
    main: head(newMain),
    pairs: pairs.map((pair) => pair.map(pushed) as [Pushed, Pushed]),
  };
}

/** Where both the batch's other changes and newer work edited one place, the change bringing them together settled it. */
const resolved = (newer: Place[]) => OTHERS.filter((place) => newer.includes(place));

/** What a change edits itself, worked out from the case: its edits, and each clash it settled. */
const ownPlaces = ({ edits, start }: Change, newer: Place[]) =>
  start === "batch, then new main" ? [...edits, ...resolved(newer)] : edits;

function expected(first: Change, second: Change, newer: Place[], regenerates: boolean): boolean {
  const theirs = ownPlaces(second, newer);
  return ownPlaces(first, newer).some(
    (place) => theirs.includes(place) && !(regenerates && place === "generated"),
  );
}

/** Run every job, a few at once: each waits on git, never on this process. */
async function together(jobs: (() => Promise<void>)[]): Promise<void> {
  const left = [...jobs];
  const lane = async () => {
    for (let job = left.shift(); job; job = left.shift()) await job();
  };
  await Promise.all(Array.from({ length: 6 }, lane));
}

describe("whether two waiting changes clash by their own edits", () => {
  it.each(NEWER.flatMap((newer) => [true, false].map((regenerates) => ({ newer, regenerates }))))(
    "answers exactly as the rule says for every pair, with newer work in $newer and batches writing generated files again: $regenerates",
    async ({ newer, regenerates }) => {
      const { dir, main, pairs } = project(newer);
      const ownEdits = new OwnEdits(dir, regenerates);
      const read = ({ head, carried }: Pushed) => ownVersion(dir, main, head, carried);
      const wrong: string[] = [];
      await together(
        pairs.map(([first, second]) => async () => {
          const clash = await ownEdits.clash(await read(first), await read(second));
          if (clash !== expected(first, second, newer, regenerates))
            wrong.push(
              `${first.edits.join("+")} from ${first.start} / ${second.edits.join("+")} from ${second.start}: ${clash}`,
            );
        }),
      );
      expect(wrong).toEqual([]);
      // Every pair of the 24 changes, each with itself included, and 32 of a change and one built
      // on it, each way round.
      expect(pairs).toHaveLength(364);
    },
  );
});
