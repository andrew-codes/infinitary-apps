import { CUSTOM_REPLY_RULES } from "@shared/customReplyRules";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import {
  crewProblem,
  isProviderRefusal,
  PLAIN_PROBLEM_FALLBACK,
  plainProblem,
} from "@shared/plainProblem";
import { describe, expect, it } from "vitest";
import { CUSTOM_CALL_ID_MAX, CUSTOM_TOOL_NAME_MAX } from "./customApiProtocol";
import { CustomReplyRefusedError } from "./customApiReplyRefused";

/** Outside issue #1350, "says which limit or rule was met": the words of the app's own refusal of a custom connection's reply. */
describe("the words of a refused reply", () => {
  it("say the limit the reader holds, in every language", () => {
    const digits = (words: string) => words.replace(/(\d)[.,\s\u00a0\u202f](?=\d{3})/g, "$1");
    for (const tag of m.CATALOG_LANGUAGES) {
      expect(digits(inLanguage(tag, m.feedReplyCallIdLong)), tag).toContain(
        String(CUSTOM_CALL_ID_MAX),
      );
      expect(inLanguage(tag, m.feedReplyToolNameLong), tag).toContain(String(CUSTOM_TOOL_NAME_MAX));
    }
  });

  it.each(CUSTOM_REPLY_RULES)("read as no other failure by their text alone, for %s", (rule) => {
    for (const conversation of [false, true]) {
      const { message } = new CustomReplyRefusedError(rule, conversation);
      // A computer on an older build reads only these words: never as an outage, a sign-in or a spent plan.
      expect(plainProblem(message)).toBe(PLAIN_PROBLEM_FALLBACK);
      expect(crewProblem(message)).toBe(PLAIN_PROBLEM_FALLBACK);
      expect(isProviderRefusal(message)).toBe(false);
    }
  });
});
