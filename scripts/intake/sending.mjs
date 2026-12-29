/**
 * What GitHub's side of intake does, and the clock that keeps it and the local rounds apart
 * (docs/outside-intake.md, "On GitHub"). Both sides read this one file, so they change over at the
 * same moment: GitHub has an issue until it was owed a reply for `LOCAL_AFTER`, the local rounds from
 * then on, and an issue with a hand-off label the local rounds at once.
 */

const MINUTE = 60_000;

/** This file, as a path from the project's top: the posting job reads it on main again (`readSetting`). */
export const SETTING_FILE = "scripts/intake/sending.mjs";

/** Off, GitHub's side stores its decisions and writes nothing, and the local rounds list every owed item. */
export const GITHUB_HANDS_OVER = true;

/** Off while GITHUB_HANDS_OVER is on, a bug GitHub's side would answer is labeled for the local rounds instead. */
export const GITHUB_REPLIES = true;

/**
 * The two settings in another version of this file, given as text and never run. A setting is on
 * only when its line reads exactly as above, so a version that lost or reworded it writes nothing,
 * and replies are never on alone: the local rounds would answer the same issue.
 */
export function readSetting(text) {
  const on = (name) => new RegExp(`^export const ${name} = true;$`, "m").test(text);
  const handsOver = on("GITHUB_HANDS_OVER");
  return { handsOver, replies: handsOver && on("GITHUB_REPLIES") };
}

/**
 * Off, GitHub starts and reruns no outside pull request's checks (start-checks.mjs), and each version
 * waits for a maintainer's click again. It stands apart from the two above, which are about issues.
 */
export const GITHUB_STARTS = true;

/** GITHUB_STARTS in another version of this file, given as text and read as `readSetting` reads the others. */
export const readStarts = (text) => /^export const GITHUB_STARTS = true;$/m.test(text);

/** How long GitHub alone has an issue that carries no hand-off label. */
export const LOCAL_AFTER = 6 * 60 * MINUTE;

/**
 * GitHub posts nothing this long before the local rounds start, longer than one post can take to
 * land. It still reads and drafts an issue in that time, and hands it over with its draft.
 */
export const POST_MARGIN = 15 * MINUTE;

/** When a local round may list an unlabeled issue owed an answer since `iso`, in milliseconds. */
export const localFrom = (iso) => Date.parse(iso) + LOCAL_AFTER;

/**
 * Whether an unlabeled issue owed an answer since `iso` is on GitHub's list, and so not on a local
 * round's. Each list asks this one question, so an issue both date alike is on exactly one. One
 * whose oldest unanswered words come before the comments a side read is dated there by its newer
 * words, or not at all: until that side's next full sweep it can be on both lists or on neither.
 * GitHub posts nothing there, since `postsUntil` counts from its filing.
 */
export const onGitHubsList = (iso, now) => now < localFrom(iso);

/** The moment from which GitHub posts no first reply on an issue filed at `iso`, in milliseconds. */
export const postsUntil = (iso) => localFrom(iso) - POST_MARGIN;

/**
 * The start of either side's window, from when its previous one started. While GitHub's side hands over,
 * an issue may stay unanswered for `LOCAL_AFTER` before the local rounds take it, so both look that
 * much further back: else an older issue's new comment would read as owed a later reply.
 */
export const windowOf = (since, sends = GITHUB_HANDS_OVER) => (since === null || !sends ? since : new Date(Date.parse(since) - LOCAL_AFTER).toISOString());

/**
 * Off, GitHub thanks nobody when their work ships (docs/outside-intake.md, "Thanked on GitHub"), and
 * the maintainer turns the Outside intake thank-yous rule on again in its place. It stands apart from
 * GITHUB_HANDS_OVER and GITHUB_REPLIES: a thank-you is no first reply.
 */
export const GITHUB_THANKS = true;

/** `GITHUB_THANKS` in another version of this file, read as `readSetting` reads the others. */
export const readThanksSetting = (text) => /^export const GITHUB_THANKS = true;$/m.test(text);
