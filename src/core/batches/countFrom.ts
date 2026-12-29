import type { BatchRecord } from "@shared/batches";
import type { OwnEarlierAt } from "@shared/workCopies";
import { type BatchBranchVersion, mergedAt, recordedVersions } from "./branchVersions";
import { changeLineBatchBases } from "./line";

/**
 * Where the merge card counts `taskId`'s change at `head` from, as the
 * combine reads it (docs/forge.md, "Line counts on merge cards"). `bases`:
 * the batch versions the count takes the nearest of that the change's branch
 * holds. A change no mark covers is read, as the combine reads it
 * (`readFrom`, `./versionsUnder`), from every version the record names that
 * carried another change or whose changes it cannot say, and from every
 * ended version whose changes all merged, so the work of other changes there
 * is not counted. `ownEarlier`: each of
 * them that carried an earlier version of this change that has not merged
 * there, whose files the count takes out of that version first, as the
 * combine does (`ownWork`, `./ownEarlier`), so they are counted.
 */
export function changeCountFrom(
  record: BatchRecord,
  taskId: string,
  head: string | undefined,
): { bases: string[]; ownEarlier: OwnEarlierAt[] } {
  const entries = [...record.line, ...(record.open?.members ?? [])].filter(
    (entry) => entry.taskId === taskId,
  );
  const marks = entries.flatMap((entry) => (entry.onBatch ? [entry.onBatch] : []));
  const versions = [...marks, ...recordedVersions(record)];
  const kept = entries.find((entry) => entry.head === head);
  const read = kept?.onBatch
    ? []
    : [
        ...versions
          .filter(
            ({ members }) =>
              members.length === 0 || members.some((member) => member.taskId !== taskId),
          )
          .map((version) => version.head),
        // A version whose every change merged is on the default branch whole: the combine
        // carries none of its work again with this change.
        ...(record.endedVersions ?? [])
          .filter((version) => version.tasks.length === 0)
          .map((version) => version.head),
      ];
  const bases = [...new Set([...changeLineBatchBases(record, taskId, head), ...read])];
  const ownEarlier = bases.flatMap((base) => {
    const version = versions.find((each) => each.head === base);
    const places = version ? earlierPlaces(record, taskId, version) : [];
    return version && places.length
      ? [{ version: base, changes: version.members.length, places }]
      : [];
  });
  return { bases, ownEarlier };
}

/** The places among `version`'s changes of `taskId`'s earlier versions that did not merge there. */
function earlierPlaces(record: BatchRecord, taskId: string, version: BatchBranchVersion): number[] {
  return version.members.flatMap((member, place) =>
    member.taskId === taskId && !mergedAt(record, member) ? [place] : [],
  );
}
