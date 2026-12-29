import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PROBE_FILES } from "../scripts/affected-probes.ts";
import {
  cgroupMemoryLimitBytes,
  HEAVY_RUN_NEEDS,
  oneRunMostMib,
  VITEST_RUN_MAX_PROCESSORS,
  vitestRunNeeds,
} from "../scripts/heavy-run-place.ts";
import { MAC_UNIT_FILES } from "../scripts/mac-unit-tests.ts";
import { unitFiles } from "../scripts/unit-files.ts";
import { directUnitReach } from "../scripts/unit-reach.ts";
import {
  LINUX_SKIPS,
  laterParts,
  linuxCannotProve,
  localRunNeeds,
  needsPart,
  owedRounds,
  partMatrix,
  REACH_PART_FLOOR,
  REACH_PART_SECONDS,
  REACH_PARTS_AT_ONCE,
  REACH_RUN_FILES,
  REACH_SPREAD_PARTS,
  REPEATS,
  reachArgs,
  reachPart,
  reachParts,
  reachSeconds,
  reachTimings,
  repetitionArgs,
  runEditedRounds,
  runLinuxReach,
  runLocalUnits,
  runRepetitions,
  selectLinuxReach,
  selectLocalUnits,
  selectRepeats,
  summaryLines,
} from "../scripts/unit-repeats.ts";
import { crewCeiling } from "../src/core/crewGroups";
import { emptyCapacity } from "../src/core/placed/resourceCapacity";
import { scratchDir } from "./helpers/scratchDirs";

/** The three local rounds, which INF-17739's ruling leaves to the edited files
 * hosted Linux cannot prove. */
describe("a change's local unit-file rounds", () => {
  // A changed list shaped like a real pull request's: product code, docs, a
  // journey, a renamed-away test, a Mac-only test and two ordinary tests.
  it("picks every surviving edited Vitest file and identifies native prerequisites", () => {
    const macOnly = MAC_UNIT_FILES[0];
    const gone = "tests/removed-in-this-change.test.ts";
    const changed = [
      "src/core/placed/loadLine.ts",
      "src/core/placed/loadLine.test.ts",
      "docs/testing.md",
      "tests/e2e/request-merge.spec.ts",
      "tests/checks-mode.test.ts",
      "src/renderer/src/cards/CardStack.test.tsx",
      gone,
      macOnly,
      "tests/fixtures/accepted-plan/inf64.json",
    ];
    const selection = selectRepeats(changed, (path) => path !== gone);
    expect(selection.repeat).toEqual([
      "src/core/placed/loadLine.test.ts",
      macOnly,
      "src/renderer/src/cards/CardStack.test.tsx",
      "tests/checks-mode.test.ts",
    ]);
    expect(selection.onMac).toEqual([macOnly]);
  });

  // INF-2203, separated from INF-1109: its 37-file workload reached round ten
  // but exceeded the CI deadline. Keep every file, ten fresh rounds and retry 0.
  it.each([undefined, "1/2", "2/2"])(
    "passes every candidate and the chosen shard %s to Vitest without retries",
    (shard) => {
      const files = [
        "src/core/orchestrator/crewSupervisor.test.ts",
        "src/core/placed/placedSessions.test.ts",
      ];
      expect(repetitionArgs(files, shard)).toEqual([
        "exec",
        "vitest",
        "run",
        "--retry",
        "0",
        ...(shard === undefined ? [] : ["--shard", shard]),
        ...files,
      ]);
    },
  );

  it("uses the declared local worker count without adding another round", () => {
    const file = "tests/unit-repeats.test.ts";
    const run = vi.fn((_args: string[]) => 0);
    expect(runRepetitions([file], undefined, run, () => {}, "2")).toBe(0);
    expect(run).toHaveBeenCalledTimes(3);
    for (const [args] of run.mock.calls)
      expect(args).toEqual(["exec", "vitest", "run", "--retry", "0", "--maxWorkers", "2", file]);
    expect(() => repetitionArgs([file], undefined, "0")).toThrow("Invalid worker count");
  });

  it("keeps a one-file change on the first shard without allowing missing tests", () => {
    const files = ["src/core/helper/sessionHost.test.ts"];
    expect(repetitionArgs(files, "1/2")).toEqual(repetitionArgs(files));
    expect(repetitionArgs(files, "2/2")).toBeUndefined();
  });

  it.each(["", "0/2", "3/2", "1/0", "1/2/3"])(
    "refuses the invalid shard %s instead of silently dropping repetitions",
    (shard) => {
      expect(() => repetitionArgs(["tests/unit-repeats.test.ts"], shard)).toThrow(
        "Invalid repetition shard",
      );
    },
  );

  it.each(["1/2", "2/2"])(
    "includes ordinary coverage in three fresh complete rounds for shard %s",
    (shard) => {
      const files = [
        "src/core/orchestrator/crewSupervisor.test.ts",
        "src/core/placed/placedSessions.test.ts",
      ];
      const run = vi.fn((_args: string[]) => 0);
      const report = vi.fn();
      expect(runRepetitions(files, shard, run, report)).toBe(0);
      // INF-2259 accepted override: ordinary run plus two more, not ten.
      expect(run).toHaveBeenCalledTimes(3);
      for (const [args] of run.mock.calls) expect(args).toEqual(repetitionArgs(files, shard));
      expect(report).toHaveBeenLastCalledWith([`All ${REPEATS} rounds passed.`]);
    },
  );

  it.each([1, null])("stops at a failed or interrupted round (%s), never retrying it", (status) => {
    const run = vi
      .fn<(_args: string[]) => number | null>()
      .mockReturnValueOnce(0)
      .mockReturnValue(status);
    const report = vi.fn();
    expect(runRepetitions(["tests/unit-repeats.test.ts"], "1/2", run, report)).toBe(1);
    expect(run).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenLastCalledWith([
      `Round 2 of ${REPEATS} failed; later rounds did not run.`,
    ]);
  });

  it("invokes nothing for an empty selection or the unused shard of a lone file", () => {
    const run = vi.fn((_args: string[]) => 0);
    const report = vi.fn();
    expect(runRepetitions([], "1/2", run, report)).toBe(0);
    expect(runRepetitions(["tests/unit-repeats.test.ts"], "2/2", run, report)).toBe(0);
    expect(run).not.toHaveBeenCalled();
    expect(report).toHaveBeenLastCalledWith(["Shard 2/2 owns no selected test files."]);
  });

  it("repeats nothing when the change edits no test file", () => {
    expect(selectRepeats(["docs/testing.md", ".github/workflows/ci.yml"], () => true)).toEqual({
      repeat: [],
      onMac: [],
    });
  });
});

