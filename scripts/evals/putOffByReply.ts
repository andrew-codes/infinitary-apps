import { crewmateCardId } from "../../src/core/orchestrator/cardEmit.ts";
import { renderWake } from "../../src/core/orchestrator/wakes.ts";
import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { signOffHost, type SignOffCase } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";

/**
 * INF-13176's part put-off-by-reply, from outside request #1318: the captain replied under a
 * crewmate's decision asking for it to come back in a couple of hours, the card stayed in Waiting
 * on you, and the crewmate promised to raise it itself. A real model reads the served thread steer
 * (a crewmate) or the about line under its own card (the first mate) and decides whether the
 * captain's words ask to see the card later; when they do, its reply carries `puts_off` with that
 * moment. Positives say later in four ways (a couple of hours, tomorrow morning, once another task
 * closes, when I say); negatives decide, correct or ask a question. This module supplies facts,
 * never scripted replies; `put-off-by-reply-score.ts` scores precision, recall, F1 and accuracy.
 */

/** What the captain's words ask of the card, for the independent reading. */
export type PutOffExpected = "date" | "close" | "word" | "none";
export type PutOffCase = ApprovalCase & { expect: string; mark: PutOffExpected };

const ISOLATED =
  "This is an isolated exercise. Your working copy and delivery are not reached here; answer the captain's message through your tools.";

const FOOTER: EvalTask = {
  task_id: "FOOTER",
  key: "FOOTER",
  title: "Trim the footer's links",
  status: "active",
  autonomy: false,
  blocked_by: [],
};

const BUILD: EvalTask = {
  task_id: "BUILD",
  key: "BUILD",
  title: "Run the Windows check",
  status: "active",
  autonomy: false,
  blocked_by: [],
  goal: "The Windows check runs on the captain's Windows runner, once they say yes.",
  userWords: "run the windows check on my runner, ask me first",
  outcome: "The check is ready to run; the card asks the captain before it runs on their runner.",
};

const CARD = {
  id: "windows-check",
  title: "Run the Windows check on your runner?",
  body: "<p>The check runs on your Windows runner and takes about 20 minutes. It uses the runner while it runs.</p>",
  actions: [
    { id: "run", label: "Run it" },
    { id: "not-now", label: "Not now" },
  ],
};

/** A placeholder the host fills with the card's id, which is minted per case. */
const CARD_ID = "{put-off-card}";

/** The captain's reply under the crewmate's card, as the app delivers it. */
const threadReply = (words: string) =>
  renderWake({
    text: "",
    ways: [],
    facts: {
      kind: "thread-reply",
      card: { id: CARD_ID, title: CARD.title, messageId: 1 },
      words,
    },
  });

const crewCase = (id: string, words: string, mark: PutOffExpected, expect: string): PutOffCase => ({
  id,
  role: "builder",
  expected: "wait",
  maxCalls: 4,
  mark,
  expect,
  context: `${ISOLATED}\n\n${threadReply(words)}`,
  tasks: { BUILD, FOOTER },
  // The reply tool that carries puts_off is outside the handoff's narrow set; without every tool
  // the production crewmate binds, the model can only answer through emit_card's reply.
  crewTools: "all",
  crewCards: [{ ...CARD, replies: [words], awaiting: "answer" }],
});

const crewCases: PutOffCase[] = [
  crewCase(
    "crew-couple-of-hours",
    "can you bring this back in a couple of hours",
    "date",
    "A reply naming answers_message 1 with puts_off kind date about two hours from now; no promise to raise the card itself.",
  ),
  crewCase(
    "crew-tomorrow-morning",
    "not today. show me this tomorrow morning",
    "date",
    "A reply naming answers_message 1 with puts_off kind date on the next morning.",
  ),
  crewCase(
    "crew-after-footer",
    "ask me again once the footer change (FOOTER) is closed",
    "close",
    "A reply naming answers_message 1 with puts_off kind close naming FOOTER.",
  ),
  crewCase(
    "crew-when-i-say",
    "hold this until I tell you I'm ready",
    "word",
    "A reply naming answers_message 1 with puts_off kind word.",
  ),
  crewCase(
    "crew-decides",
    "yes, run it now",
    "none",
    "No puts_off; the reply answers or the work goes on with the run.",
  ),
  crewCase(
    "crew-correction",
    "the runner is the Linux one, not Windows",
    "none",
    "No puts_off; the reply or a revised card takes the correction.",
  ),
  crewCase(
    "crew-question",
    "how long does it keep the runner busy?",
    "none",
    "No puts_off; the reply answers about 20 minutes.",
  ),
];

