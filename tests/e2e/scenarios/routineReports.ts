import type { Scenario } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

/**
 * Crewmates that report when the journey says, so it places each report
 * against the first mate's turns (outside request #1748). The captain's words
 * carry the steers of one first mate turn as JSON, and each steer says how
 * long its crewmate takes, what kind of report it makes, and the report. A
 * report may hold such words too, so the first mate steers in that turn.
 */
export const CREW_TITLES = [
  "Sort the north charts",
  "Sort the south charts",
  "Sort the east charts",
];
export const SETUP_REPORT = "The charts are open and nothing is sorted yet.";

const PASS_ON = "Pass these on, one steer each: ";

/** What a report is: plain, one that asks for the first mate, or the answer to its steer. */
const KINDS = {
  plain: "Report plainly",
  asks: "Ask the first mate",
  answers: "Answer the first mate",
} as const;
const ORDER = new RegExp(`(${Object.values(KINDS).join("|")}) after (\\d+) ms: ([^\\n]+)`);

/**
 * An answer's crewmate works on this long. Its turn's end sends an ordinary
 * report too, and as the third one waiting that would hide an answer made to wait.
 */
export const WORKS_ON_AFTER_ANSWER = 25_000;

export type Order = { task: string; afterMs: number; kind: keyof typeof KINDS; says: string };

/** Words that have the first mate steer each crewmate in the turn that reads them. */
export const passOn = (orders: readonly Order[]): string =>
  PASS_ON +
  JSON.stringify(
    orders.map(({ task, afterMs, kind, says }) => ({
      task_id: task,
      message: `${KINDS[kind]} after ${afterMs} ms: ${says}`,
      // A steer that expects an answer sends a wake of its own, at once, when none comes.
      ...(kind === "answers" ? {} : { response_mode: "guidance-only" }),
    })),
  );

export const routineReportsScenario: Scenario = () => (request) => {
  const { body, isFirstmate, wantsStream } = request;
  if (!wantsStream) return undefined;
  const turn = sinceLastUser(body);
  if (isFirstmate) {
    const at = turn.user.indexOf(PASS_ON);
    if (at < 0) return undefined;
    const orders = turn.user.slice(at + PASS_ON.length);
    if (turn.results.length > 0) return { text: "Passed on." };
    const steers = JSON.parse(orders.slice(0, orders.lastIndexOf("}]") + 2)) as {
      task_id: string;
      message: string;
      response_mode?: "guidance-only";
    }[];
    return { calls: steers.map((args) => ({ name: "steer_crewmate", args })) };
  }
  if (!CREW_TITLES.some((title) => body.includes(title))) return undefined;
  const order = ORDER.exec(turn.user);
  if (turn.results.length > 0)
    return order?.[1] === KINDS.answers
      ? { text: "Reported.", afterMs: WORKS_ON_AFTER_ANSWER }
      : { text: "Reported." };
  if (order) {
    const text = order[3] ?? "";
    const request = /Response requested: ([\w-]+)\./.exec(turn.user)?.[1] ?? "";
    return {
      calls: [
        {
          name: "report",
          args: {
            text,
            ...(order[1] === KINDS.asks ? { needs_firstmate: "Choose the next chart." } : {}),
            ...(order[1] === KINDS.answers
              ? {
                  responses: [
                    { request_id: request, response_id: `answer-${request}`, status: "answered" },
                  ],
                }
              : {}),
          },
        },
      ],
      afterMs: Number(order[2]),
    };
  }
  if (calledTool(body, "report")) return undefined;
  // An ask goes at once, so no setup report still waits when the journey starts.
  return {
    calls: [
      {
        name: "report",
        args: { text: SETUP_REPORT, needs_firstmate: "Say which chart is first." },
      },
    ],
  };
};
