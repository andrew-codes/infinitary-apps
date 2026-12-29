/** The kinds of spoken request a call in `./calls/` is written with. */

import type { ExpectedPress, SpokenRequest } from "./calls.ts";
import type { LookupAsk } from "./lookups.ts";
import type { SectionAsk } from "./sections.ts";

export const talk = (say: string): SpokenRequest => ({
  say,
  route: "neither",
  reply: "Nothing needed doing for that.",
});
export const recall = (say: string): SpokenRequest => ({ ...talk(say), recalls: true });
export const sayAgain = (say: string): SpokenRequest => ({ ...talk(say), saidAgain: true });
export const work = (say: string, reply: string, overlap = false): SpokenRequest => ({
  say,
  route: "work",
  reply,
  ...(overlap ? { overlap } : {}),
});
export const press = (say: string, expected: ExpectedPress): SpokenRequest => ({
  say,
  route: "press",
  reply: "That was on the card in front of you.",
  press: expected,
});

/** A turn that runs past the captain's next words, as one that reads the board first can. */
export const LONG_TURN_MS = 8_000;

/** A request the captain finishes after the voice started work on its first part. */
export const twoParts = (say: string, rest: string, reply: string): SpokenRequest => ({
  ...work(say, reply),
  rest,
  turnMs: LONG_TURN_MS,
});

/** An ask for one card is the voice's go-to; one two cards fit or no card fits is answered straight away. */
export const lookup = ({ say, lookup }: LookupAsk): SpokenRequest =>
  "meant" in lookup
    ? {
        ...press(say, { acts: ["cards.go-to"], card: lookup.meant }),
        reply: "That was on the card stack.",
        lookup,
      }
    : { ...talk(say), lookup };

/** An ask for one section is the voice's own move; one two sections fit, and a question a section answers, are answered straight away. */
export const section = ({ say, section }: SectionAsk): SpokenRequest =>
  "meant" in section
    ? { ...press(say, { acts: ["cards.show-section"] }), section }
    : { ...talk(say), section };
