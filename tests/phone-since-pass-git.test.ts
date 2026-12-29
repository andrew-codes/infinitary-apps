import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  before,
  diffHunks,
  editsSince,
  GENERATED_CONTRACT,
  ownEdits,
  type PartTable,
  partReach,
  sinceDiff,
  UI_TESTS,
} from "../scripts/affected-phone";

// Five times the fastest of five runs on a Mac, 1.3 s, for sixty cases each diffed three times by git
// (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });

// Fix 4 of the daily velocity review, the captain's "After a pass, let a phone request find its last pass itself and
// compare words and test edits only since that pass".
// Formal verification, property: for any set of edits to a real phone test file, some made before a pass and kept as
// they were, some revised (a line gained, a line lost, or two lines trading places), some added after it, the diff read
// after the pass keeps exactly the edits made or revised since the pass, and undoing it from the file now gives the file
// with only the proven edits applied, each removed line at its hunk's old start. Each case is diffed by git, as the
// chooser reads it.
describe("a diff read after a pass, over generated edits", () => {
  const original = readFileSync(
    "ios/Infinitary/InfinitaryUITests/PhoneJourney+Sample.swift",
    "utf8",
  ).split("\n");
  // Lines whose text appears once in the file, so a removal git reports is the one the case made.
  const once = original
    .map((line, at) => ({ line, at }))
    .filter(({ line }) => line.trim() && original.filter((each) => each === line).length === 1)
    .map(({ at }) => at);
  type Edit = { at: number; removed: number; added: string[] };
  const apply = (edits: Edit[]) => {
    const lines = [...original];
    for (const edit of [...edits].sort((a, b) => b.at - a.at))
      lines.splice(edit.at, edit.removed, ...edit.added);
    return lines.join("\n");
  };
  let folder = "";
  const path = "ios/Infinitary/InfinitaryUITests/PhoneJourney+Sample.swift";
  const diff = (from: string, to: string, fullIndex = false) => {
    writeFileSync(join(folder, "from"), from);
    writeFileSync(join(folder, "to"), to);
    let text = "";
    try {
      execFileSync(
        "git",
        [
          "diff",
          "--no-index",
          "-U0",
          "--no-renames",
          ...(fullIndex ? ["--full-index"] : []),
          "from",
          "to",
        ],
        { cwd: folder, encoding: "utf8" },
      );
    } catch (error) {
      // git diff --no-index ends with status 1 when the files differ.
      text = (error as { stdout: string }).stdout;
    }
    return text.replaceAll("a/from", `a/${path}`).replaceAll("b/to", `b/${path}`);
  };

  it("keeps the edits since the pass and rebuilds the file with only the proven ones", () => {
    folder = mkdtempSync(join(tmpdir(), "phone-since-pass-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    let seed = 20261203;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    let unique = 0;
    const fresh = () => `        let probe${unique++} = "${unique}"`;
    const revisions = { gained: 0, lost: 0, traded: 0 };
    const revised = (edit: Edit): Edit => {
      const [first, second, ...rest] = edit.added;
      const pick = random();
      if (second !== undefined && pick < 0.4) {
        revisions.traded++;
        return { ...edit, added: [second, first!, ...rest] };
      }
      if (second !== undefined && pick < 0.7) {
        revisions.lost++;
        return { ...edit, added: edit.added.slice(1) };
      }
      revisions.gained++;
      return { ...edit, added: [...edit.added, fresh()] };
    };
    for (let index = 0; index < 60; index++) {
      // Edits at distinct lines with at least two untouched lines between, so git reports each as its own hunk.
      const starts = once
        .filter(() => random() < 0.12)
        .filter((at, place, all) => place === 0 || at - all[place - 1]! > 3);
      const edits = starts
        .map((at): Edit & { kind: "proven" | "revised" | "new" } => {
          const kind = (["proven", "revised", "new"] as const)[Math.floor(random() * 3)]!;
          return {
            at,
            kind,
            removed: random() < 0.5 ? 1 : 0,
            added: Array.from(
              { length: Math.floor(random() * 3) + (random() < 0.5 ? 0 : 1) },
              fresh,
            ),
          };
        })
        .filter((edit) => edit.removed || edit.added.length);
      const atPass = edits.filter((edit) => edit.kind !== "new");
      const now = edits.map((edit) => (edit.kind === "revised" ? revised(edit) : edit));
      const proven = edits.filter((edit) => edit.kind === "proven");
      const base = original.join("\n");
      const changeDiff = diff(base, apply(now));
      const read = sinceDiff(
        changeDiff,
        diff(base, apply(atPass), true),
        diff(base, apply(now), true),
      );
      const hunks = diffHunks(read).get(path) ?? [];
      expect(hunks.length, `case ${index}`).toBe(now.length - proven.length);
      const rebuilt = before(apply(now), hunks);
      expect(rebuilt, `case ${index}`).toBe(apply(proven));
      // The words and generated-file readers read each removed line at its hunk's old start in the rebuilt file.
      const lines = rebuilt.split("\n");
      for (const hunk of hunks)
        expect(
          lines.slice(hunk.oldStart - 1, hunk.oldStart - 1 + hunk.removed.length),
          `case ${index}`,
        ).toEqual(hunk.removed);
    }
    for (const [kind, count] of Object.entries(revisions)) expect(count, kind).toBeGreaterThan(20);
  });
});

// docs/testing.md, "What a task branch requests": a phone request made after only bringing the branch up to date checks
// none, and checks each edit the change made since its pass, whatever else in the same file is newer.
// Formal verification, bounded: every block of up to three lines the change adds or removes, each line one of two texts,
// between up to two of main's lines above and below, those lines free to differ between the pass and now. A block and
// its neighbors then share lines at either end, which is what lets git draw it from another line. Each edit is drawn by
// git, as the chooser reads it.
describe("an edit read at its pass and after the branch was brought up to date", () => {
  /** Every text of up to `most` lines, each line one letter of `letters`. */
  const texts = (most: number, letters: string) => {
    const all = [""];
    for (const text of all) if (text.length < most) all.push(...[...letters].map((l) => text + l));
    return all;
  };
  type Edit = { before: string; after: string };
  type Case = { since: Edit; now: Edit };
  /** The change's edit at the pass and now, file N being case N's, each drawn by git, and the reader of their files. */
  const drawnByGit = (cases: Case[]) => {
    const folder = mkdtempSync(join(tmpdir(), "phone-own-edits-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const lines = (text: string) => [...text].map((letter) => `${letter}\n`).join("");
    const named = new Map<string, number>();
    for (const { since, now } of cases)
      for (const edit of [since, now]) {
        const name = `${edit.before}>${edit.after}`;
        if (!named.has(name)) named.set(name, named.size);
      }
    for (const side of ["a", "b"]) mkdirSync(join(folder, side));
    for (const [name, file] of named) {
      const [from, to] = name.split(">") as [string, string];
      writeFileSync(join(folder, "a", String(file)), lines(from));
      writeFileSync(join(folder, "b", String(file)), lines(to));
    }
    const { stdout } = spawnSync(
      "git",
      ["diff", "--no-index", "--no-prefix", "-U0", "--full-index", "--no-renames", "a", "b"],
      { cwd: folder, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    const drawn = new Map(
      stdout
        .split(/^(?=diff --git )/m)
        .map((section) => [Number(/^diff --git a\/(\d+)/.exec(section)?.[1]), section]),
    );
    expect(drawn.size).toBe(named.size);
    const read = (edit: Edit, file: number) =>
      drawn
        .get(named.get(`${edit.before}>${edit.after}`)!)!
        .replace(/^(diff --git a\/)\d+( b\/)\d+/, `$1${file}$2${file}`)
        .replace(/^(--- a\/|\+\+\+ b\/)\d+$/gm, `$1${file}`);
    const sides = ({ before: from, after: to }: Edit) => ({
      before: lines(from),
      after: lines(to),
    });
    return {
      since: cases.map(({ since }, file) => read(since, file)).join(""),
      now: cases.map(({ now }, file) => read(now, file)).join(""),
      read: (file: string) => ({
        since: sides(cases[Number(file)]!.since),
        now: sides(cases[Number(file)]!.now),
      }),
    };
  };
  /** The cases whose edit ownEdits counts. */
  const counted = (cases: Case[]) => {
    const { since, now, read } = drawnByGit(cases);
    return ownEdits(since, now, read).map((file) => cases[Number(file)]!);
  };
  /** The lines sinceDiff keeps of each case's edit, in the order git lists them. */
  const kept = (cases: Case[]) => {
    const { since, now, read } = drawnByGit(cases);
    return sinceDiff(now, since, now, read)
      .split(/^(?=diff --git )/m)
      .map((section) =>
        section
          .split("\n")
          .filter((line) => /^[+-]\w$/.test(line))
          .map((line) => line.slice(1))
          .join(""),
      );
  };
  /** An edit that adds lines, then the one that removes them. */
  const bothWays = (added: Case) => {
    const reversed = (edit: Edit) => ({ before: edit.after, after: edit.before });
    return [added, { since: reversed(added.since), now: reversed(added.now) }];
  };
  /** Both edits of a block between main's lines: adding it, then removing it. */
  const both = (atPass: string[], now: string[]) => {
    const [above, block, below] = atPass as [string, string, string];
    const [aboveNow, blockNow, belowNow] = now as [string, string, string];
    return bothWays({
      since: { before: above + below, after: above + block + below },
      now: { before: aboveNow + belowNow, after: aboveNow + blockNow + belowNow },
    });
  };

  /** The same block at the pass and now, between up to `most` of main's lines above and below it. */
  const sameBlock = (most: number) => {
    const around = texts(most, "ab");
    return texts(3, "ab")
      .slice(1)
      .flatMap((block) =>
        around.flatMap((above) =>
          around.flatMap((below) =>
            around.flatMap((aboveNow) =>
              around.flatMap((belowNow) =>
                both([above, block, below], [aboveNow, block, belowNow]),
              ),
            ),
          ),
        ),
      );
  };
  /**
   * A block whose own two lines trade places. `x` and `y` are the change's own lines, in no line of main's; `a` stands
   * in both, as a closing tag does.
   */
  const tradedBlock = () => {
    const around = texts(1, "ab");
    const blocks = texts(4, "axy").filter((text) => /^a*xa*ya*$/.test(text));
    const traded = (block: string) => block.replace("x", "z").replace("y", "x").replace("z", "y");
    return blocks.flatMap((block) =>
      around.flatMap((above) =>
        around.flatMap((below) =>
          around.flatMap((aboveNow) =>
            around.flatMap((belowNow) =>
              both([above, block, below], [aboveNow, traded(block), belowNow]),
            ),
          ),
        ),
      ),
    );
  };

  it("counts nothing for the same block, whatever main put around it", () => {
    const cases = sameBlock(2);
    expect(cases.length).toBe(14 * 7 ** 4 * 2);
    expect(counted(cases)).toEqual([]);
  });

  it("counts a block whose own two lines trade places, whatever main put around it", () => {
    const cases = tradedBlock();
    expect(cases.length).toBe(10 * 3 ** 4 * 2);
    expect(counted(cases)).toHaveLength(cases.length);
  });

  /** The same edits with a line `n` the change also edits now, past a line `t` of main's below them or above them. */
  const besideNewer = (cases: Case[]) =>
    cases.flatMap(({ since, now }) => {
      // An edit adds its own lines or removes them, and `n` goes the same way.
      const adds = now.after.length > now.before.length;
      const [before, after] = adds ? ["", "n"] : ["n", ""];
      return [
        {
          since: { before: `${since.before}t`, after: `${since.after}t` },
          now: { before: `${now.before}t${before}`, after: `${now.after}t${after}` },
        },
        {
          since: { before: `t${since.before}`, after: `t${since.after}` },
          now: { before: `${before}t${now.before}`, after: `${after}t${now.after}` },
        },
      ];
    });

  it("leaves out the same block beside a newer edit, whatever main put around it", () => {
    const cases = besideNewer(sameBlock(1));
    expect(cases.length).toBe(14 * 3 ** 4 * 2 * 2);
    expect(kept(cases).filter((lines) => lines !== "n")).toEqual([]);
  });

  it("keeps a block whose own two lines trade places beside a newer edit", () => {
    const cases = besideNewer(tradedBlock());
    expect(cases.length).toBe(10 * 3 ** 4 * 2 * 2);
    expect(kept(cases).filter((lines) => !/x.*y|y.*x/.test(lines))).toEqual([]);
  });

  it("keeps two blocks that trade places beside a newer edit, and leaves them out where they stay", () => {
    // `x` and `y` are the change's own blocks, each with up to one line `a` main's lines between them also hold.
    const block = (line: string) => [line, `a${line}`, `${line}a`];
    const between = ["m", "am", "ma"];
    const around = (first: string, main: string, second: string) => ({
      before: main,
      after: first + main + second,
    });
    const pairs = block("x").flatMap((x) =>
      block("y").flatMap((y) =>
        between.flatMap((atPass) =>
          between.map((now) => ({
            since: around(x, atPass, y),
            traded: around(y, now, x),
            stayed: around(x, now, y),
          })),
        ),
      ),
    );
    const traded = besideNewer(pairs.flatMap((each) => bothWays({ ...each, now: each.traded })));
    const stayed = besideNewer(pairs.flatMap((each) => bothWays({ ...each, now: each.stayed })));
    expect([traded.length, stayed.length]).toEqual([3 ** 4 * 2 * 2, 3 ** 4 * 2 * 2]);
    expect(kept(traded).filter((lines) => !/x.*y|y.*x/.test(lines))).toEqual([]);
    expect(kept(stayed).filter((lines) => lines !== "n")).toEqual([]);
  });
});

// INF-17506's goal: "After a pass, a phone request also checks the parts whose test, words or generated lines the change
// took its own edit away from, or moved it to, since that pass." docs/testing.md, "The phone check on request": main's
// newer changes count for nothing.
describe("the edits a change made since its pass, wherever they stand", () => {
  type Files = Record<string, string>;
  type Versions = { passPoint: Files; pass: Files; nowPoint: Files; now: Files };
  /** The chooser's reading of the change's edits since its pass, each version a commit of its own files. */
  const readSince = (versions: Versions) => {
    const folder = mkdtempSync(join(tmpdir(), "phone-edits-since-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const git = (args: string[], input = "") =>
      execFileSync("git", args, {
        cwd: folder,
        encoding: "utf8",
        input,
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["pipe", "pipe", "pipe"],
      });
    const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
    git(["init", "--quiet"]);
    git(
      ["fast-import", "--quiet"],
      Object.entries(versions)
        .map(([name, files]) =>
          [
            `commit refs/heads/${name}\ncommitter Test <test@example.invalid> 0 +0000\n${data("")}`,
            ...Object.entries(files).map(
              ([path, text]) => `M 100644 inline ${path}\n${data(text)}`,
            ),
          ].join(""),
        )
        .join(""),
    );
    return editsSince(
      git,
      { point: "passPoint", head: "pass" },
      { point: "nowPoint", head: "now" },
    );
  };

  // Formal verification, bounded: every file of three tests alike but for their names, where each test's own lines at
  // the pass and now are each one of three states, and main adds no line since the pass or one of its own to the first
  // test. Git merges and draws each file, and the chooser's own test reader names the tests, as in a request.
  describe("in every small test file", () => {
    const tests = ["testA", "testB", "testC"];
    const parts: PartTable = [...tests, "testRest"].map((test) => ({ name: test, test }));
    // The change leaves a test's one line of main's as it is, adds a line of its own above it, or removes it. Its line
    // in the first two tests is the same, so an edit that left one for the other moved.
    const states = ["kept", "added", "removed"] as const;
    type State = (typeof states)[number];
    /** Where main's new line stands: past a line the change never edits, or right at the change's own edit. */
    type Main = "nowhere" | "apart" | "above" | "below";
    type Case = { pass: State[]; now: State[] };

    const file = (own: State[], main: Main) => {
      const body = (state: State, at: number) => {
        const mains = (place: Main) => (at === 0 && main === place ? ["log()"] : []);
        const edited = {
          kept: ["tap()"],
          added: [at === 2 ? "newer()" : "own()", "tap()"],
          removed: [],
        }[state];
        return [
          ...mains("apart"),
          "open()",
          ...mains("above"),
          ...edited,
          ...mains("below"),
          "close()",
        ];
      };
      return [
        "extension PhoneJourney {",
        ...own.flatMap((state, at) => [
          `    func ${tests[at]}() {`,
          ...body(state, at).map((line) => `        ${line}`),
          "    }",
          "",
        ]),
        "}",
        "",
      ].join("\n");
    };
    const files = states.flatMap((a) => states.flatMap((b) => states.map((c) => [a, b, c])));
    const cases: Case[] = files.flatMap((pass) => files.map((now) => ({ pass, now })));
    /** The tests whose own lines now are not the ones that passed. */
    const differing = ({ pass, now }: Case) => tests.filter((_, at) => pass[at] !== now[at]);

    /** Each case with the tests the chooser reads as edited since the pass. */
    const checked = (main: Main) => {
      const path = (at: number) => `${UI_TESTS}Case${at}.swift`;
      const version = (text: (each: Case) => string): Files =>
        Object.fromEntries(cases.map((each, at) => [path(at), text(each)]));
      const untouched: State[] = ["kept", "kept", "kept"];
      const versions = {
        passPoint: version(() => file(untouched, "nowhere")),
        pass: version(({ pass }) => file(pass, "nowhere")),
        nowPoint: version(() => file(untouched, main)),
        now: version(({ now }) => file(now, main)),
      };
      const since = readSince(versions);
      const diffs = new Map(
        since
          .diff(since.files)
          .split(/^(?=diff --git )/m)
          .map((section) => [/^diff --git a\/(\S+)/.exec(section)?.[1], section]),
      );
      const counted = new Set(since.files);
      return cases.map((each, at) => {
        const own = path(at);
        const read = counted.has(own)
          ? partReach([own], diffs.get(own), [own], () => versions.now[own], parts)
          : [];
        const found = read.filter(({ distance }) => distance === 0).map(({ part }) => part);
        return { ...each, found };
      });
    };

    it.each(["nowhere", "apart"] as const)(
      "checks exactly the tests whose own lines differ, main's new line %s",
      (main) => {
        const read = checked(main);
        expect(read).toHaveLength(27 ** 2);
        expect(read.filter((each) => `${each.found}` !== `${differing(each)}`)).toEqual([]);
      },
    );

    // Git cannot merge such an edit, so a test whose own lines are as they passed may be checked beside one that differs.
    it.each(["above", "below"] as const)(
      "checks every test whose own lines differ, and none when none do, main's new line right %s an edit",
      (main) => {
        const read = checked(main);
        expect(read).toHaveLength(27 ** 2);
        const missed = read.filter((each) =>
          differing(each).some((test) => !each.found.includes(test)),
        );
        expect(missed).toEqual([]);
        expect(read.filter((each) => !differing(each).length && each.found.length)).toEqual([]);
      },
    );
  });

  it.each([
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/Resources/en.lproj/Localizable.strings",
    GENERATED_CONTRACT,
  ])("reads the line an edit was undone at beside one that stays, in %s", (path) => {
    const main = readFileSync(path, "utf8").split("\n");
    // Lines of the real file, far enough apart that git draws each edit alone.
    const [undone, stays, newer, mains, taken] = [10, 20, 30, 40, 50] as const;
    const edited = (at: number[]) =>
      main.map((line, index) => (at.includes(index) ? `${line} // edited` : line)).join("\n");
    const { files, diff } = readSince({
      passPoint: { [path]: edited([]) },
      pass: { [path]: edited([undone, stays, taken]) },
      // Main made an edit of its own since the pass, and took one of the change's.
      nowPoint: { [path]: edited([mains, taken]) },
      now: { [path]: edited([stays, newer, mains, taken]) },
    });
    expect(files).toEqual([path]);
    expect(
      diff(files)
        .split("\n")
        .filter((line) => /^[+-](?![+-]{2} )/.test(line)),
    ).toEqual([
      `-${main[undone]} // edited`,
      `+${main[undone]}`,
      `-${main[newer]}`,
      `+${main[newer]} // edited`,
    ]);
  });
});
