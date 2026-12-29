import { WRITE_ANSWERED_LEAD } from "../../../src/core/orchestrator/deliveryWakes";
import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { providerMessages, sinceLastUser } from "../providerRequest";
import type { StandInCall } from "./mcpNotes";

/**
 * Calls of every shape on one stand-in server, a club's front desk
 * (`integration-joined-asks.spec.ts`): letters with a long body, a booking,
 * and a made-up tool whose fields nest, none of which the app has code for.
 */
export const CLUB_DESK_NAME = "Club desk";
/** The desk's tools; a panel keeps one waiting call per action, so nine of them give it nine. */
export const CLUB_DESK_TOOLS = [
  "send_letter",
  "book_table",
  "press_olives",
  "order_flowers",
  "rent_hall",
  "print_menu",
  "post_notice",
  "invite_guest",
  "hire_band",
] as const;

const letter = (name: string, line: string): StandInCall => ({
  action: "send_letter",
  input: {
    to: [`${name.toLowerCase()}@example.com`],
    subject: "The summer party moved to Saturday",
    body: [
      `Hello ${name},`,
      "",
      "The summer party moved from Friday to Saturday, 14 June, because the hall is being painted.",
      "It starts at six in the evening in the garden behind the club, and the kitchen serves until nine.",
      line,
      "",
      "Please write back by Monday if you can no longer come, so we can offer your seat to someone else.",
      "The club office",
    ].join("\n"),
  },
  reason: `You asked me to tell ${name} about the new date.`,
});

/** The booking the desk refuses. */
export const CLUB_DESK_REFUSES = "Casa Verde";
export const CLUB_DESK_NESTED: StandInCall = {
  action: "press_olives",
  input: {
    grove: { name: "North slope", rows: [{ trees: 12, picked_by: "Ines" }, { trees: 9 }] },
    ready: false,
  },
  reason: "You asked for oil from the north slope for the party.",
};
export const CLUB_DESK_CALLS: readonly StandInCall[] = [
  letter("Ana", "Your table is number four, beside the lemon trees."),
  letter("Bram", "Your table is number six, close to the band."),
  letter("Chloe", "We kept the vegetarian menu you asked for."),
  {
    action: "book_table",
    input: { place: CLUB_DESK_REFUSES, seats: 8, at: "14 June, 21:30" },
    reason: "You asked for a table after the party.",
  },
  CLUB_DESK_NESTED,
  letter("Dario", "Bring your guitar if you like, there is a small stage."),
  letter("Elif", "Your two guests are on the list as well."),
  letter("Farah", "Parking is free on the street behind the club."),
];
/** The ninth call, which arrives while the captain reads the card of the first eight. */
export const CLUB_DESK_JOINS = letter("Goran", "Your table is number two, under the awning.");
export const CLUB_DESK_NINE = [...CLUB_DESK_CALLS, CLUB_DESK_JOINS];
export const CLUB_DESK_CHANGED_LINE = "Your table is number nine, by the fountain.";
export const CLUB_DESK_CHANGED = letter("Ana", CLUB_DESK_CHANGED_LINE);

// e2e-typed-words: the captain's own words that start each part, matched by the script alone
export const CLUB_DESK_MARKERS = {
  eight: "write to the members, book the table and press the olives at the club desk",
  ninth: "write to Goran at the club desk as well",
  two: "write to Ana and Bram at the club desk",
  change: "put Ana at table nine in the letter that waits at the club desk",
} as const;
export const CLUB_DESK_CREW_MARKER = "make all nine calls at the club desk";
const WAITS = "The app is asking you on its card.";

/** What the first mate heard of its calls, one entry per wake. */
export type ClubDeskSeen = { wakes: string[] };

/**
 * The first mate makes the calls each marker names, one after another; with
 * `change`, it asks again for Ana's letter with `replaces` naming the ask
 * the app answered it with before.
 */
export function clubDeskFirstmate(seen: ClubDeskSeen): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (!isFirstmate || !wantsStream) return undefined;
      const current = sinceLastUser(body);
      if (current.user.includes(WRITE_ANSWERED_LEAD)) {
        if (current.results.length === 0) seen.wakes.push(current.user);
        return { text: "The desk has your answers." };
      }
      const call = ({ action, input, reason }: StandInCall, replaces?: string): ScenarioAnswer => ({
        calls: [
          {
            name: "use_integration",
            args: {
              name: CLUB_DESK_NAME,
              action,
              input,
              reason,
              ...(replaces === undefined ? {} : { replaces }),
            },
          },
        ],
      });
      if (current.user.includes(CLUB_DESK_MARKERS.change)) {
        if (current.results.length > 0) return { text: WAITS };
        const first = providerMessages(body)
          .filter((message) => message.role === "tool")
          .map((message) => /\bask (ia[a-f0-9]+)/.exec(message.text)?.[1])
          .find((ask) => ask !== undefined);
        return call(CLUB_DESK_CHANGED, first);
      }
      const calls = current.user.includes(CLUB_DESK_MARKERS.eight)
        ? CLUB_DESK_CALLS
        : current.user.includes(CLUB_DESK_MARKERS.ninth)
          ? [CLUB_DESK_JOINS]
          : current.user.includes(CLUB_DESK_MARKERS.two)
            ? CLUB_DESK_CALLS.slice(0, 2)
            : undefined;
      if (!calls) return undefined;
      const next = calls[current.results.length];
      return next ? call(next) : { text: WAITS };
    };
}
