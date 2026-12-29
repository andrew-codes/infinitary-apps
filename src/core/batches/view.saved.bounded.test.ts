import type { BatchChange, BatchRecord } from "@shared/batches";
import { AUTOMATIC_COMPUTER } from "@shared/placement";
import { expect, it } from "vitest";
import type { PracticeLineState } from "./practice";
import { batchesView } from "./view";

// Intent: INF-17282's approved plan for the captain's ask why a line with "30+ changes already
// fit" read "52 not checked yet". As one rule: the panel shows a saved result for a change only
// while that change is in line at the version the check read and no check of this app run stands,
// always with the check's age, and whatever batch is open now.
// Bounded check: every reading a check leaves, for a change at the same version or a newer one,
// beside one that joined since, over every batch that can be open, with and without a live check.

const CHECKED_AT = 40_000_000;
const [ONTO, OTHER, READ, NEWER] = ["1", "2", "3", "4"].map((digit) => digit.repeat(40)) as [
  string,
  string,
  string,
  string,
];

const waiting = (taskId: string, head: string): BatchChange => ({
  taskId,
  branch: `inf/${taskId}`,
  head,
  title: `fix: ${taskId}`,
  body: "",
  at: 1_000,
});

/** What the panel's row says for each reading, typed from the plan's words for it. */
const SHOWN: Record<PracticeLineState, object> = {
  fits: { practice: "fits" },
  rebuilding: { practice: "rebuilding" },
  "waiting-repair": { practice: "waiting-repair" },
  "waiting-base": { practiceWaitsKey: "MTR-9" },
  clashes: { practiceClashes: true },
  "clashes-change": { practiceClashesKey: "MTR-9" },
  "clashes-branch": { practiceClashesWith: "main" },
  moved: { practiceMoved: true },
  refused: { practiceRefused: "it changes nothing" },
};
const STATES = Object.keys(SHOWN) as PracticeLineState[];

const open = (head: string, stale: boolean): NonNullable<BatchRecord["open"]> => ({
  branch: "infinitary-batch/31",
  base: "0".repeat(40),
  head,
  since: 1_000,
  number: 31,
  members: [{ ...waiting("t-member", "5".repeat(40)), commit: head }],
  holds: 0,
  ...(stale ? { stale: true } : {}),
});
const BATCHES = {
  "the batch it was made on": open(ONTO, false),
  "no batch": undefined,
  "another batch": open(OTHER, false),
  "a stale batch": open(ONTO, true),
};

const READING =
  /^(practice|practiceWaitsKey|practiceClashes|practiceClashesKey|practiceClashesWith|practiceMoved|practiceRefused|practiceTrying|practiceWaitsBatch)$/;

it("shows a saved reading only for the version it read, with its age, and never over a live check", () => {
  let cases = 0;
  for (const state of STATES)
    for (const head of [READ, NEWER])
      for (const [batch, opened] of Object.entries(BATCHES))
        for (const live of [false, true]) {
          cases += 1;
          const checked = {
            onto: ONTO,
            held: false,
            branch: "main",
            entries: [
              {
                taskId: "t-read",
                head: READ,
                state,
                ahead: "t-ahead",
                reason: "it changes nothing",
              },
              { taskId: "t-gone", head: READ, state },
            ],
          };
          const [repo] = batchesView({
            repos: [
              {
                id: "repo-meter",
                name: "meter",
                path: "/projects/meter",
                setupKind: "clone",
                kind: "project",
                origin: null,
                host: { kind: "github", name: "github.com" },
                delivery: "queue-pr",
                autonomy: false,
                rigor: "standard",
                runsOn: AUTOMATIC_COMPUTER,
                batch: {
                  line: [waiting("t-read", head), waiting("t-joined", READ)],
                  receipts: [],
                  leftOut: [],
                  ...(opened ? { open: opened } : {}),
                  checked: { at: CHECKED_AT, ...checked },
                },
              },
            ],
            projectOf: () => undefined,
            place: () => "GitHub",
            reading: () => undefined,
            task: (taskId) => (taskId === "t-ahead" ? { key: "MTR-9", title: "Ahead" } : undefined),
            approval: () => undefined,
            review: () => undefined,
            practice: () => (live ? { onto: ONTO, held: false, entries: [] } : undefined),
            now: CHECKED_AT + 60_000,
          }).repos;
          const said = repo?.line.map((row) =>
            Object.fromEntries(Object.entries(row).filter(([field]) => READING.test(field))),
          );
          const stale = batch === "a stale batch";
          // A clash on an early run is only shown while the line would still go on that run.
          const shown =
            !live && head === READ && (state !== "clashes" || batch === "the batch it was made on");
          const none = stale ? { practiceWaitsBatch: true } : {};
          const where = `${state}, ${head === READ ? "same" : "newer"} version, ${batch}, ${live ? "live" : "saved"}`;
          expect(said, where).toEqual([shown ? SHOWN[state] : none, none]);
          expect(repo?.practiceAt, where).toBe(shown ? CHECKED_AT : undefined);
        }
  // Nine readings, two versions, four batches, with and without a live check.
  expect(cases).toBe(144);
});
