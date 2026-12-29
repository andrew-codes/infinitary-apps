import { type SaidPart, saidPart } from "./i18n/said";

/**
 * The text and tool rules a custom connection's finished reply is read by
 * (docs/custom-api.md, "Protocol and storage profile"), by the names a failed
 * turn carries. A name says which rule was met and holds nothing from the reply.
 */
export const CUSTOM_REPLY_RULES = [
  "call-id-empty",
  "call-id-long",
  "call-id-characters",
  "call-id-reused",
  "tool-name-empty",
  "tool-name-long",
  "tool-name-characters",
  "tool-not-offered",
  "tool-results",
  "empty-reply",
  "secret-echo",
] as const;
export type CustomReplyRule = (typeof CUSTOM_REPLY_RULES)[number];

/**
 * The app's own refusal of a custom connection's reply, as `turn_failed`
 * carries it. `rule` stays an open string on the wire, so a computer that runs
 * work on a newer build can name a rule this one lacks.
 */
export type ReplyRefused = {
  rule: string;
  /** The rule is met by the conversation already held, so the request was never sent and no later try in it can pass. */
  conversation?: true;
};

export function isCustomReplyRule(rule: string): rule is CustomReplyRule {
  return (CUSTOM_REPLY_RULES as readonly string[]).includes(rule);
}

/**
 * Whether one refusal is enough to stop asking: the conversation itself breaks
 * the rule, or the model was already told each time that the tool is not
 * offered (`UNOFFERED_TOOL_REPLIES_MAX`). Any other rule is met by one reply,
 * and the next may differ.
 */
export function replyRefusalIsFinal(refused: ReplyRefused): boolean {
  return refused.conversation === true || refused.rule === "tool-not-offered";
}

const RULE_LINES: Record<CustomReplyRule, SaidPart> = {
  "call-id-empty": saidPart("feedReplyCallIdEmpty"),
  "call-id-long": saidPart("feedReplyCallIdLong"),
  "call-id-characters": saidPart("feedReplyCallIdCharacters"),
  "call-id-reused": saidPart("feedReplyCallIdReused"),
  "tool-name-empty": saidPart("feedReplyToolNameEmpty"),
  "tool-name-long": saidPart("feedReplyToolNameLong"),
  "tool-name-characters": saidPart("feedReplyToolNameCharacters"),
  "tool-not-offered": saidPart("feedReplyToolNotOffered"),
  "tool-results": saidPart("feedReplyToolResults"),
  "empty-reply": saidPart("feedReplyEmpty"),
  "secret-echo": saidPart("feedReplySecretEcho"),
};

/** The line that says which rule was met, or undefined for a newer build's rule this one cannot word. */
export function replyRuleSaid({ rule }: ReplyRefused): SaidPart | undefined {
  return isCustomReplyRule(rule) ? RULE_LINES[rule] : undefined;
}

/** A saved or sent `replyRefused`, read back; undefined for anything else. */
export function replyRefusedOf(value: unknown): ReplyRefused | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { rule, conversation } = value as { rule?: unknown; conversation?: unknown };
  if (typeof rule !== "string" || !rule) return undefined;
  return conversation === true ? { rule, conversation } : { rule };
}
