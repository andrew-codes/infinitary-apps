import { writeDiscordMark } from "../../scripts/intake/discord-mark.mjs";
import type {
  FeedbackDraft,
  SavedIssue,
  ThreadMessage,
} from "../../scripts/intake/feedback-check.mjs";
import { FROM_DISCORD, NEEDS_TRIAGE } from "../../scripts/intake-labels.mjs";

/** The made-up forum both check tests write in: its accounts, and what a passing draft looks like. */
export const CREW = "example-maintainer";
export const SERVER = "100000000000000001";
export const BOT = "100000000000000009";
export const ANA = "200000000000000001";
export const BEN = "200000000000000002";

const DISCORD_EPOCH = 1_420_070_400_000n;
/** Discord's own ID for a message posted at `time`, `nth` of that millisecond. */
export const idAt = (time: number, nth = 0) =>
  (((BigInt(time) - DISCORD_EPOCH) << 22n) + BigInt(nth)).toString();

export type Target = { thread: string; message: string; matter: number };

export const said = (
  id: string,
  author: string,
  time: number,
  more: Partial<ThreadMessage> = {},
): ThreadMessage => ({
  id,
  author: { id: author, ...(author === BOT ? { bot: true } : {}) },
  time: new Date(time).toISOString(),
  content: "The board stays empty after an update.",
  ...more,
});

export const bugDraft = (target: Target): FeedbackDraft & { body: string; labels: string[] } => ({
  title: "The board stays empty after an update",
  labels: ["bug", NEEDS_TRIAGE, FROM_DISCORD],
  body: [
    "*An AI agent wrote this issue from a post on Infinitary's Discord, in its own words.*",
    "",
    "### What happened",
    "",
    "The board shows no tasks after updating, until the app is restarted.",
    "",
    "### Infinitary version",
    "",
    "0.8.21",
    "",
    "### Computer and system",
    "",
    "A Mac with macOS 26",
    "",
    `[The thread on Discord](https://discord.com/channels/${SERVER}/${target.thread})`,
    "",
    writeDiscordMark(target),
  ].join("\n"),
});

export const issueFrom = (
  number: number,
  target: Target,
  time: number,
  login = CREW,
): SavedIssue => ({
  number,
  body: bugDraft(target).body,
  created_at: new Date(time).toISOString(),
  user: { login },
  labels: [{ name: "bug" }, { name: FROM_DISCORD }],
});

export const answerTo = (
  target: Target,
  author: string,
  content = "Ahoy, and thank you!",
): FeedbackDraft => ({
  channel: target.thread,
  content,
  reply_to: target.message,
  ping: [author],
});
