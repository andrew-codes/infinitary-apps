import { batchesView } from "../../src/core/batches/view";
import type { BatchRecord } from "../../src/shared/batches";
import { AUTOMATIC_COMPUTER } from "../../src/shared/placement";
import type { RepoView } from "../../src/shared/repos";
import { AT } from "./combineHost";
import type { practiceAt } from "./practiceAt";

/**
 * The waiting line as the Batches panel reads it eight minutes after `AT`, from a record and,
 * with one, the app run whose practice is under way (practice.kept.test.ts, practice.shown.test.ts).
 * A change's key is its task's id.
 */
export function practicePanel(record: BatchRecord, practice?: ReturnType<typeof practiceAt>) {
  const repo: RepoView = {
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
    batch: record,
  };
  const [shown] = batchesView({
    repos: [repo],
    projectOf: () => undefined,
    place: () => "GitHub",
    reading: () => undefined,
    task: (taskId) => ({ key: taskId, title: taskId }),
    approval: () => undefined,
    review: () => undefined,
    now: AT + 8 * 60_000,
    ...(practice ? { practice: () => practice.snapshot() } : {}),
  }).repos;
  const said = (row: NonNullable<typeof shown>["line"][number]) => {
    if (row.practiceMoved) return "moved";
    if (row.practiceTrying) return "being tried";
    if (row.practiceRefused) return `refused: ${row.practiceRefused}`;
    const clash = row.practiceClashesKey ?? row.practiceClashesWith;
    if (clash) return `clashes with ${clash}`;
    if (row.practiceWaitsKey) return `waits for ${row.practiceWaitsKey}`;
    return row.practice
      ? [row.practice, row.practiceAheadKey].filter(Boolean).join(", clashed with ")
      : "not checked yet";
  };
  return { at: shown?.practiceAt, line: shown?.line.map((row) => [row.taskId, said(row)]) };
}
