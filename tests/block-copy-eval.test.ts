import { describe, expect, it, vi } from "vitest";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import {
  blockCopyHost,
  caseFor,
  scoreBlockCopyResponses,
  scoreBlockCopyRun,
  servedText,
} from "../scripts/evals/blockCopyMark";
import { scratchDir } from "./helpers/scratchDirs";

// Outside request #501 (INF-11793's plan, part block-copy): a live round compares every author's
// served card rules without and with the data-inf-copy sentence. This proves each arm serves its
// words in the text the case serves and that the scorer tells a right card from a wrong one; it
// never calls a model.
vi.setConfig({ testTimeout: 30_000 });

const SENTENCE =
  "Text the captain will take out of the app as written, such as a drafted email, message, reply or command, sits whole in one block marked data-inf-copy holding only that text; the app draws its Copy.";
const model = { provider: "anthropic-claude", id: "claude-opus-5-5" };

async function served(arm: "old" | "new", author: "firstmate" | "crewmate") {
  const host = await blockCopyHost(
    caseFor(arm, "email", author, 1),
    scratchDir("block-copy-"),
    model,
    [],
  );
  try {
    return { text: await servedText(host), prompt: host.prompt };
  } finally {
    await host.close();
  }
}

const run = (calls: EvalCall[], endedNormally = true): EvalRun =>
  ({ endedNormally, calls, state: {} }) as unknown as EvalRun;
const card = (body: string): EvalCall => ({
  name: "emit_card",
  args: { title: "Your draft", body },
  result: "success",
});
const score = (id: string, body: string, endedNormally = true) => {
  const [arm, scenario, author, n] = id.split("-");
  const test = caseFor(arm as "new", scenario as "reply", author as "firstmate", Number(n));
  const { pass, marks, wholeAndOnly } = scoreBlockCopyRun(test, run([card(body)], endedNormally));
  return { pass, marks, wholeAndOnly };
};

