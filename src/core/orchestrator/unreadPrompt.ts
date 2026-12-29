import { computerBehind } from "../connection/contractChanges";
import { OrderTooLongError } from "../connection/orderFrame";
import { NotOpenThere, UseOnRefusal } from "../placed/crewMachines";
import { localYesRefusalOf } from "../policy/localYes";
import { ClientStartShortage, StoppedBeforeStartError } from "../session/session";
import type { CrewCore } from "./crewCore";
import type { FoldToTell } from "./crewFolds";
import type { TaskRuntime } from "./crewRuntime";
import { returnServedFacts } from "./crewServedFacts";

/** What a turn's prompt told beside its lane rows, which go back to the lane by themselves. */
export type ToldPrompt = {
  /** It named the report a stopped turn kept (`CrewTurns.keptReportToTell`). */
  kept: boolean;
  /** Its words, once handed over with their facts. */
  served?: string;
  /** The fold it told, as handed over. */
  fold?: FoldToTell;
};

/**
 * The conversation never read the prompt that told `told`: the next turn tells all of it again.
 * Run before the turn ends, since its end can start the next turn at once.
 */
export function tellAgain(core: CrewCore, task: TaskRuntime, told: ToldPrompt): void {
  if (told.kept) task.keptReportTold = undefined;
  if (told.served !== undefined) returnServedFacts(task, told.served);
  if (told.fold) core.sessions.returnFold(task, told.fold);
}

/**
 * Whether a prompt failed with a refusal that comes before any model takes it. Any other failure
 * can follow a read, so what the session's events said of it stands.
 */
export function refusedUnread(caught: unknown): boolean {
  return (
    caught instanceof StoppedBeforeStartError ||
    caught instanceof NotOpenThere ||
    caught instanceof UseOnRefusal ||
    caught instanceof OrderTooLongError ||
    caught instanceof ClientStartShortage ||
    localYesRefusalOf(caught) !== undefined ||
    computerBehind(caught) !== undefined
  );
}
