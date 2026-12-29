import type { DrawnTurn } from "@shared/callShare";
import { type StripPage, type StripRound, stripRounds } from "@shared/conversation";
import type { LastRound, LastTurn } from "@shared/lastTurn";
import { isVoiceCardAct } from "@shared/voiceMoves";
import { placeTurns, turnKey } from "../call/callTurns";
import { LAST_TURN_CARD_ROW, LAST_TURN_ROUND, LAST_TURN_ROW_GAP } from "./promptGeometry";

/**
 * The strip above the message box (docs/composer.md "The last turn"), as
 * INF-6337's plan set it and the captain chose: the last two rounds at
 * rest, card rounds among them.
 */
export const STRIP_ROUNDS = 2;
/**
 * How many recorded rounds the strip reads: a call's turn may have sent
 * several messages and pressed several buttons and still be one round.
 */
export const STRIP_READ = 12;

type ActRound = Extract<StripRound, { kind: "choice" | "reply" }>;

/**
 * One turn of a call (docs/live-voice/the-words.md): its recorded
 * messages as one round, the live turn while the window keeps it, or both.
 * `press` is the card answer the voice gave in it, drawn under its bubble.
 */
export type TurnRound = {
  key: string;
  id?: string | undefined;
  kind: "turn";
  round: LastRound | null;
  live?: DrawnTurn | undefined;
  press?: ActRound;
};
export type ShownRound = StripRound | TurnRound;

/**
 * The messages one turn sent, oldest first, as the one round they are: every
 * request's words and the newest answer. One the captain took back says
 * nothing beside a request that stands.
 */
export function turnRound(parts: readonly LastRound[]): LastRound | null {
  const standing = parts.filter((part) => !part.takenBack);
  const drawn = standing.length > 0 ? standing : parts.slice(-1);
  const newest = drawn.at(-1);
  return newest
    ? {
        ...newest,
        you: drawn.map((part) => part.you).join(" "),
        reply: drawn.findLast((part) => part.reply)?.reply ?? null,
      }
    : null;
}

type StripState = { lastTurn: LastTurn | null; lastTurnSeq: number; stripPage: StripPage | null };

/** Every round the window holds, oldest first, each turn of a call as one. */
function everyRound(state: StripState, turns: readonly DrawnTurn[]): ShownRound[] {
  const recorded = stripRounds({
    turn: state.lastTurn,
    seq: state.lastTurnSeq,
    page: state.stripPage,
    limit: STRIP_READ,
  });
  const strip: ShownRound[] = [];
  const placed = placeTurns(recorded, turns, (round) =>
    round.kind === "message"
      ? {
          at: round.at,
          turn: round.round.callTurn,
          ask: round.round.askId,
          ...(round.round.takenBack
            ? { takenBack: { ask: round.round.askId, text: round.round.you } }
            : {}),
        }
      : { at: round.at },
  );
  for (const entry of placed) {
    if ("round" in entry) {
      const round = entry.round;
      const asked =
        round.kind !== "message" && round.spoken
          ? strip.findLast(
              (one): one is TurnRound =>
                one.kind === "turn" &&
                (one.live?.turn.presses.some((press) => isVoiceCardAct(press.move)) ?? false),
            )
          : undefined;
      if (asked) asked.press = round as ActRound;
      else strip.push(round);
      continue;
    }
    const parts = entry.parts.flatMap((part) => (part.kind === "message" ? [part] : []));
    strip.push({
      key: turnKey(entry.turn),
      id: parts.findLast((part) => part.id)?.id,
      kind: "turn",
      round: turnRound(parts.map((part) => part.round)),
      live: entry.live,
    });
  }
  return strip;
}

/** The call's newest turn while no message is newer: a card answered by hand since leaves it standing. */
export function newestTurn(state: StripState, turns: readonly DrawnTurn[]): TurnRound | undefined {
  const newest = everyRound(state, turns).findLast(
    (round) => round.kind === "message" || round.kind === "turn",
  );
  return newest?.kind === "turn" && newest.live ? newest : undefined;
}

/** The rounds to draw, oldest first; while a card is up only the newest. */
export function shownStrip(
  state: StripState,
  cardUp: boolean,
  turns: readonly DrawnTurn[] = [],
): ShownRound[] {
  const strip = everyRound(state, turns);
  const newest = strip.at(-1);
  // A turn with its card answer is the two rounds the strip has room for, and keeps both under a card.
  const pair = newest?.kind === "turn" && newest.press !== undefined;
  const shown = strip.slice(cardUp || pair ? -1 : -STRIP_ROUNDS);
  return shown.map((round) => {
    if (round === newest || round.kind !== "turn" || !round.press) return round;
    const { press: _, ...older } = round;
    return older;
  });
}

/** A press of a card's button, or a line under a crewmate's card, is one row; a message keeps its reply line. */
export function stripRoundHeight(round: ShownRound): number {
  if (round.kind === "choice" || round.kind === "reply") return LAST_TURN_CARD_ROW;
  return round.kind === "turn" && round.press
    ? LAST_TURN_ROUND + LAST_TURN_ROW_GAP + LAST_TURN_CARD_ROW
    : LAST_TURN_ROUND;
}
