import {
  LISTED_ROWS,
  LISTED_WORDS_MAX,
  type ListedAsk,
  type ListedFound,
  type ListedRow,
} from "@shared/listings";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";

/** What Find is asked: the words typed, and one kind when the person chose it. */
export type Question = { words: string; kind?: ListedRow["kind"] };
export type Answered = { question: Question; found: ListedFound };

const OPENING: Question = { words: "" };
const isOpening = ({ words, kind }: Question) => words.trim() === "" && kind === undefined;

/** Find's opening answer as last read, drawn at once when Find opens or a landing lands on a list. */
let lastOpening: Answered | null = null;

const asks = ({ words, kind }: Question): ListedAsk => ({
  words: words.slice(0, LISTED_WORDS_MAX),
  ...(kind ? { kind } : { each: true }),
});

/**
 * Find's rows (docs/personal-panels.md, "In Community"): the first mate's
 * computer searches the list it keeps and answers a page, so this window
 * never holds the whole list. `answered` names the question its rows answer,
 * which while a key's answer is on its way is not yet the one asked.
 */
export function useFound(older: boolean) {
  const [question, setQuestion] = useState(OPENING);
  const [answered, setAnswered] = useState(lastOpening);
  const [asking, setAsking] = useState(!older);
  const [failed, setFailed] = useState(false);
  const asked = useRef(question);
  /** How many rows the person asked to see, which a later reading brings back. */
  const depth = useRef(LISTED_ROWS);
  const turn = useRef(0);
  const drawn = useRef(0);
  const refreshing = useRef(0);
  const growing = useRef(false);

  const draw = useCallback((next: Answered) => {
    if (isOpening(next.question)) lastOpening = next;
    setAnswered(next);
    setFailed(false);
  }, []);

  /** Asks the question again of the list as last read. */
  const look = useCallback(async () => {
    if (older) return;
    const now = asked.current;
    const ask = asks(now);
    const mine = ++turn.current;
    try {
      let found = await window.infinitary.listings.find(ask);
      while (found.next !== undefined && found.rows.length < depth.current) {
        const more = await window.infinitary.listings.find({ ...ask, after: found.next });
        found = joined(found, more);
      }
      if (mine < drawn.current) return;
      drawn.current = mine;
      draw({ question: now, found });
    } catch {
      if (mine < drawn.current) return;
      drawn.current = mine;
      setFailed(true);
    }
  }, [older, draw]);

  /** Reads the public list again, then asks the question of it. */
  const refresh = useCallback(async () => {
    if (older) return;
    const mine = ++refreshing.current;
    setAsking(true);
    // One that never answers is `look`'s to say, which asks the same computer next.
    await window.infinitary.listings.find({ ...asks(OPENING), read: "newest" }).catch(() => {});
    await look();
    if (mine === refreshing.current) setAsking(false);
  }, [older, look]);

  const ask = useCallback(
    (next: Question) => {
      asked.current = next;
      depth.current = LISTED_ROWS;
      setQuestion(next);
      void look();
    },
    [look],
  );

  /** The next page of one kind, under the rows already drawn. */
  const more = async () => {
    const after = answered?.found.next;
    if (!answered || after === undefined || growing.current) return;
    growing.current = true;
    const was = drawn.current;
    depth.current = answered.found.rows.length + LISTED_ROWS;
    try {
      const page = await window.infinitary.listings.find({ ...asks(answered.question), after });
      // Another answer was drawn meanwhile, or its question changed, so these rows may not follow its last.
      if (was !== drawn.current || asked.current !== answered.question) void look();
      else draw({ ...answered, found: joined(answered.found, page) });
    } catch {
      setFailed(true);
    } finally {
      growing.current = false;
    }
  };

  // A landing on a list shows it as Find opens, whatever was asked before: in the render that first
  // reads the landing, since the screen focuses the landed list's first row right after.
  const landing = useShellStore((s) => s.settingsLanding);
  const landed =
    landing?.section === "community" &&
    (landing.item === "community-runbooks" || landing.item === "community-panels");
  useEffect(() => {
    if (!landed || isOpening(asked.current)) return;
    if (lastOpening) setAnswered(lastOpening);
    // An answer still on its way is of what was asked before the landing.
    drawn.current = turn.current + 1;
    ask(OPENING);
  }, [landed, ask]);

  return {
    question: landed ? OPENING : question,
    answered: landed ? lastOpening : answered,
    asking,
    failed,
    ask,
    more,
    look,
    refresh,
  };
}

/** The rows of both, in order; an item whose own place moved between the two is drawn once. */
function joined(before: ListedFound, { rows, ...rest }: ListedFound): ListedFound {
  const held = new Set(before.rows.map((one) => one.id));
  const { next: _next, ...said } = before;
  return { ...said, ...rest, rows: [...before.rows, ...rows.filter((one) => !held.has(one.id))] };
}
