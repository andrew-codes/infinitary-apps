import { saidLine, saidPart } from "@shared/i18n/said";
import { failureLine } from "@shared/i18n/saidError";
import type { WorkOrderRequest, WorkOrderResponse } from "@shared/work";
import { type LandingCheck, unreadTipCheck } from "../workspace/landingRehearsal";

type MoveCheck = "inf:working-copy:move-check";

/** What a home move's rehearsal asks of the computer the task moves to (`inf:working-copy:move-check`). */
export interface MoveCheckInput {
  repoId: string | null;
  head?: string;
  branch: string;
  needBytes: number;
  leftGoes?: boolean;
}

/** What a home move's rehearsal reaches on this Mac and of the computer the task moves to. */
export interface RehearsalReach {
  homeRepo: (repoId: string | null) => Promise<string | undefined>;
  /** Where the project comes from there; throws when that computer is too old to take it. */
  movingOrigin: (
    repoId: string | null,
  ) => Promise<{ prepared?: { pushOrigin?: string } | null; origin?: string }>;
  check: (args: WorkOrderRequest<MoveCheck>[0]) => Promise<WorkOrderResponse<MoveCheck>>;
}

/**
 * A move's rehearsal on the computer the task moves to
 * (`inf:working-copy:move-check`, docs/helper.md, "A move's rehearsal"):
 * what making the task's working copy there would refuse, read before
 * anything is let go, changing nothing on either computer. A branch tip that
 * computer could not read against `head` is read here against the commits
 * this Mac holds of it.
 */
export async function rehearseMoveIn(
  reach: RehearsalReach,
  taskId: string,
  input: MoveCheckInput,
): Promise<LandingCheck> {
  const repoDir = await reach.homeRepo(input.repoId);
  if (!repoDir)
    return {
      refused: {
        kind: "repository",
        ...saidLine(saidPart("crewmateMoveRefusedNoRepository")),
      },
    };
  let origin: string | undefined;
  let pushOrigin: string | undefined;
  try {
    const found = await reach.movingOrigin(input.repoId);
    origin = found.origin;
    pushOrigin = found.prepared?.pushOrigin;
  } catch (caught) {
    return { refused: { kind: "build", ...failureLine(caught) } };
  }
  const answer = await reach.check({
    task: taskId,
    ...(origin
      ? { project: { origin, ...(pushOrigin ? { pushOrigin } : {}) } }
      : input.repoId
        ? { project: { local: input.repoId } }
        : {}),
    ...(input.head ? { head: input.head } : {}),
    branch: input.branch,
    needBytes: input.needBytes,
    ...(input.leftGoes ? { leftGoes: true } : {}),
  });
  if (answer.outcome === "refused")
    return { refused: { kind: answer.kind, text: answer.text, said: answer.said } };
  if (answer.outcome === "unread")
    return unreadTipCheck(repoDir, answer.branch, answer.tip, input.head);
  return {};
}
