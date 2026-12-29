import {
  type DeviceView,
  deviceNamed,
  deviceRunsWork,
  deviceTakesWork,
  wordedDeviceLabel,
} from "./devices";
import * as m from "./i18n/messages.generated";
import { englishOf, type SaidPart, saidPart } from "./i18n/said";
import { SaidError } from "./i18n/saidError";
import { AUTOMATIC_COMPUTER } from "./placement";
import { RUNS_ON_THIS_MAC } from "./repos";

/** Resolve a placement selector once; records keep IDs, never mutable names. */
export function resolveWorkComputer(
  asked: string,
  computers: readonly (Pick<DeviceView, "id" | "name"> & { ownName?: string | undefined })[],
  stateTool = "app_state",
): string {
  const selector = asked.trim();
  if (
    selector === AUTOMATIC_COMPUTER ||
    selector === RUNS_ON_THIS_MAC ||
    computers.some((computer) => computer.id === selector)
  )
    return selector;
  // The name the person chose and the computer's own both select it.
  const matches = computers.filter((computer) => deviceNamed(computer, selector));
  const [match] = matches;
  if (matches.length === 1 && match) return match.id;
  if (matches.length > 1)
    throw new Error(
      `More than one computer that runs work is named "${selector}". Use its deviceId: ${matches.map((computer) => `${computer.name} (${computer.id})`).join(", ")}.`,
    );
  throw new SaidError(saidPart("crewmateMoveNoSuchComputer"), noSuchComputerWords(stateTool));
}

/**
 * Resolve where a project's next task starts among computers that run work,
 * refusing one whose Can take work is off with the words that say how to
 * turn it on (docs/devices.md, "What a computer can do"). Tasks already
 * there are not asked about here: they finish where they started.
 */
export function resolveTakingWork(asked: string, computers: readonly DeviceView[]): string {
  const resolved = resolveWorkComputer(
    asked,
    computers.filter((device) => deviceRunsWork(device.kind)),
  );
  const device = computers.find((each) => each.id === resolved);
  if (device && !deviceTakesWork(device))
    throw new Error(m.devicesTakesNoWork({ device: wordedDeviceLabel(device) }));
  return resolved;
}

/** What the first mate hears when it names a computer that no longer runs work. */
export function noSuchComputerWords(stateTool: string): string {
  // i18n-exempt: served to the first mate, whose text stays English
  return `No computer that runs work has that deviceId. Look with ${stateTool}.`;
}

/**
 * Why a computer whose Can take work is off takes no new task and no move
 * (docs/devices.md, "What a computer can do").
 */
export function takesNoNewWorkSaid(name: string): SaidPart {
  return saidPart("crewmateMoveTakesNoNewWork", { computer: name });
}

/** `takesNoNewWorkSaid` in English, for the words the first mate reads. */
export function takesNoNewWorkWords(name: string): string {
  return englishOf(takesNoNewWorkSaid(name));
}
