/**
 * The hidden mark that ties a GitHub issue or comment to the Discord post it retells
 * (docs/discord-feedback.md, "The mark"):
 * `<!-- infinitary-discord v1 thread=ID message=ID matter=N [told=KEY,KEY] -->`.
 * `message` is the post the matter was written in, `matter` counts the matters of that post from 1,
 * and `told` lists what already went back to the thread.
 *
 * Anyone can type a mark on GitHub, so nothing reads one except through `trustedMark`: on an issue
 * labeled FROM_DISCORD, or a comment on one, that the account the crew files under made.
 */

import { FROM_DISCORD } from "../intake-labels.mjs";

const TOLD = String.raw`(?:question|outcome|release):[A-Za-z0-9._-]+`;
const MARK = new RegExp(
  String.raw`<!-- infinitary-discord v1 thread=(\d{15,20}) message=(\d{15,20}) matter=([1-9]\d?)(?: told=(${TOLD}(?:,${TOLD})*))? -->`,
  "g",
);
const TOLD_KEY = new RegExp(`^${TOLD}$`);

/** Whether `key` can name something told: `question:COMMENT`, `outcome:COMMENT` or `release:TAG`. */
export const isToldKey = (key) => TOLD_KEY.test(key);

export function writeDiscordMark({ thread, message, matter, told = [] }) {
  const mark = `<!-- infinitary-discord v1 thread=${thread} message=${message} matter=${matter}${told.length ? ` told=${told.join(",")}` : ""} -->`;
  if (!readDiscordMark(mark)) throw new Error("A Discord mark needs a thread, a message, a matter from 1 to 99 and known told keys");
  return mark;
}

/** The one mark `body` holds; null for none, and for two or more, since neither can then be told from a planted one. */
export function readDiscordMark(body) {
  const found = [...String(body ?? "").matchAll(MARK)];
  if (found.length !== 1) return null;
  const [, thread, message, matter, told] = found[0];
  return { thread, message, matter: Number(matter), told: told ? told.split(",") : [] };
}

const sameLogin = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();
const labelNames = (item) => (item.labels ?? []).map((label) => (typeof label === "string" ? label : label.name));

/** Whether the crew's account filed this issue from Discord. */
export const isFromDiscord = (issue, login) => sameLogin(issue?.user?.login, login) && labelNames(issue).includes(FROM_DISCORD);

/** The mark of an issue the crew's account `login` filed from Discord, or null. */
export const trustedMark = (issue, login) => (isFromDiscord(issue, login) ? readDiscordMark(issue.body) : null);

/** The mark of a comment the crew's account wrote on such an issue, or null. */
export const trustedCommentMark = (comment, login) => (sameLogin(comment?.user?.login, login) ? readDiscordMark(comment.body) : null);