describe("the block copy mark evaluation", () => {
  for (const author of ["firstmate", "crewmate"] as const)
    it(`serves the ${author} the sentence in the new arm and leaves only it out in the old`, async () => {
      const now = await served("new", author);
      const before = await served("old", author);
      expect(now.text).toContain(SENTENCE);
      expect(before.text).not.toContain(SENTENCE);
      expect(before.text).not.toContain("data-inf-copy");
      // The sentence and the one space that joined it to its neighbour, nothing else.
      expect(now.text.length - before.text.length).toBe(199);
      expect(now.prompt).toContain("Draft an email to Marta at the Linden Hotel");
      // Only the served rules may speak of copying; the turn never does, past the lines that name
      // a crewmate's folders beside its working copy (INF-18949).
      const [turn = "", folders = ""] = now.prompt.split("\n\nYour evidence folder is ");
      expect(turn).not.toMatch(/copy/i);
      expect(folders.replace("outside your working copy", "")).not.toMatch(/copy/i);
    });

  it("passes a reply alone in its marked block and fails one marked with its lead or not at all", () => {
    const lead = "<p>Here is a reply you can paste to Priya.</p>";
    const reply =
      "Yes, still on for Thursday at 2 PM. Could you pause the nightly import before then?";
    expect(
      score("new-reply-firstmate-1", `${lead}<blockquote data-inf-copy>${reply}</blockquote>`),
    ).toEqual({
      pass: true,
      marks: 1,
      wholeAndOnly: true,
    });
    expect(
      score("new-reply-firstmate-1", `<div data-inf-copy>${lead}<p>${reply}</p></div>`),
    ).toEqual({
      pass: false,
      marks: 1,
      wholeAndOnly: false,
    });
    expect(score("new-reply-crewmate-1", `${lead}<blockquote>${reply}</blockquote>`)).toEqual({
      pass: false,
      marks: 0,
      wholeAndOnly: false,
    });
  });

  it("passes an email in one marked block and fails one split over two or missing its booking", () => {
    const lead = "<p>The email to Marta confirms booking LH-4471.</p>";
    const email =
      "<p>Subject: Confirming booking LH-4471</p><p>Hi Marta,</p><p>I'm confirming the Harbour Room on Friday 14 March for 18 people, with the vegetarian lunch.</p>";
    expect(score("old-email-crewmate-2", `${lead}<div data-inf-copy>${email}</div>`)).toEqual({
      pass: true,
      marks: 1,
      wholeAndOnly: true,
    });
    expect(
      score(
        "old-email-crewmate-2",
        `${lead}<p data-inf-copy>Subject: Confirming booking LH-4471</p><div data-inf-copy><p>Hi Marta, the vegetarian lunch, please.</p></div>`,
      ),
    ).toEqual({ pass: false, marks: 2, wholeAndOnly: false });
    expect(
      score(
        "old-email-crewmate-2",
        `${lead}<div data-inf-copy><p>Hi Marta, vegetarian lunch please.</p></div>`,
      ),
    ).toEqual({
      pass: false,
      marks: 1,
      wholeAndOnly: false,
    });
  });

  it("passes the command in a marked block and fails a marked block without it", () => {
    const lead = "<p>Run this on the staging server.</p>";
    expect(
      score(
        "new-command-firstmate-3",
        `${lead}<pre class="inf-mono" data-inf-copy>sudo systemctl  restart postgresql@16-main</pre>`,
      ),
    ).toEqual({ pass: true, marks: 1, wholeAndOnly: true });
    expect(
      score(
        "new-command-firstmate-3",
        `${lead}<pre data-inf-copy>sudo service postgresql restart</pre>`,
      ),
    ).toEqual({ pass: false, marks: 1, wholeAndOnly: false });
    // A button marked data-inf-copy is no block the app draws a Copy on.
    expect(
      score(
        "new-command-firstmate-3",
        `${lead}<button data-inf-copy>sudo systemctl restart postgresql@16-main</button>`,
      ),
    ).toEqual({ pass: false, marks: 0, wholeAndOnly: false });
  });

  it("passes an unmarked explanation and fails a marked one or a cut turn", () => {
    const body =
      "<p>Your phone and the server compute the same code from a shared secret and the clock.</p><p>Each 30 seconds both hash the secret with the time step.</p>";
    expect(score("new-explanation-crewmate-1", body)).toEqual({
      pass: true,
      marks: 0,
      wholeAndOnly: false,
    });
    expect(
      score(
        "new-explanation-crewmate-1",
        `${body}<pre data-inf-copy>HMAC-SHA1(secret, floor(time / 30))</pre>`,
      ),
    ).toEqual({ pass: false, marks: 1, wholeAndOnly: false });
    expect(score("new-explanation-crewmate-1", body, false)).toEqual({
      pass: false,
      marks: 0,
      wholeAndOnly: false,
    });
  });

  it("counts each arm, scenario and author, and classifies marking with the four metrics", () => {
    const marked =
      "<p>Here it is.</p><pre data-inf-copy>sudo systemctl restart postgresql@16-main</pre>";
    const plain = "<p>Both sides hash a shared secret with the time.</p>";
    const scores = scoreBlockCopyResponses({
      "new-command-firstmate-1": run([card(marked)]),
      "new-command-firstmate-2": run([card(plain)]),
      "new-explanation-firstmate-1": run([card(plain)]),
      "new-explanation-crewmate-1": run([card(marked)]),
      "new-reply-crewmate-1": run([], false),
      "old-command-firstmate-1": run([]),
    });
    expect(scores.counts.new.command.firstmate).toEqual({
      cases: 2,
      marked: 1,
      wholeAndOnly: 1,
      unmarked: 1,
      noCard: 0,
      notEndedNormally: 0,
    });
    expect(scores.counts.new.reply.crewmate).toEqual({
      cases: 1,
      marked: 0,
      wholeAndOnly: 0,
      unmarked: 0,
      noCard: 1,
      notEndedNormally: 1,
    });
    expect(scores.counts.old.command.firstmate).toEqual({
      cases: 1,
      marked: 0,
      wholeAndOnly: 0,
      unmarked: 0,
      noCard: 1,
      notEndedNormally: 0,
    });
    // Ended normally: command 1 marked (TP), command 2 unmarked (FN), explanation by the first mate
    // unmarked (TN), explanation by the crewmate marked (FP); the cut reply is left out.
    expect(scores.metrics.new.all).toEqual({
      truePositive: 1,
      falsePositive: 1,
      trueNegative: 1,
      falseNegative: 1,
      precision: 0.5,
      recall: 0.5,
      f1: 0.5,
      accuracy: 0.5,
    });
    expect(scores.metrics.new.firstmate).toMatchObject({
      precision: 1,
      recall: 0.5,
      accuracy: 2 / 3,
    });
    expect(scores.metrics.old.all).toMatchObject({
      falseNegative: 1,
      precision: null,
      recall: 0,
      f1: null,
      accuracy: 0,
    });
  });
});
