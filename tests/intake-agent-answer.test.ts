/**
 * How GitHub's intake agents read an answer whose JSON has a slip (docs/outside-intake.md, "On
 * GitHub"). The intent is INF-19152: such a slip cost its batch every draft.
 */

import { describe, expect, it } from "vitest";
import { readMethodTemplates } from "../scripts/intake/draft-check.mjs";
import { ROLES, readResult } from "../scripts/intake/shadow/agent.mjs";

const CREWMATE = readMethodTemplates().crewmateLine;
const claudeResult = (result: string) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result,
    num_turns: 1,
    usage: {},
  });

// Intent: the recorded slips are read as the answer the drafter meant, and a slip with two readings is not.
describe("a drafter's answer with a slip in its JSON", () => {
  const welcome = {
    number: 633,
    kind: "issue",
    author: "octo-reporter",
    body: `${CREWMATE}\n\nThank you, @octo-reporter. A pull request for this is welcome.\n\n<!-- infinitary-triage v1 disposition=pr-welcome -->`,
    noMark: false,
    disposition: "pr-welcome",
    fits: [
      { answer: "pr-welcome", why: "it does not stop anyone", where: "docs/outside-intake.md" },
      { answer: "duplicate", why: "#601 asks the same", where: "#601" },
    ],
    claims: [{ text: "the menu has no filter", restsOn: "file", ref: "docs/tasks.md" }],
    release: null,
    idea: null,
    odd: [],
  };
  const idea = {
    ...welcome,
    number: 640,
    fits: [{ answer: "accepted", why: "it fits the vision", where: "STRATEGY.md" }],
    idea: {
      misaligned: 20,
      core: 2,
      happened: 1,
      recommendation: "welcome",
      reason: "it fits the vision",
      replies: {
        declined: "Thank you; it does not fit.",
        "pr-welcome": "A pull request is welcome.",
      },
    },
  };
  const answer = { drafts: [idea, welcome], skipped: [] };
  const written = JSON.stringify(answer);
  const read = (text: string) => readResult(claudeResult(text), "", ROLES.drafter.answer);

  it("reads a fits list written in escaped quotation marks as the same answer", () => {
    const fits = JSON.stringify(welcome.fits);
    const slipped = written.replace(fits, fits.replaceAll('"', '\\"'));
    expect(slipped).toContain('"fits":[{\\"answer\\":\\"pr-welcome\\"');
    expect(() => JSON.parse(slipped)).toThrow();
    expect(read(slipped).answer).toEqual(answer);
    expect(read(`Here are the drafts.\n\n\`\`\`json\n${slipped}\n\`\`\``).answer).toEqual(answer);
  });

  it("reads an answer with one brace too many after an idea's replies as the same answer", () => {
    const replies = JSON.stringify(idea.idea.replies);
    const slipped = written.replace(`"replies":${replies}}`, `"replies":${replies}}}`);
    expect(slipped).not.toBe(written);
    expect(() => JSON.parse(slipped)).toThrow();
    expect(read(slipped).answer).toEqual(answer);
  });

  it("reads the second of two whole answers, the one given after a missed item", () => {
    const first = JSON.stringify({ drafts: [idea], skipped: [] });
    expect(read(`${first}\n\nI missed #633. The whole answer again:\n\n${written}`).answer).toEqual(
      answer,
    );
    expect(
      read(`\`\`\`json\n${first}\n\`\`\`\nI missed #633.\n\`\`\`json\n${written}\n\`\`\``).answer,
    ).toEqual(answer);
  });

  it("reads nothing when a mend would have to guess", () => {
    const fits = JSON.stringify([{ answer: "duplicate", why: 'it says "same"', where: "#601" }]);
    const quoted = JSON.stringify({
      ...answer,
      drafts: [{ ...welcome, fits: JSON.parse(fits) }],
    });
    const slipped = quoted.replace(fits, fits.replaceAll('"', '\\"'));
    expect(read(slipped)).toMatchObject({ error: "the answer is not one JSON object" });
    expect(read(slipped).answer).toBeUndefined();
    // Taking out the bracket after 1, or one of the last two, reads two different answers.
    expect(read('{"drafts":[[1],[2]]]}')).toMatchObject({
      error: "the answer is not one JSON object",
    });
    expect(read(written.slice(0, -40))).toMatchObject({
      error: "the answer is not one JSON object",
    });
  });
});
