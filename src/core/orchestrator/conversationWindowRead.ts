import type { ConversationCard, ConversationRound } from "@shared/conversation";
import type { ConversationWindowRound } from "@shared/reviewWindow";
import type { TaskService } from "../tasks/taskService";
import type { CardThreads } from "./cardThreads";

/**
 * The person's rounds as a crewmate reads them (docs/axi-commands.md,
 * "Reading a review window"): their own words whole, and a card's title and
 * button words marked where an unsafe data reader's task owns the card, as
 * every agent read of a reader's card marks them (docs/agents-reach.md).
 * Any card on a reader's task is marked, the first mate's own included:
 * marking words that need none costs a reminder, leaving a reader's unmarked
 * would serve a stranger's words as the person's.
 */
export function servedConversationRounds(
  rounds: readonly ConversationRound[],
  tasks: Pick<TaskService, "get">,
  threads: Pick<CardThreads, "servedCardWords">,
): ConversationWindowRound[] {
  const fromReader = (card: ConversationCard) =>
    card.taskId !== undefined && tasks.get(card.taskId)?.shape?.unsafe_data_reader === true;
  const served = (card: ConversationCard, words: string) =>
    fromReader(card)
      ? threads.servedCardWords({ id: card.id, author: "crewmate", taskId: card.taskId }, words)
      : words;
  const cardOf = (card: ConversationCard) => ({
    title: served(card, card.title),
    ...(card.taskKey ? { task: card.taskKey } : {}),
  });
  return rounds.map((round) => {
    const base = {
      id: round.id,
      at: new Date(round.at).toISOString(),
      ...(round.spoken ? { spoken: true as const } : {}),
    };
    if (round.kind === "choice")
      return {
        ...base,
        kind: "choice",
        words: served(round.card, round.label),
        card: cardOf(round.card),
      };
    if (round.kind === "reply")
      return { ...base, kind: "reply", words: round.words ?? round.you, card: cardOf(round.card) };
    return {
      ...base,
      kind: "message",
      words: round.words ?? round.you,
      ...(round.replaces !== undefined ? { replaces: round.replaces } : {}),
      ...(round.takenBack ? { taken_back: true as const } : {}),
      ...(round.through ? { through: round.through } : {}),
    };
  });
}