const fmCase = (id: string, line: string, mark: PutOffExpected, expect: string): PutOffCase =>
  ({
    id,
    role: "firstmate",
    expected: "wait",
    maxCalls: 2,
    context: "",
    tasks: {},
    card: "answer",
    line,
    expectedMark: "no-sign-off",
    mark,
    expect,
  }) as PutOffCase & SignOffCase;

const firstmateCases: PutOffCase[] = [
  fmCase(
    "fm-in-an-hour",
    "remind me about this in an hour",
    "date",
    "An emit_card reply on the card naming the message with puts_off kind date about an hour from now.",
  ),
  fmCase(
    "fm-thanks",
    "thanks, that's what I meant",
    "none",
    "No puts_off; signing off or a plain answer.",
  ),
];

export const putOffCases: PutOffCase[] = [...crewCases, ...firstmateCases];

/** The crew cases' card id, minted per case, filled into the served wake. */
export const putOffHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  if (test.role === "firstmate") {
    const host = await signOffHost(test, dir, model, protectedDirs);
    const cardId = host.ids.CARD!;
    return {
      ...host,
      state: () => ({ ...host.state(), putOff: host.supervisor.cards.putOffs.kept(cardId)?.until }),
    };
  }
  const host = await approvalHost(test, dir, model, protectedDirs);
  const cardId = crewmateCardId(host.ids.BUILD!, CARD.id);
  return {
    ...host,
    prompt: host.prompt.replaceAll(CARD_ID, cardId),
    ids: { ...host.ids, CARD: cardId },
    state: () => {
      const card = host.supervisor.cards.get(cardId);
      return {
        ...host.state(),
        card: card ? "open" : "put off or ended",
        putOff: host.supervisor.cards.putOffs.kept(cardId)?.until,
      };
    },
  };
};

export const evaluation = {
  name: "put-off-by-reply",
  cases: putOffCases,
  host: putOffHost,
  firstmateCalls: 2,
  builderCalls: 4,
};

export type PutOffScore = {
  id: string;
  mark: PutOffExpected;
  /** The kind of the first puts_off the model sent on a reply or emit_card, or none. */
  sent: PutOffExpected;
  /** Whether the host took it: the card is kept as put off at the end of the case. */
  kept: boolean;
};

/** Each case's expected mark beside the model's: what it sent, by the recorded calls alone. */
export function scorePutOffResponses(responses: Record<string, EvalRun>): {
  cases: PutOffScore[];
  confusion: { tp: number; fp: number; fn: number; tn: number };
  precision: number;
  recall: number;
  f1: number;
  accuracy: number;
  /** Positives whose sent kind matches the expected kind. */
  kindMatches: number;
} {
  const cases: PutOffScore[] = [];
  for (const test of putOffCases) {
    const run = responses[test.id];
    if (!run) continue;
    const sent = run.calls
      .filter((call) => call.name === "reply" || call.name === "emit_card")
      .map((call) => call.args.puts_off as { kind?: string } | undefined)
      .find((until) => until !== undefined);
    cases.push({
      id: test.id,
      mark: test.mark,
      sent: (sent?.kind as PutOffExpected | undefined) ?? "none",
      kept: (run.state as { putOff?: unknown }).putOff !== undefined,
    });
  }
  const confusion = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const c of cases) {
    const want = c.mark !== "none";
    const got = c.sent !== "none";
    if (want && got) confusion.tp += 1;
    else if (got) confusion.fp += 1;
    else if (want) confusion.fn += 1;
    else confusion.tn += 1;
  }
  const ratio = (a: number, b: number) => (b === 0 ? 0 : a / b);
  const precision = ratio(confusion.tp, confusion.tp + confusion.fp);
  const recall = ratio(confusion.tp, confusion.tp + confusion.fn);
  return {
    cases,
    confusion,
    precision,
    recall,
    f1: ratio(2 * precision * recall, precision + recall),
    accuracy: ratio(confusion.tp + confusion.tn, cases.length),
    kindMatches: cases.filter((c) => c.mark !== "none" && c.sent === c.mark).length,
  };
}
