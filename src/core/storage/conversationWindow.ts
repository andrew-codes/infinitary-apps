import type { ConversationRound } from "@shared/conversation";
import type { ConversationWindowInput } from "@shared/reviewWindow";
import { readConversation } from "./conversationRead";
import type { AppDatabase } from "./db";

/**
 * Past every round id: ids are a record's letter, a colon and its padded
 * row number, so a cursor at `until` with this id reads that moment's rounds too.
 */
const AFTER_EVERY_ID = "~";

/**
 * The person's rounds in a review window (docs/axi-commands.md, "Reading a
 * review window"), newest first, from the conversation's own paged read
 * (`readConversation`): a page from `before`, or from `until` itself, that
 * stops at the first round older than `since`.
 */
export function readConversationWindow(
  db: AppDatabase,
  input: ConversationWindowInput,
): { rounds: ConversationRound[]; more: boolean } {
  const page = readConversation(db, {
    before: input.before ?? { at: input.until, id: AFTER_EVERY_ID },
    limit: input.limit,
  });
  const rounds = page.rounds.filter((round) => round.at >= input.since);
  return { rounds, more: page.more && rounds.length === page.rounds.length };
}
