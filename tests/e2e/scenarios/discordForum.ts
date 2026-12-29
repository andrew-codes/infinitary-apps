import { DISCORD_STAND_IN as S } from "../../helpers/discordStandIn";
import { integrationCalls } from "./integrationCalls";

/**
 * A crewmate answers posts in a Discord forum through the person's bot
 * (`integrations-discord-forum.spec.ts`): the first brief answers one post,
 * naming its forum, and the captain keeps that forum; the second answers
 * another post there, names that forum for a post in another one, and then
 * names that post's own forum. The posts' ids are the spec's, known before it opens them.
 */
const name = "Discord";
const action = "send_message";
export const FORUM_POST = "1454000000000000001";
export const FORUM_LATER_POST = "1454000000000000002";
export const OTHER_FORUM_POST = "1454000000000000003";

export const FORUM_FIRST_MARKER = "answer the first idea through Discord";
export const FORUM_FIRST_WORDS = "Thanks, a dark theme would help others too.";
export const FORUM_LATER_MARKER = "answer the newer ideas through Discord";
export const FORUM_LATER_WORDS = "Thanks, which page do you mean?";
export const FORUM_OUTSIDE_WORDS = "Thanks, that crash is known.";
export const FORUM_OTHER_WORDS = "Thanks, which file did you export?";
const reason = "Answer the ideas people posted, as you asked.";
const report = "Discord answered: ";
const send = (channel: string, content: string, forum?: string) => ({
  integration: name,
  action,
  input: { channel, ...(forum ? { forum } : {}), content },
  mark: content,
});

export const discordForumFirst = integrationCalls({
  marker: FORUM_FIRST_MARKER,
  reason,
  report,
  calls: [send(FORUM_POST, FORUM_FIRST_WORDS, S.ideas)],
});
export const discordForumLater = integrationCalls({
  marker: FORUM_LATER_MARKER,
  reason,
  report,
  calls: [
    send(FORUM_LATER_POST, FORUM_LATER_WORDS, S.ideas),
    send(OTHER_FORUM_POST, FORUM_OUTSIDE_WORDS, S.ideas),
    send(OTHER_FORUM_POST, FORUM_OTHER_WORDS, S.crashes),
  ],
});
