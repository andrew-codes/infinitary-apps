import { chipWords, HERE, SYSTEM_WORDS } from "@shared/deviceNames";
import type { DeviceChip, DeviceSystem } from "@shared/devices";
import { type Said, type SaidPart, said, saidLine, saidPart } from "@shared/i18n/said";
import { toolName } from "@shared/runsIn";
import type { MoveRefusal } from "./automaticPlacement";

/**
 * Why a computer cannot take a started task for what it runs, each as the
 * fact a window words and its English for an agent (docs/i18n/task-move.md).
 *
 * `there` is the computer's name, or null for the first mate's own computer,
 * which each sentence says in a message of its own: a reason fills a blank of
 * the line that says a move did not start, and a fact nests one level deep.
 */

const named = <F extends SaidPart>(
  there: string | null,
  other: (computer: string) => F,
  here: F,
) => (there === null ? here : other(there));

/** Its system, chip and programs could not be read; `unanswered` when it did not answer at all. */
export function platformUnread(there: string | null, unanswered = false): MoveRefusal {
  return {
    ...saidLine(
      named(
        there,
        (computer) => saidPart("crewmateMoveUnread", { computer }),
        saidPart("crewmateMoveUnreadHere"),
      ),
    ),
    ...(unanswered ? { unanswered: true as const } : {}),
  };
}

/** It runs a system the task does not run on. */
export function otherSystem(
  there: string | null,
  runs: DeviceSystem | undefined,
  needs: readonly DeviceSystem[],
): MoveRefusal {
  const words = needs.map((each) => SYSTEM_WORDS[each]);
  const [first, second] = words;
  if (!runs || !first || words.length > 2)
    return {
      ...platformUnread(there),
      // i18n-exempt: agents read this English; a window words platformUnread's fact
      text: `${there ?? HERE.this} runs ${runs ? SYSTEM_WORDS[runs] : "a system Infinitary cannot read"}, and this task runs on ${words.join(" or ")}.`,
    };
  const system = SYSTEM_WORDS[runs];
  return saidLine(
    second === undefined
      ? named(
          there,
          (computer) => saidPart("crewmateMoveOtherSystem", { computer, system, needs: first }),
          saidPart("crewmateMoveOtherSystemHere", { system, needs: first }),
        )
      : named(
          there,
          (computer) =>
            saidPart("crewmateMoveOtherSystems", { computer, system, needs: first, other: second }),
          saidPart("crewmateMoveOtherSystemsHere", { system, needs: first, other: second }),
        ),
  );
}

/** It has a chip the task does not run on, in the words its system uses for one. */
export function otherChip(
  there: string | null,
  has: DeviceChip | undefined,
  system: DeviceSystem,
  needs: readonly DeviceChip[],
): MoveRefusal {
  const [needed] = needs;
  if (!has || !needed)
    return {
      ...platformUnread(there),
      // i18n-exempt: agents read this English; a window words platformUnread's fact
      text: `${there ?? HERE.this} has ${has ? chipWords(has, system) : "a chip Infinitary cannot read"}, and this task runs on ${needs.map((each) => chipWords(each, system)).join(" or ")}.`,
    };
  if (system === "macos") {
    const chips = { chip: chipWords(has, system), needs: chipWords(needed, system) };
    return saidLine(
      named(
        there,
        (computer) => saidPart("crewmateMoveOtherChip", { computer, ...chips }),
        saidPart("crewmateMoveOtherChipHere", chips),
      ),
    );
  }
  return saidLine(
    needed === "arm64"
      ? named(
          there,
          (computer) => saidPart("crewmateMoveNeedsArm", { computer }),
          saidPart("crewmateMoveNeedsArmHere"),
        )
      : named(
          there,
          (computer) => saidPart("crewmateMoveNeedsIntelAmd", { computer }),
          saidPart("crewmateMoveNeedsIntelAmdHere"),
        ),
  );
}

/** It lacks programs the task needs. */
export function missingPrograms(there: string | null, missing: readonly string[]): MoveRefusal {
  const programs = missing.map(toolName).join(", ");
  return saidLine(
    named(
      there,
      (computer) => saidPart("crewmateMoveMissingPrograms", { computer, programs }),
      saidPart("crewmateMoveMissingProgramsHere", { programs }),
    ),
  );
}

/** Whether it is signed in where the project lives could not be read. */
export function signInUnread(there: string | null, host: string): MoveRefusal {
  return saidLine(
    named(
      there,
      (computer) => saidPart("crewmateMoveSignInUnread", { computer, host }),
      saidPart("crewmateMoveSignInUnreadHere", { host }),
    ),
  );
}

/** It is not signed in where the project lives. */
export function notSignedIn(there: string | null, host: string, project: string): MoveRefusal {
  return saidLine(
    named(
      there,
      (computer) => saidPart("crewmateMoveNotSignedIn", { computer, host, project }),
      saidPart("crewmateMoveNotSignedInHere", { host, project }),
    ),
  );
}

/** It did not answer whether it can take the task when the move was asked. */
export function noAnswer(there: string | null, error: string): SaidPart {
  return named(
    there,
    (computer) => saidPart("crewmateMoveNoAnswer", { computer, error }),
    saidPart("crewmateMoveNoAnswerHere", { error }),
  );
}

/** It did not answer a move that waits and asks it again. */
export function noAnswerWaiting(there: string | null, error: string): SaidPart {
  return named(
    there,
    (computer) => saidPart("crewmateMoveNoAnswerWaiting", { computer, error }),
    saidPart("crewmateMoveNoAnswerWaitingHere", { error }),
  );
}

/** It answered, but gave no current reading for a move the app asked itself, which waits and asks it again. */
export function noReadingWaiting(there: string | null): SaidPart {
  return named(
    there,
    (computer) => saidPart("crewmateMoveNoReadingWaiting", { computer }),
    saidPart("crewmateMoveNoReadingWaitingHere"),
  );
}

/** A task the app was moving off it was kept there meanwhile. */
export function refusedKept(there: string | null): MoveRefusal {
  return saidLine(
    named(
      there,
      (computer) => saidPart("crewmateMoveRefusedKept", { computer }),
      saidPart("crewmateMoveRefusedKeptHere"),
    ),
  );
}

/** It could no longer take a task the app was moving to it by the end of the task's turn. */
export function refusedNoLonger(there: string | null): MoveRefusal {
  return saidLine(
    named(
      there,
      (computer) => saidPart("crewmateMoveRefusedNoLonger", { computer }),
      saidPart("crewmateMoveRefusedNoLongerHere"),
    ),
  );
}

/** The working copy a moved task left on it is still there. */
export function leftCopyStays(there: string | null, error: string | SaidPart): Said {
  return there === null
    ? said("crewmateMoveLeftCopyStaysHere", { error })
    : said("crewmateMoveLeftCopyStays", { computer: there, error });
}
