import type { CustomReplyRule } from "@shared/customReplyRules";
import { replyRuleSaid } from "@shared/customReplyRules";
import { englishOf } from "@shared/i18n/said";
import { CustomApiError } from "./customApiPolicy";

/**
 * The app's own refusal of a finished reply, or of a conversation that holds
 * one, by a rule it names. Its words and its fact carry the rule alone,
 * nothing from the reply.
 */
export class CustomReplyRefusedError extends CustomApiError {
  constructor(
    readonly rule: CustomReplyRule,
    /** The conversation breaks the rule, so its request was never sent. */
    readonly conversation = false,
  ) {
    super("incompatible");
    const line = replyRuleSaid({ rule });
    const met = line ? englishOf(line) : "";
    this.message = `${met.charAt(0).toUpperCase()}${met.slice(1)}. ${
      conversation
        ? // i18n-exempt: a failed turn's raw words, as every other custom connection failure records them (customApiPolicy.ts)
          "Nothing more can be sent in this conversation on this connection."
        : // i18n-exempt: a failed turn's raw words, as every other custom connection failure records them (customApiPolicy.ts)
          "Review the connection or choose another model."
    }`;
  }
}