// INF-2394 measure 3 preserves the edited-file rule and adds disjoint once-only proof.
describe("direct-reader local execution", () => {
  const selection = {
    repeat: ["tests/unit-repeats.test.ts"],
    once: ["tests/unit-repeats-workflow.test.ts"],
    onMac: [],
  };

  it("runs direct readers once and edited tests three times with the same worker bound", () => {
    const run = vi.fn((_args: string[]) => 0);
    expect(runLocalUnits(selection, undefined, run, () => {}, "2")).toBe(0);
    expect(run.mock.calls.map(([args]) => args)).toEqual([
      repetitionArgs(selection.once, undefined, "2"),
      ...Array.from({ length: REPEATS }, () => repetitionArgs(selection.repeat, undefined, "2")),
    ]);
  });

  it.each([1, null])("stops after a failed or interrupted direct-reader round (%s)", (status) => {
    const run = vi.fn((_args: string[]) => status);
    expect(runLocalUnits(selection, undefined, run, () => {})).toBe(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs a product-only selection once, retaining Vitest sharding", () => {
    const run = vi.fn((_args: string[]) => 0);
    const once = ["tests/generate-self-source.test.ts", "tests/phone-order.test.ts"];
    expect(runLocalUnits({ repeat: [], once, onMac: [] }, "2/2", run, () => {})).toBe(0);
    expect(run).toHaveBeenCalledExactlyOnceWith(repetitionArgs(once, "2/2"));
  });
});

// INF-15404: one place holds every round, so it asks for the widest round's memory, which grows with the files.
describe("the local rounds' place in the load line", () => {
  const files = (count: number, folder: string) =>
    Array.from({ length: count }, (_, at) => `tests/${folder}/file-${at}.test.ts`);

  it("asks for the widest round: the direct readers' or the edited files'", () => {
    const readers = { repeat: files(3, "edited"), once: files(40, "readers"), onMac: [] };
    expect(localRunNeeds(readers)).toEqual(vitestRunNeeds(40));
    const edited = { repeat: files(12, "edited"), once: files(5, "readers"), onMac: [] };
    expect(localRunNeeds(edited)).toEqual(vitestRunNeeds(12));
    expect(localRunNeeds(readers, 1)).toEqual(vitestRunNeeds(40, 1));
  });

  // INF-17598: a run of INF-17716's on the Mac mini on Dec 24 held two files that start the whole core among its 7
  // edited ones and measured 10,762 MiB; core.boot.test.ts alone measured 6,298.
  it("asks for the whole cores a round runs, whichever round is wider", () => {
    const pair = [
      "src/core/core.lineWait.test.ts",
      "src/core/core.loadSchedulerOff.integration.test.ts",
    ];
    const boot = ["src/core/core.boot.test.ts"];
    for (const { repeat, once, peakMib } of [
      { repeat: [...pair, ...files(5, "edited")], once: [], peakMib: 10762 },
      { repeat: [...pair, ...files(5, "edited")], once: files(8, "readers"), peakMib: 10762 },
      { repeat: files(8, "edited"), once: [...pair, ...files(5, "readers")], peakMib: 10762 },
      { repeat: boot, once: files(2, "readers"), peakMib: 6298 },
    ]) {
      const { workers, needs } = localRunNeeds({ repeat, once, onMac: [] }, 2);
      expect({ workers, processors: needs.processors }).toEqual({ workers: 2, processors: 2 });
      expect(needs.memoryMib).toBeGreaterThanOrEqual(peakMib);
      expect(needs.memoryMib).toBeLessThanOrEqual(peakMib * 1.5);
    }
  });

  // Peaks on the Mac mini since each start runs the test config once, beside the widest round's files and workers, none
  // of which starts a whole core: whole runs as the line's end line named them on Dec 24, and INF-17803's rounds of files
  // drawn at random, two of 32, one of 128 and one of 320 quick ones, that a sampler read the same way.
  const measured = [
    { files: 3, workers: 2, peakMib: 4750 },
    { files: 9, workers: 1, peakMib: 4009 },
    { files: 12, workers: 2, peakMib: 5905 },
    { files: 26, workers: 1, peakMib: 4220 },
    { files: 31, workers: 1, peakMib: 4627 },
    { files: 32, workers: 2, peakMib: 5612 },
    { files: 32, workers: 2, peakMib: 5869 },
    { files: 33, workers: 1, peakMib: 6150 },
    { files: 128, workers: 2, peakMib: 6895 },
    { files: 320, workers: 2, peakMib: 6141 },
  ];

  it.each(measured)(
    "declares close to the $peakMib MiB a run whose widest round held $files files on $workers workers measured",
    ({ files, workers, peakMib }) => {
      const { needs } = vitestRunNeeds(files, workers);
      expect(needs.processors).toBe(workers);
      expect(needs.memoryMib).toBeGreaterThanOrEqual(peakMib * 0.7);
      expect(needs.memoryMib).toBeLessThanOrEqual(peakMib * 1.5);
    },
  );

  it("grows with the round's files, within 2 processors and the most it names when an outside hold wraps it", () => {
    const most = HEAVY_RUN_NEEDS["unit-repeats"];
    expect(most.processors).toBe(VITEST_RUN_MAX_PROCESSORS);
    for (const workers of [1, 2, 8]) {
      let last = 0;
      for (let count = 1; count <= 2000; count++) {
        const { needs } = vitestRunNeeds(count, workers);
        expect(needs.memoryMib).toBeGreaterThanOrEqual(last);
        expect(needs.processors).toBeLessThanOrEqual(most.processors);
        expect(needs.memoryMib).toBeLessThanOrEqual(most.memoryMib);
        last = needs.memoryMib;
      }
    }
    expect(vitestRunNeeds(2000, undefined, undefined, 2).needs).toEqual(most);
  });

  // INF-16199: the line refuses at once a run that declares more memory than its computer can ever give one run, so
  // the widest round's 8 GiB could never start on an 8 GiB computer.
  describe("on a computer whose line gives one run less than the widest round asks", () => {
    const GIB = 1024 ** 3;
    const MIB = 1024 ** 2;
    // INF-15350's run of 323 direct readers, the widest round measured.
    const wide = { repeat: files(3, "edited"), once: files(323, "readers"), onMac: [] };
    // A task program's own group on Linux where the person's systemd holds task programs, laid out as
    // src/core/crewGroups.ts makes it, with the crew slice's limit and "max" in every other group's memory.max.
    const crewSlice =
      "/user.slice/user-1000.slice/user@1000.service/infinitary.slice/infinitary-crew.slice";
    const linux =
      (crewMaxBytes: number) =>
      (path: string): string | undefined =>
        path === "/proc/self/cgroup"
          ? `0::${crewSlice}/infinitary-crew-INF_16199.slice/infinitary-task-INF_16199-3.scope\n`
          : path === `/sys/fs/cgroup${crewSlice}/memory.max`
            ? `${crewMaxBytes}\n`
            : path.endsWith("/memory.max") && path !== "/sys/fs/cgroup/memory.max"
              ? "max\n"
              : undefined;
    // A Mac has no control groups to read.
    const mac = () => undefined;
    // The line's own most: installed memory less its margin, never past the crew's ceiling (docs/heavy-runs.md).
    const lineMostBytes = (totalBytes: number, ceilingBytes?: number) =>
      Math.min(emptyCapacity(8, totalBytes).memoryBytes, ceilingBytes ?? Number.POSITIVE_INFINITY);

    it("asks no more than an 8 GiB Mac or Linux computer's line gives one run, as much of it as fits", () => {
      const total = 8 * GIB;
      // An app that peaked at 3 GiB raises the crew's reserve past a fifth of memory.
      const ceiling = crewCeiling(total, 3 * GIB).ceilingBytes;
      for (const [read, most] of [
        [mac, lineMostBytes(total)],
        [linux(ceiling), lineMostBytes(total, ceiling)],
      ] as const) {
        const sized = localRunNeeds(
          wide,
          undefined,
          oneRunMostMib(total, cgroupMemoryLimitBytes(read)),
        );
        expect(sized.needs.memoryMib * MIB).toBeLessThanOrEqual(most);
        expect(sized.needs.memoryMib * MIB).toBeGreaterThan(most - 256 * MIB);
        expect(sized.measuredMib).toBe(localRunNeeds(wide).needs.memoryMib);
      }
    });

    // Formal verification, bounded check: every file count up to 2000 on one and two workers, none, one or two of the
    // files starting the whole core, on computers of 8 to 64 GiB, each with no crew ceiling, the crew's ceiling for a
    // small app and for an app at its largest share.
    it("never asks past what the line gives one run, and asks a round's whole measure wherever it fits", () => {
      const widest = HEAVY_RUN_NEEDS["unit-repeats"].memoryMib;
      const wrong: string[] = [];
      for (const gib of [8, 12, 16, 18, 20, 24, 32, 64]) {
        const total = gib * GIB;
        for (const ceiling of [
          undefined,
          crewCeiling(total).ceilingBytes,
          crewCeiling(total, total).ceilingBytes,
        ]) {
          const mostMib = oneRunMostMib(
            total,
            cgroupMemoryLimitBytes(ceiling === undefined ? mac : linux(ceiling)),
          );
          const most = lineMostBytes(total, ceiling);
          // The line's words name whole 256 MiB steps.
          const stepsBelow = Math.floor(most / MIB / 256) * 256;
          for (const cores of [0, 1, 2]) {
            for (const workers of [1, 2]) {
              for (let count = 1; count <= 2000; count++) {
                const fewer = Math.max(0, cores - 1);
                const less = vitestRunNeeds(count, workers, undefined, fewer).needs.memoryMib;
                const whole = vitestRunNeeds(count, workers, undefined, cores).needs.memoryMib;
                const { needs } = vitestRunNeeds(count, workers, mostMib, cores);
                const asks = needs.memoryMib;
                if (
                  whole < less ||
                  whole > widest ||
                  asks * MIB > most ||
                  asks !== (whole * MIB <= most ? whole : stepsBelow)
                )
                  wrong.push(
                    `${count} files on ${workers} workers holding ${cores} whole cores, ${gib} GiB, ceiling ${ceiling}: asks ${asks} MiB of ${whole}`,
                  );
              }
            }
          }
        }
      }
      expect(wrong).toEqual([]);
    });
  });
});

// INF-2394: native prerequisites still apply to unedited direct importers.
it("identifies native direct readers in the once-only local selection", () => {
  const native = "src/main/host/darwinFreshAuthentication.test.ts";
  const selection = selectLocalUnits(["src/main/host/darwinFreshAuthentication.ts"]);
  expect(selection.once).toContain(native);
  expect(selection.onMac).toContain(native);
  expect(selection.repeat).toEqual([]);
});

// INF-17739, the captain's pick "Repeat on GitHub, start now": edited tests repeat in the branch check on hosted Linux,
// so finished changes stop waiting in the Mac mini's line; only a file that check cannot prove or leaves out runs here.
// It widens INF-16598's pick, which left wide rounds of unedited readers to the branch check, to every round.
describe("what stays local beside the branch check", () => {
  const root = resolve(import.meta.dirname, "..");
  const portable = "tests/unit-repeats.test.ts";
  const [macListed = ""] = MAC_UNIT_FILES;
  const [linuxSkipped = ""] = Object.keys(LINUX_SKIPS);
  const windowsOnly = "src/main/awakeHold.windows.integration.test.ts";
  const localFiles = new Set<string>(MAC_UNIT_FILES);

  it("keeps local rounds for an edited file Linux cannot prove, and for no other, a probe included", () => {
    const probe = ["tests", "release-notes.test.ts"].join("/");
    const selection = selectLocalUnits([portable, probe, macListed, windowsOnly, linuxSkipped]);
    expect(selection.repeat).toEqual([linuxSkipped, macListed, windowsOnly].toSorted());
    expect(selection.hostedRounds).toEqual([probe, portable].toSorted());
  });

  // The constraint "a file no hosted Linux run can prove must keep local rounds and be named in the output".
  it("names every edited file once, with where it repeats", () => {
    const text = summaryLines("origin/main", selectLocalUnits([portable, macListed, linuxSkipped]));
    const at = (line: string) => text.findIndex((found) => found.startsWith(line));
    const hosted = at("The branch check runs these edited files 3 rounds on hosted Linux");
    expect(text.indexOf(`- \`${portable}\``)).toBe(hosted + 1);
    expect(at("Hosted Linux cannot prove these edited files")).toBe(0);
    expect(at(`- \`${macListed}\` (needs a Mac`)).toBeGreaterThan(0);
    expect(text).toContain(`- \`${linuxSkipped}\` (${LINUX_SKIPS[linuxSkipped]})`);
  });

  it("leaves every edited file to a round on Linux, so no local selection drops one", () => {
    const edited = [portable, macListed, windowsOnly, linuxSkipped, PROBE_FILES[0] as string];
    expect(selectLinuxReach(edited).repeat).toEqual(edited.toSorted());
  });

  // One wide change, a shared module every card surface imports, and one narrow one. Read here, outside any test's
  // limit, since each selection parses every test file.
  const changes = [
    { kind: "wide", changed: ["src/shared/cards.ts", portable] },
    { kind: "narrow", changed: ["scripts/heavy-run-place.ts"] },
  ].map(({ kind, changed }) => ({
    kind,
    readers: directUnitReach(changed, unitFiles(root), root),
    selection: selectLocalUnits(changed),
    reach: selectLinuxReach(changed),
  }));

  it.each(changes)(
    "leaves the unedited readers the branch check runs to it for a $kind change",
    ({ readers, selection, reach }) => {
      expect(selection.once).toEqual(readers.filter((file) => localFiles.has(file)));
      expect(selection.toBranchCheck).toEqual(readers.filter((file) => !localFiles.has(file)));
      expect(selection.toBranchCheck.length).toBeGreaterThan(0);
      const covered = new Set([...reach.run, ...reach.elsewhere.map(({ file }) => file)]);
      const text = summaryLines("origin/main", selection);
      for (const file of selection.toBranchCheck) {
        expect(covered).toContain(file);
        expect(text).toContain(`- \`${file}\``);
      }
      expect(localRunNeeds(selection).needs.memoryMib).toBeLessThan(
        localRunNeeds({ ...selection, once: readers }).needs.memoryMib,
      );
    },
  );

  it("names only test files that exist among the ones Linux skips", () => {
    for (const file of Object.keys(LINUX_SKIPS))
      expect(existsSync(join(root, file)), file).toBe(true);
  });
});

// INF-2441, the captain's choice: the pull request's build check runs the
// tests that read each changed file. actions.ts is imported by actions.test.ts.
// INF-2478: the round once listed integration readers and never ran them.
describe("the pull request's direct-reader round", () => {
  const root = resolve(import.meta.dirname, "..");
  const ran = (files: readonly string[]) => ({
    testResults: files.map((file) => ({ name: join(root, file) })),
  });

  it("runs the unedited direct readers of a changed file and leaves a Mac-only one to the local round", () => {
    const { run, elsewhere } = selectLinuxReach([
      "src/shared/actions.ts",
      "src/main/host/darwinFreshAuthentication.ts",
    ]);
    expect(run).toContain("src/shared/actions.test.ts");
    expect(run).not.toContain("src/main/host/darwinFreshAuthentication.test.ts");
    expect(elsewhere).toContainEqual({
      file: "src/main/host/darwinFreshAuthentication.test.ts",
      where: "needs a Mac: the crewmate's local round",
    });
    for (const file of run) expect(MAC_UNIT_FILES).not.toContain(file);
  });

  // INF-2473's break: a ci.yml change broke the Linux gate's workflow test, an
  // integration file the round listed and never ran.
  it("runs an integration reader of a changed workflow", () => {
    const { run } = selectLinuxReach([".github/workflows/ci.yml"]);
    expect(run).toContain("tests/release-workflows-pr-checks.test.ts");
  });

  // INF-17739: every change adds a release note, which this probe reads, so a
  // probe left to a local round kept every change in the Mac's line. The paths
  // are joined so this file does not read them itself.
  it("runs an unedited probe that reads a changed file, once", () => {
    const { run, repeat, elsewhere } = selectLinuxReach([
      ["scripts", "release-notes.ts"].join("/"),
    ]);
    const probe = ["tests", "release-notes.test.ts"].join("/");
    expect(run).toContain(probe);
    expect(repeat).toEqual([]);
    expect(elsewhere.map(({ file }) => file)).not.toContain(probe);
  });

  // INF-17739: a version pushed before owes only what its own branch check left out.
  it("asks of an earlier version its edited files' rounds and the probes it reaches", () => {
    const edited = "src/shared/actions.test.ts";
    const whole = selectLinuxReach([edited, ["scripts", "release-notes.ts"].join("/")]);
    const owed = owedRounds(whole);
    expect(owed.repeat).toEqual([edited]);
    expect(owed.run).toContain(["tests", "release-notes.test.ts"].join("/"));
    for (const file of owed.run) expect(PROBE_FILES).toContain(file);
    expect(whole.run.length).toBeGreaterThan(owed.run.length);
  });

  // The captain's pick "Keep one run on a Mac": read from another folder, a change's list left out
  // tests/cask-consumers.test.ts, which reaches the edited file through a module's aliased import.
  it("finds a Mac reader behind an import alias in a checkout other than the folder it started in", () => {
    const words = ["src", "shared", "updateWords.ts"].join("/");
    const macReader = ["tests", "cask-consumers.test.ts"].join("/");
    const checkout = realpathSync(scratchDir("infinitary-other-checkout-"));
    for (const file of [
      "tsconfig.node.json",
      "tsconfig.web.json",
      words,
      ["src", "core", "update", "updateChecker.ts"].join("/"),
      macReader,
    ])
      cpSync(resolve(import.meta.dirname, "..", file), join(checkout, file));
    expect(selectLocalUnits([words], checkout).once).toEqual([macReader]);
  });

  // INF-2999: two changes on main edited src/shared/cards.ts and no renderer
  // file, so the browser step skipped and the browser tests that import it,
  // such as card-threads, ran nowhere on the pull request.
  const cards = ["src", "shared", "cards.ts"].join("/");
  const cardThreads = ["tests", "browser", "card-threads.test.tsx"].join("/");

  it("runs the browser readers of a changed shared file when the renderer is untouched", () => {
    const { run, elsewhere } = selectLinuxReach([cards]);
    expect(run).toContain(cardThreads);
    expect(elsewhere.filter(({ file }) => file.startsWith("tests/browser/"))).toEqual([]);
  });

  // The renderer path of a real change (scripts/pr-paths.ts's test): the
  // browser step then runs every browser file, so none runs twice.
  it("lists the browser readers apart when the browser step runs every browser test", () => {
    const renderer = ["src", "renderer", "src", "accounts", "signInFlight.ts"].join("/");
    const { run, elsewhere } = selectLinuxReach([cards, renderer]);
    expect(run.filter((file) => file.startsWith("tests/browser/"))).toEqual([]);
    expect(run).toContain("src/shared/cards.test.ts");
    expect(elsewhere).toContainEqual({
      file: cardThreads,
      where: "a browser test: the browser step runs every browser test for this change",
    });
  });

  // INF-3690's gap 3 (the captain's "Yes: start it now"): PRs #1398, #1455 and
  // #1420 edited tests that passed their local Mac rounds and first failed on
  // Linux in the merge batch. INF-17739: that check now holds their three rounds.
  it("repeats an edited test file on Linux, beside its unedited readers' one round", () => {
    // #1420's edited test; the path is joined so this file does not read it.
    const edited = ["tests", "run-temp-root.test.ts"].join("/");
    const { run, repeat } = selectLinuxReach([edited, "src/shared/actions.ts"]);
    expect(repeat).toEqual([edited]);
    expect(run).not.toContain(edited);
    expect(run).toContain("src/shared/actions.test.ts");
  });

  // Linux runs a Mac-listed file's portable cases too (scripts/mac-unit-tests.ts),
  // and #1420's edited run-temp-root test is Mac-listed: an edited one runs here.
  it("runs an edited Mac-listed test on Linux too", () => {
    const mac = "src/main/host/darwinFreshAuthentication.test.ts";
    expect(MAC_UNIT_FILES).toContain(mac);
    // INF-9437: any edited test file also selects tests/mac-unit-gates.test.ts.
    expect(selectLinuxReach([mac])).toEqual({
      run: ["tests/mac-unit-gates.test.ts"],
      repeat: [mac],
      elsewhere: [],
      windows: [],
    });
  });

  // INF-17739's constraint: the branch check once left an edited probe, such as
  // tests/release-notes.test.ts, to main, and an edited browser test to one run.
  it("repeats an edited probe or browser test too, whatever else runs it", () => {
    const [probe = ""] = PROBE_FILES;
    const browser = ["tests", "browser", "after-merge-strip.test.tsx"].join("/");
    expect(existsSync(join(root, browser))).toBe(true);
    const { repeat, elsewhere } = selectLinuxReach([probe, browser]);
    expect(repeat).toEqual([probe, browser].toSorted());
    expect(elsewhere.map(({ file }) => file)).not.toContain(probe);
    expect(elsewhere.map(({ file }) => file)).not.toContain(browser);
  });

  it("selects no test file the change deletes", () => {
    const gone = ["src", "shared", "removedByThisChange.test.ts"].join("/");
    const { run, repeat } = selectLinuxReach([gone]);
    expect([...run, ...repeat]).not.toContain(gone);
  });

  it("selects nothing for a change no test reads", () => {
    expect(selectLinuxReach([["unread-notes", "unread-page.md"].join("/")])).toEqual({
      run: [],
      repeat: [],
      elsewhere: [],
      windows: [],
    });
  });

  // INF-16142's fix 3: bf9c0f3b05 changed the policy reader and broke
  // readPolicy.registry.integration.test.ts, which only windows.yml's tests job runs, and
  // its branch check passed with that file's Windows cases skipped on Linux.
  it("names a reached Windows-only test for the branch check's Windows job, and still runs it here", () => {
    const registry = "src/core/policy/readPolicy.registry.integration.test.ts";
    const { run, windows } = selectLinuxReach(["src/core/policy/readPolicy.ts"]);
    expect(windows).toContain(registry);
    expect(run).toContain(registry);
    expect(windows).not.toContain("src/core/policy/readPolicy.test.ts");
  });

  it("names a Windows-only test the change edits for the Windows job", () => {
    const edited = "src/main/awakeHold.windows.integration.test.ts";
    expect(selectLinuxReach([edited]).windows).toEqual([edited]);
  });

  it("runs in every cohort, with no retry and a report of what ran", () => {
    const args = reachArgs(["src/shared/actions.test.ts"], "report.json");
    expect(args).not.toContain("--passWithNoTests");
    expect(args.slice(args.indexOf("--retry"), args.indexOf("--retry") + 2)).toEqual([
      "--retry",
      "0",
    ]);
    expect(args.filter((_, i) => args[i - 1] === "--project")).toEqual([
      "pure",
      "unit",
      "unit-isolated",
      "integration",
      "probe",
      "browser",
    ]);
    expect(args).toContain("--reporter=json");
    expect(args).toContain("--outputFile.json=report.json");
    expect(args.at(-1)).toBe("src/shared/actions.test.ts");
  });

  // INF-4305: the pull request check's failed reader named its reason only in
  // the log, since naming reporters drops Vitest's own GitHub one.
  it("keeps Vitest's GitHub error lines inside GitHub Actions, beside the console and JSON reports", () => {
    const reporters = (env: Record<string, string>) =>
      reachArgs(["src/shared/actions.test.ts"], "report.json", env).filter((arg) =>
        arg.startsWith("--reporter="),
      );
    expect(reporters({ GITHUB_ACTIONS: "true" })).toEqual([
      "--reporter=default",
      "--reporter=github-actions",
      "--reporter=json",
    ]);
    expect(reporters({})).toEqual(["--reporter=default", "--reporter=json"]);
  });

  it("passes when Vitest's report shows every selected reader ran", () => {
    const files = ["src/shared/actions.test.ts", "tests/release-workflows-pr-checks.test.ts"];
    let reportFile = "";
    const run = vi.fn((args: string[], file: string) => {
      reportFile = file;
      expect(args).toEqual(reachArgs(files, file));
      writeFileSync(file, JSON.stringify(ran(files)));
      return 0;
    });
    const report = vi.fn();
    expect(runLinuxReach(files, run, report, root)).toBe(0);
    expect(run).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();
    expect(existsSync(dirname(reportFile))).toBe(false);
  });

  it("fails, naming each selected reader Vitest's report does not show", () => {
    const files = ["src/shared/actions.test.ts", "tests/release-workflows-pr-checks.test.ts"];
    const run = vi.fn((_args: string[], file: string) => {
      writeFileSync(file, JSON.stringify(ran(["src/shared/actions.test.ts"])));
      return 0;
    });
    const report = vi.fn();
    expect(runLinuxReach(files, run, report, root)).toBe(1);
    expect(report).toHaveBeenCalledExactlyOnceWith([
      "These selected test files did not run in pure, unit, unit-isolated, integration, probe, browser:",
      "- `tests/release-workflows-pr-checks.test.ts`",
    ]);
  });

  it("fails when the round wrote no report", () => {
    const report = vi.fn();
    expect(runLinuxReach(["src/shared/actions.test.ts"], () => 0, report, root)).toBe(1);
    expect(report).toHaveBeenCalledExactlyOnceWith([
      "These selected test files did not run in pure, unit, unit-isolated, integration, probe, browser:",
      "- `src/shared/actions.test.ts`",
    ]);
  });

  it.each([1, null])("returns a failed or interrupted round's status (%s)", (status) => {
    const report = vi.fn();
    expect(runLinuxReach(["src/shared/actions.test.ts"], () => status, report, root)).toBe(
      status ?? 1,
    );
    expect(report).not.toHaveBeenCalled();
  });

  // INF-4163: a branch whose selection reached 454 files ran two unit workers
  // at 3.2 and 2.4 GB on the check's 7.9 GB runner, and a sibling branch's
  // runner stopped answering in this step, since a worker keeps what every
  // file it ran leaves behind until its run ends.
  describe("a selection wider than one run", () => {
    // The project's own test files, as a change that reaches nearly all of them selects them.
    // Listed here rather than through the reach script's own lister: the reach test's real
    // example of a reader that is not direct is this file, which reaches that script only through unit-repeats.
    const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".test.ts"))
      .map((path) => join("src", path))
      .toSorted()
      .slice(0, 2 * REACH_RUN_FILES + 1);

    it("runs as the fewest runs of at most REACH_RUN_FILES files, each file in exactly one, one after another", () => {
      const parts: string[][] = [];
      const reports = new Set<string>();
      const run = vi.fn((args: string[], file: string) => {
        const part = args.slice(args.indexOf("browser") + 1);
        expect(args).toEqual(reachArgs(part, file));
        parts.push(part);
        reports.add(file);
        writeFileSync(file, JSON.stringify(ran(part)));
        return 0;
      });
      const report = vi.fn();
      expect(runLinuxReach(files, run, report, root)).toBe(0);
      expect(parts).toHaveLength(3);
      for (const part of parts) expect(part.length).toBeLessThanOrEqual(REACH_RUN_FILES);
      expect(parts.flat()).toEqual(files);
      expect(reports.size).toBe(3);
      expect(report).toHaveBeenCalledExactlyOnceWith([
        `The ${files.length} selected files run as 3 Vitest runs of at most ${REACH_RUN_FILES} files, one after another, each with fresh workers.`,
      ]);
    });

    it("fails, naming a file no run's report shows", () => {
      const [missed = ""] = files.slice(-1);
      const run = (args: string[], file: string) => {
        const part = args.slice(args.indexOf("browser") + 1).filter((path) => path !== missed);
        writeFileSync(file, JSON.stringify(ran(part)));
        return 0;
      };
      const report = vi.fn();
      expect(runLinuxReach(files, run, report, root)).toBe(1);
      expect(report).toHaveBeenLastCalledWith([
        "These selected test files did not run in pure, unit, unit-isolated, integration, probe, browser:",
        `- \`${missed}\``,
      ]);
    });

    it("runs every part after a failed one and returns the failed run's status", () => {
      const run = vi.fn((args: string[], file: string) => {
        writeFileSync(file, JSON.stringify(ran(args.slice(args.indexOf("browser") + 1))));
        return run.mock.calls.length === 1 ? 1 : 0;
      });
      expect(runLinuxReach(files, run, () => {}, root)).toBe(1);
      expect(run).toHaveBeenCalledTimes(3);
    });

    it("ends at an interrupted run", () => {
      const run = vi.fn((_args: string[], _file: string) => null);
      expect(runLinuxReach(files, run, () => {}, root)).toBe(1);
      expect(run).toHaveBeenCalledOnce();
    });
  });

  // INF-17739: the edited files' three rounds, "with no retries and stopping at the first failed round".
  describe("the edited files' rounds on Linux", () => {
    const portable = "src/shared/actions.test.ts";
    // Vitest's report of a round: each file with one case of the given status.
    const round =
      (files: Record<string, string>, exit: number | null = 0) =>
      (_: string[], file: string) => {
        const testResults = Object.entries(files).map(([path, status]) => ({
          name: join(root, path),
          assertionResults: [{ status }],
        }));
        writeFileSync(file, JSON.stringify({ testResults }));
        return exit;
      };

    it("runs three fresh rounds, each without retries", () => {
      const run = vi.fn(round({ [portable]: "passed" }));
      expect(runEditedRounds([portable], run, () => {}, root)).toBe(0);
      expect(run).toHaveBeenCalledTimes(3);
      for (const [args, file] of run.mock.calls) expect(args).toEqual(reachArgs([portable], file));
    });

    // Bounded check: every way three rounds can each pass, fail or be interrupted, 27 in all.
    it("passes only when all three rounds passed, and runs no round after the first that did not", () => {
      const ends = [0, 1, null] as const;
      const sequences = ends.flatMap((a) => ends.flatMap((b) => ends.map((c) => [a, b, c])));
      expect(sequences).toHaveLength(27);
      for (const sequence of sequences) {
        let ran = 0;
        const status = runEditedRounds(
          [portable],
          (args, file) => round({ [portable]: "passed" }, sequence[ran++] ?? null)(args, file),
          () => {},
          root,
        );
        const firstBad = sequence.findIndex((end) => end !== 0);
        expect(status === 0, JSON.stringify(sequence)).toBe(firstBad === -1);
        expect(ran, JSON.stringify(sequence)).toBe(firstBad === -1 ? 3 : firstBad + 1);
      }
    });

    it("fails, naming it, an edited file whose every case skips on Linux for no listed reason", () => {
      const run = vi.fn(round({ [portable]: "skipped" }));
      const lines: string[] = [];
      expect(runEditedRounds([portable], run, (said) => lines.push(...said), root)).toBe(1);
      expect(run).toHaveBeenCalledOnce();
      expect(lines).toContain(`- \`${portable}\` (no list says why)`);
    });

    // INF-19794: edited_rounds runs main's script on a version whose new Windows-only test only that version lists.
    it("reads the Windows-only list of the version it runs, and gives its other files all three rounds", () => {
      const checkout = realpathSync(scratchDir("infinitary-windows-list-"));
      // Named after this run's scratch folder, so no Windows-only list in the repository can ever name it.
      // Joined, since a template that opens with a folder makes this file a reader of every file in it (scripts/unit-reach.ts).
      const added = posix.join("src", basename(checkout), "added.windows.integration.test.ts");
      mkdirSync(join(checkout, ".github", "windows-tests"), { recursive: true });
      writeFileSync(
        join(checkout, ".github", "windows-tests", "added.yml"),
        `name: Added\ntest: ${added}\n`,
      );
      mkdirSync(join(checkout, "tests"));
      for (const file of ["tsconfig.node.json", "tsconfig.web.json"])
        cpSync(resolve(import.meta.dirname, "..", file), join(checkout, file));
      for (const file of [added, portable]) {
        mkdirSync(dirname(join(checkout, file)), { recursive: true });
        writeFileSync(join(checkout, file), "");
      }
      expect(linuxCannotProve(added)).toBeUndefined();
      expect(selectLinuxReach([added, portable], checkout).windows).toEqual([added]);
      const run = vi.fn((_: string[], file: string) => {
        const testResults = [
          { name: join(checkout, added), assertionResults: [{ status: "skipped" }] },
          { name: join(checkout, portable), assertionResults: [{ status: "passed" }] },
        ];
        writeFileSync(file, JSON.stringify({ testResults }));
        return 0;
      });
      const lines: string[] = [];
      expect(runEditedRounds([added, portable], run, (said) => lines.push(...said), checkout)).toBe(
        0,
      );
      expect(run).toHaveBeenCalledTimes(3);
      expect(lines).toContain(`- \`${added}\` (${linuxCannotProve(added, checkout)})`);
      expect(linuxCannotProve(added, checkout)).toMatch(/Windows job/);
      expect(lines).toContain(`All ${REPEATS} rounds of the edited test files passed.`);
    });

    it("passes a listed file whose every case skips, and says these rounds do not prove it", () => {
      const [listed = ""] = Object.keys(LINUX_SKIPS);
      const lines: string[] = [];
      const run = round({ [listed]: "skipped", [portable]: "passed" });
      expect(runEditedRounds([listed, portable], run, (said) => lines.push(...said), root)).toBe(0);
      expect(lines).toContain(`- \`${listed}\` (${LINUX_SKIPS[listed]})`);
      expect(lines.filter((line) => line.includes(portable))).toEqual([]);
    });
  });

  // INF-19681, the captain: "slow tests get fixed early", his pick "Build it at 85%": an edited test passes only with
  // room under its time limit, and the check "reads the slowest passing run".
  describe("an edited test near its time limit", () => {
    const quietMerge = "src/core/orchestrator/quietMerge.bounded.test.ts";
    const limitMs = 5_000;
    // Each round's reading of one test, as our patched runner keeps it in Vitest's report.
    const outcome = (used: readonly number[], shared: object = {}) => {
      let ran = 0;
      const lines: string[] = [];
      const status = runEditedRounds(
        [quietMerge],
        (_, file) => {
          const result = {
            status: "passed",
            fullName: "a quiet merge",
            meta: { infinitaryLimitUse: { usedMs: used[ran++], limitMs } },
            ...shared,
          };
          const testResults = [{ name: join(root, quietMerge), assertionResults: [result] }];
          writeFileSync(file, JSON.stringify({ testResults }));
          return 0;
        },
        (said) => lines.push(...said),
        root,
      );
      return { status, lines };
    };

    // The load time that file's slowest test counted in three rounds on GitHub, before its repair.
    it("fails after three passing rounds, naming the test, its slowest run and what to do", () => {
      const { status, lines } = outcome([4_124, 4_421, 4_240]);
      expect(status).toBe(1);
      expect(lines.slice(-3)).toEqual([
        "The slowest passing run of these tests used more than 85% of its time limit:",
        `- \`${quietMerge}\`, a quiet merge: 4.4 s of 5.0 s (88.4%)`,
        "Split the test or make it do less work. A test docs/test-cohorts.md covers takes the limit that page’s rule gives.",
      ]);
    });

    it("passes at exactly 85%, and fails past it", () => {
      expect(outcome([4_124, 4_240, 4_250]).status).toBe(0);
      expect(outcome([4_124, 4_240, 4_251]).status).toBe(1);
    });

    // resourcePressure.test.ts's rule for every short sequence of readings, on GitHub: it blocks its worker, whose
    // clock then stands still.
    it("reads the clock the limit reads, not the report's wall time", () => {
      expect(outcome([0, 4, 0], { duration: 9_689 }).status).toBe(0);
    });
  });

  it("runs nothing for an empty selection", () => {
    const run = vi.fn((_args: string[], _file: string) => 0);
    expect(runEditedRounds([], run, () => {}, root)).toBe(0);
    expect(runLinuxReach([], run, () => {}, root)).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  // INF-5493: a change to the shared orchestrator and forge files reached 334
  // files, which one machine ran in about 20 minutes and, on a slower one,
  // not inside the step's 30, so a wide selection runs as parts on a machine
  // each. The fixture is the committed records: every file they measured, as
  // a change that reaches them all selects them, with its measured seconds.
  describe("a selection holding more measured time than one part", () => {
    const timings = reachTimings();
    const files = Object.keys(timings).toSorted();
    const seconds = (part: readonly string[]) =>
      part.reduce((sum, file) => sum + (timings[file] ?? 0), 0);

    it("runs as the fewest parts of at most REACH_PART_SECONDS, give or take one file, each file in exactly one", () => {
      const parts = reachParts(files, timings);
      expect(parts.length).toBeGreaterThan(1);
      expect(parts).toHaveLength(Math.ceil(seconds(files) / REACH_PART_SECONDS));
      const longest = Math.max(...Object.values(timings));
      for (const part of parts)
        expect(seconds(part)).toBeLessThanOrEqual(REACH_PART_SECONDS + longest);
      expect(parts.flat().toSorted()).toEqual(files);
    });

    it("splits identically on every machine, whatever order it lists the files", () => {
      expect(reachParts(files.toReversed(), timings)).toEqual(reachParts(files, timings));
    });

    // INF-8949's velocity review, the captain's pick "Split a branch check's
    // reached tests across the four part machines it already starts, with a
    // floor per part, instead of up to 900 seconds in part 1 alone": parts 2
    // to 4 start on every change, so a selection under 900 measured seconds
    // shares them, each part holding at least REACH_PART_FLOOR.
    describe("a selection the parts that start at once can share", () => {
      // The measured files shorter than `under` seconds, in name order, until
      // they hold `seconds`: with every file short, balanced parts differ by
      // less than one file, so the floor decides the count.
      const upTo = (seconds: number, under: number) => {
        const picked: string[] = [];
        let held = 0;
        for (const file of files.filter((path) => (timings[path] ?? 0) < under)) {
          if (held >= seconds) break;
          picked.push(file);
          held += timings[file] ?? 0;
        }
        return picked;
      };

      it("keeps a selection too light for two parts of REACH_PART_FLOOR whole", () => {
        const selection = upTo(REACH_PART_FLOOR, REACH_PART_FLOOR / 2);
        expect(seconds(selection)).toBeGreaterThanOrEqual(REACH_PART_FLOOR);
        expect(seconds(selection)).toBeLessThan(2 * REACH_PART_FLOOR);
        expect(reachParts(selection, timings)).toEqual([selection]);
      });

      it("spreads 800 measured seconds over the four parts the floor fills, each file in exactly one", () => {
        const selection = upTo(800, 60);
        expect(seconds(selection)).toBeLessThan(REACH_PART_SECONDS);
        const parts = reachParts(selection, timings);
        expect(parts).toHaveLength(4);
        for (const part of parts) {
          expect(seconds(part)).toBeGreaterThanOrEqual(REACH_PART_FLOOR);
          expect(seconds(part)).toBeLessThanOrEqual(seconds(selection) / REACH_SPREAD_PARTS + 60);
        }
        expect(parts.flat().toSorted()).toEqual(selection.toSorted());
        for (let part = 2; part <= 4; part++)
          expect(needsPart(parts, part), `part ${part}`).toBe(true);
        expect(needsPart(parts, 5)).toBe(false);
        expect(laterParts(parts)).toBe("");
      });

      // INF-10719's velocity review, the captain's pick "start branch-check
      // parts 5 to 8 with 2 to 4": a selection of six parts of
      // REACH_PART_SECONDS runs every part on a machine that starts at once,
      // so the code checks start none.
      it("starts every part of a six-part selection at once", () => {
        const selection = upTo(5000, 60);
        expect(seconds(selection)).toBeLessThan(6 * REACH_PART_SECONDS);
        const parts = reachParts(selection, timings);
        expect(parts).toHaveLength(6);
        for (let part = 2; part <= 6; part++)
          expect(needsPart(parts, part), `part ${part}`).toBe(true);
        expect(needsPart(parts, 7)).toBe(false);
        expect(laterParts(parts)).toBe("");
      });

      it("takes only as many parts as it fills with REACH_PART_FLOOR each", () => {
        // 300 to 330 measured seconds: two parts of at least 120, not three.
        const selection = upTo(300, 30);
        const parts = reachParts(selection, timings);
        expect(parts).toHaveLength(2);
        for (const part of parts) expect(seconds(part)).toBeGreaterThanOrEqual(REACH_PART_FLOOR);
        expect(needsPart(parts, 3)).toBe(false);
      });

      it("keeps one part when a long file leaves a second part under REACH_PART_FLOOR", () => {
        // The longest measured file that still fits in one part beside about
        // a minute of short files, whichever the daily refresh of the records
        // makes it: two parts would hold that one file and a part under the
        // floor. upTo stops less than one short file past its minute.
        const room = REACH_PART_SECONDS - 60 - 5;
        const longest = files
          .filter((file) => (timings[file] ?? 0) <= room)
          .reduce((most, file) => ((timings[file] ?? 0) > (timings[most] ?? 0) ? file : most));
        const selection = [longest, ...upTo(60, 5)];
        expect(seconds(selection)).toBeGreaterThanOrEqual(2 * REACH_PART_FLOOR);
        expect(seconds(selection)).toBeLessThanOrEqual(REACH_PART_SECONDS);
        expect(reachParts(selection, timings)).toEqual([selection.toSorted()]);
      });
    });

    // INF-17739: three waiting changes held up to 56 recorded minutes of
    // repeats, so an edited file weighs its three rounds and a long set splits.
    it("weighs an edited file three times, so a long edited set spreads over more machines", () => {
      const edited = files.filter((file) => (timings[file] ?? 0) >= 60).slice(0, 12);
      const [reader = ""] = files.filter((file) => !edited.includes(file));
      const weighed = reachSeconds({ run: [reader], repeat: edited }, timings);
      expect(weighed[reader]).toBe(timings[reader]);
      for (const file of edited) expect(weighed[file]).toBe((timings[file] ?? 0) * 3);
      expect(reachParts(edited, weighed).length).toBeGreaterThan(
        reachParts(edited, timings).length,
      );
      // A request's matrix (ci.yml's edited_rounds) starts every one of them.
      const parts = reachParts(edited, weighed);
      expect(JSON.parse(partMatrix(parts))).toEqual(
        parts.map((_, at) => ({ part: at + 1, parts: parts.length })),
      );
    });

    it("runs the part a machine names, and fails a machine that counts the parts otherwise", () => {
      const parts = reachParts(files, timings);
      const count = parts.length;
      expect(reachPart(parts, "1")).toEqual(parts[0]);
      expect(reachPart(parts, `${count}/${count}`)).toEqual(parts[count - 1]);
      for (const unrun of [`2/${count + 1}`, `${count + 1}`, "0", "two"])
        expect(() => reachPart(parts, unrun), unrun).toThrow();
    });

    // INF-8593's velocity review, the captain's pick "Start later test parts
    // together with part 1; each part counts the parts itself and ends at
    // once when the change needs fewer": a machine started for a part past
    // the version's count has nothing to run, every counted part has a
    // machine, and the code checks start only the parts past the ones that
    // start at once.
    it("gives every counted part a machine, and ends a machine started for a part the version lacks", () => {
      const parts = reachParts(files, timings);
      const narrow = reachParts(files.slice(0, 1), timings);
      expect(narrow).toHaveLength(1);
      for (let part = 2; part <= REACH_PARTS_AT_ONCE; part++)
        expect(needsPart(narrow, part), `part ${part}`).toBe(false);
      expect(needsPart(parts, parts.length)).toBe(true);
      expect(needsPart(parts, parts.length + 1)).toBe(false);
      expect(() => needsPart(parts, 0)).toThrow();
      const started = [
        ...Array.from({ length: Math.min(parts.length, REACH_PARTS_AT_ONCE) }, (_, at) => at + 1),
        ...(JSON.parse(laterParts(parts) || "[]") as { part: number; parts: number }[]).map(
          (entry) => {
            expect(entry.parts).toBe(parts.length);
            return entry.part;
          },
        ),
      ];
      expect(started).toEqual(Array.from({ length: parts.length }, (_, at) => at + 1));
      expect(laterParts(narrow)).toBe("");
    });
  });
});
