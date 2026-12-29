import { type SaidPart, said, saidLine, saidPart } from "@shared/i18n/said";
import {
  LOAD_ENDINGS,
  type LoadEndedRun,
  type LoadEnding,
  loadDemandSchema,
  peakFootprintSchema,
} from "@shared/load";
import type { LinePlace } from "@shared/placement";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { z } from "zod";
import type { TaskEvent } from "../storage/taskEventStore";
import { type TaskWriter, withShapeKey } from "./taskWriter";

const wholeMs = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** How a run left its line, by the word its English line has always used. */
const RUN_LEFT_HOW: Record<LoadEnding, SaidPart> = {
  released: saidPart("recordNoteTaskHeavyRunReleased"),
  cancelled: saidPart("recordNoteTaskHeavyRunCancelled"),
  left: saidPart("recordNoteTaskHeavyRunLeft"),
  lapsed: saidPart("recordNoteTaskHeavyRunLapsed"),
  refused: saidPart("recordNoteTaskHeavyRunRefused"),
};

/**
 * A run that left its line, as the home keeps it on its task: its times on
 * the home's own clock, in epoch milliseconds, and the computer whose line
 * held it, null for the first mate's own.
 */
export const keptLoadRunSchema = z.object({
  id: z.string().uuid(),
  computer: z.string().min(1).nullable(),
  how: z.enum(LOAD_ENDINGS),
  demand: loadDemandSchema,
  peakBytes: wholeMs.optional(),
  peakFootprint: peakFootprintSchema,
  readings: z.number().int().nonnegative(),
  /** The app restarted while it ran (`LoadEndedRun.countedSinceRestart`). */
  countedSinceRestart: z.literal(true).optional(),
  joined: wholeMs.optional(),
  admitted: wholeMs.optional(),
  ended: wholeMs,
  /** It left waiting for its task's move and keeps its place (`LoadEndedRun.place`). */
  place: z.object({ windowUsedMs: wholeMs.optional() }).optional(),
});
export type KeptLoadRun = z.infer<typeof keptLoadRunSchema>;

/**
 * An ended run placed on the home's clock: `at` is when the home heard it,
 * and each length counts back from its end. A length that reaches back past
 * the epoch leaves that time out.
 */
export function keptLoadRunOf(run: LoadEndedRun, computer: string | null, at: number): KeptLoadRun {
  const ended = Math.max(0, at - run.endedAgoMs);
  const admitted = run.ranMs === undefined ? undefined : ended - run.ranMs;
  const waitEnd = admitted ?? ended;
  const joined = run.waitedMs === undefined ? undefined : waitEnd - run.waitedMs;
  return {
    id: run.id,
    computer,
    how: run.how,
    demand: run.demand,
    ...(run.peakBytes === undefined ? {} : { peakBytes: run.peakBytes }),
    ...(run.peakFootprint ? { peakFootprint: true } : {}),
    readings: run.readings,
    ...(run.countedSinceRestart ? { countedSinceRestart: true } : {}),
    ...(joined !== undefined && joined >= 0 ? { joined } : {}),
    ...(admitted !== undefined && admitted >= 0 ? { admitted } : {}),
    ended,
    ...(run.place ? { place: run.place } : {}),
  };
}

/**
 * A declared heavy run that left its line, kept on its task (docs/heavy-runs.md,
 * "A run that ended"): a host `note` whose `data.heavyRun` holds its typed
 * facts and whose `ref` names the run, so the same run reported again finds
 * itself and is kept once. It is timeline evidence, never a row of Activity,
 * and `journal: true` keeps compaction from folding it into a count.
 */
export const KEPT_LOAD_RUN_PREFIX = "heavy-run:";

/** The facts of a kept heavy run, or undefined for any other event. */
export function keptLoadRunInEvent(
  event: Pick<TaskEvent, "kind" | "data" | "ref">,
): KeptLoadRun | undefined {
  if (event.kind !== "note" || !event.ref?.startsWith(KEPT_LOAD_RUN_PREFIX)) return undefined;
  const parsed = keptLoadRunSchema.safeParse(event.data?.heavyRun);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Keeps each run on its task in one transaction, unless that task already
 * holds it. Answers the ids it kept, held already, or whose task this record
 * does not have, which the line that sent them may stop sending.
 * A run that left waiting for its task's move keeps its place on its task
 * (`WorkShape.line_places`), due at once where the task runs when its move
 * already ended, and otherwise once the move ends (`MovedPlaces.moveEnded`).
 */
export function keepLoadRuns(
  writer: TaskWriter,
  runs: readonly { taskId: string; run: KeptLoadRun }[],
): string[] {
  const settled: string[] = [];
  writer.write(() => {
    for (const { taskId, run } of runs) {
      settled.push(run.id);
      if (!writer.store.get(taskId)) continue;
      const ref = `${KEPT_LOAD_RUN_PREFIX}${run.id}`;
      if (writer.events.latestAtForRef(taskId, "note", ref) !== undefined) continue;
      const line = saidLine(said("recordNoteTaskHeavyRunLeftLine", { how: RUN_LEFT_HOW[run.how] }));
      writer.addEvent({
        taskId,
        at: run.ended,
        actor: "host",
        kind: "note",
        text: line.text,
        data: { heavyRun: run, news: false, journal: true, said: line.said },
        ref,
        feed: false,
      });
      if (run.place) keepPlace(writer, taskId, run);
    }
  })();
  return settled;
}

/** Adds the place a run kept for its task's move to that open task (`keepLoadRuns`). */
function keepPlace(writer: TaskWriter, taskId: string, run: KeptLoadRun): void {
  const record = writer.store.get(taskId);
  // A closed task continues nowhere, so its runs keep no place.
  if (!record || (record.status !== "open" && record.status !== "active")) return;
  const move = record.shape?.computer_move;
  const crossing = move?.phase === "waiting" || move?.phase === "moving";
  const place: LinePlace = {
    id: run.id,
    demand: run.demand,
    ...(run.joined === undefined ? {} : { joined: run.joined }),
    ...(run.place?.windowUsedMs === undefined ? {} : { windowUsedMs: run.place.windowUsedMs }),
    left: run.ended,
    // Heard after its move ended: it goes back where the task runs now.
    ...(crossing ? {} : { due: record.deviceId ?? RUNS_ON_THIS_MAC }),
  };
  writer.patch(taskId, {
    shape: withShapeKey(record.shape, "line_places", [
      ...(record.shape?.line_places ?? []).slice(-63),
      place,
    ]),
  });
}
