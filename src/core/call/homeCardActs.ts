import { cardClickHolds } from "../orchestrator/automaticChoice";
import type { CardDrafts } from "../orchestrator/cardDrafts";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { TaskService } from "../tasks/taskService";
import { homeCallCards } from "./callCards";
import type { CallsOptions } from "./calls";
import type { VoiceCardHost } from "./voiceCardActs";

/** Why a press or reply did not go, in the words the core refused it with. */
function refusalOf(error: unknown): { refusal: string } {
  return { refusal: error instanceof Error ? error.message : String(error) };
}

/**
 * A call's voice on the card in front, through the same doors a window's
 * click and `infinitary-axi card` take (docs/live-voice.md, "Answering the
 * card in front"): the stage's card, its draft's one writer, the card's
 * choice, a note's own button and its thread. The call marks each press and
 * reply as the voice's (`asTheVoice`) before it comes here.
 */
export function homeVoiceCardHost(input: {
  supervisor: Pick<CrewSupervisor, "cards" | "cardActions" | "pressNote">;
  drafts: Pick<CardDrafts, "of" | "change">;
  tasks: Pick<TaskService, "get">;
}): VoiceCardHost {
  const { supervisor, drafts, tasks } = input;
  return {
    card: (cardId) => supervisor.cards.shown(cardId),
    draft: (cardId) => drafts.of(cardId),
    changeDraft: (cardId, change) => drafts.change(cardId, change),
    holds: (card) =>
      cardClickHolds(card.taskId ? tasks.get(card.taskId)?.delivery : undefined, card),
    press: (cardId, actionId, answers, submission) => {
      try {
        const { effect } = supervisor.cardActions.act(
          cardId,
          actionId,
          "voice",
          answers.length > 0 ? { answers } : null,
          submission,
        );
        supervisor.cards.flushBroadcast();
        return effect ? { effect } : {};
      } catch (error) {
        return refusalOf(error);
      }
    },
    pressNote: (cardId, answers, submission) => {
      try {
        supervisor.pressNote(cardId, submission, answers.length > 0 ? { answers } : undefined);
        supervisor.cards.flushBroadcast();
        return {};
      } catch (error) {
        return refusalOf(error);
      }
    },
    reply: (cardId, words) => {
      try {
        supervisor.cardActions.replyFromView(cardId, { text: words }, undefined, null);
        return {};
      } catch (error) {
        return refusalOf(error);
      }
    },
  };
}

/** What a call reads and does with the home's cards: the cards its voice can bring up and the card in front. */
export function homeCallCardDoors(
  input: Parameters<typeof homeVoiceCardHost>[0],
): Required<Pick<CallsOptions, "cards" | "cardActs">> {
  const { supervisor, tasks } = input;
  return {
    cards: homeCallCards({
      places: () => supervisor.cards.places(),
      // The card service's open cards hold every card its places name, with no database read.
      card: (cardId) => supervisor.cards.get(cardId),
      task: (taskId) => tasks.get(taskId),
    }),
    cardActs: homeVoiceCardHost(input),
  };
}
