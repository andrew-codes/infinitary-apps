import type { Card } from "@shared/cards";
import type { CallLive, CallSection } from "@shared/liveVoice";
import { describe, expect, it } from "vitest";
import { moveRefusedResult, SECTION_REFUSALS } from "../prompts/liveVoiceCall";
import { Calls } from "./calls";
import type { VoiceCardHost } from "./voiceCardActs";
import type { VoiceEvents, VoiceSession } from "./voiceSession";

/**
 * Formal verification, bounded check (part section-moves-desktop of
 * INF-16689's approved plan). The rule, from the plan: a show-section move
 * brings into view only the section the voice named, on the version of the
 * card it was told, or moves nothing and tells the voice why. This checks the
 * call's half on the real `Calls`: what it pushes to the window for each
 * handle. `tests/browser/card-sections.test.ts` checks the window's half, that
 * the pushed section and no other comes into view on a real card page.
 *
 * Every pair of card bodies of up to two sections, each a heading, a fold of
 * the same name or a heading of another name, stands as the body the voice was
 * told and the body in front at the press, on the same version or a newer one,
 * with that card or another in front, and with the voice told of the change
 * before it presses or not yet. Each is pressed with every handle the call
 * may have given, one it never gave, none, a handle in other case and
 * spacing, and loose words. What each press should do is worked out by
 * `expectedOf` from the rule and the order the voice was told in, never from
 * the code under test.
 */

type Kind = "a" | "b" | "c";
const SHAPES: Record<Kind, { kind: CallSection["kind"]; name: string; html: string }> = {
  a: {
    kind: "heading",
    name: "Storage format",
    html: "<h3>Storage format</h3><p>One row per marker.</p>",
  },
  b: {
    kind: "fold",
    name: "Storage format",
    html: "<details><summary>Storage format</summary><p>A folder per card.</p></details>",
  },
  c: { kind: "heading", name: "Limits", html: "<h3>Limits</h3><p>Sixty markers a card.</p>" },
};

type Body = readonly Kind[];
const KINDS: readonly Kind[] = ["a", "b", "c"];
const BODIES: readonly Body[] = [
  [],
  ...KINDS.map((one) => [one]),
  ...KINDS.flatMap((one) => KINDS.map((two) => [one, two])),
];

type Case = { told: Body; front: Body; revised: boolean; other: boolean; retold: boolean };

function* cases(): Generator<Case> {
  for (const told of BODIES)
    for (const front of BODIES)
      for (const revised of [false, true])
        for (const other of [false, true])
          for (const retold of [false, true]) yield { told, front, revised, other, retold };
}

const CARD = "card-markers";
const OTHER = "card-release";

const cardOf = (id: string, body: Body, version: string): Card => ({
  id,
  title: id,
  body: `<p>Read this.</p>${body.map((kind) => SHAPES[kind].html).join("")}`,
  author: "crewmate",
  meta: "Markers",
  priority: 1,
  status: "ready",
  createdAt: 1000,
  actions: [],
  lifecycleId: "life-1",
  offerId: version,
});

/** The section at `at` of a body, as the wire names it on `id` at `version`. */
function wired(id: string, version: string, body: Body, at: number): CallSection | undefined {
  const shape = body[at];
  if (!shape) return undefined;
  const { kind, name } = SHAPES[shape];
  return {
    cardId: id,
    version: `${version}/life-1`,
    kind,
    name,
    nth: body.slice(0, at + 1).filter((each) => each === shape).length,
    of: body.filter((each) => each === shape).length,
  };
}

const SAID = ["s1", "s2", "s3", "s4", "s9", "", " S1 ", "the storage format"] as const;

type Outcome = { pushed: CallSection } | { result: string };

/** What the rule says a press of `said` does. */
function expectedOf(made: Case, said: string): Outcome {
  const frontId = made.other ? OTHER : CARD;
  const version = made.revised ? "offer-2" : "offer-1";
  // Each reading the voice was told of, in order: the card as it opened, then
  // what is in front now when it was told of that and it differs.
  const same = !made.other && !made.revised && made.told.join() === made.front.join();
  const readings = [
    { id: CARD, version: "offer-1", body: made.told },
    ...(made.retold && !same ? [{ id: frontId, version, body: made.front }] : []),
  ];
  const given = readings.flatMap((reading) => reading.body.map((_, at) => ({ ...reading, at })));
  const handle = said.trim().toLowerCase();
  const named = /^s[1-9]$/.test(handle) ? given[Number(handle.slice(1)) - 1] : undefined;
  const refused = (why: string): Outcome => ({ result: moveRefusedResult(why) });
  if (!named) return refused(SECTION_REFUSALS.noHandle(said.trim()));
  if (named.id !== frontId) return refused(SECTION_REFUSALS.otherCard);
  if (named.version !== version || named.body.join() !== made.front.join())
    return refused(SECTION_REFUSALS.changed);
  const pushed = wired(named.id, named.version, named.body, named.at);
  if (!pushed) throw new Error("a handle past its body");
  return { pushed };
}

async function run(made: Case): Promise<Outcome[]> {
  const cards = new Map([[CARD, cardOf(CARD, made.told, "offer-1")]]);
  const results = new Map<string, string>();
  const host: VoiceCardHost = {
    card: (id) => cards.get(id),
    draft: (cardId) => ({ cardId, revision: 0, answers: [], words: "", notes: [] }),
    changeDraft: () => ({ refused: "closed" }),
    holds: () => ({
      allowanceActions: [],
      validationDecision: false,
      stepCard: false,
      skippingReviews: [],
    }),
    press: () => ({}),
    pressNote: () => ({}),
    reply: () => ({}),
  };
  let events: VoiceEvents | undefined;
  const session: VoiceSession = {
    sendAudio: () => {},
    setCard: () => {},
    sendResult: (id, text) => results.set(id, text),
    tellEarlier: () => {},
    close: () => {},
  };
  const calls = new Calls({
    voices: {
      open: async (_setup, given) => {
        events = given;
        return { session, model: { provider: "stand-in", id: "voice" } };
      },
    },
    firstMate: { converse: async () => {}, spokenOnCall: () => {} },
    card: (id) => cards.get(id),
    cardActs: host,
    onEvent: () => () => {},
    recordUsage: () => {},
    moveWaitMs: 60_000,
  });
  const moves: CallLive[] = [];
  const started = await calls.start(
    { cardId: CARD },
    {
      hear: (live) => void (live.kind === "move" && moves.push(live)),
      onGone: () => {},
      moves: true,
      ids: true,
      sections: true,
    },
  );
  if (!started.started || !events) throw new Error("the call did not start");
  const frontId = made.other ? OTHER : CARD;
  const now = cardOf(frontId, made.front, made.revised ? "offer-2" : "offer-1");
  if (made.retold) {
    cards.set(frontId, now);
    calls.card(started.callId, frontId);
  } else {
    // The card the window shows moves on before the voice is given its note.
    if (made.other) {
      cards.set(OTHER, { ...now, body: "<p>Read this.</p>" });
      calls.card(started.callId, OTHER);
    }
    cards.set(frontId, now);
  }
  const outcomes = SAID.map((said, at): Outcome => {
    const id = `press-${at}`;
    const before = moves.length;
    events?.press?.({ id, move: "cards.show-section", ...(said ? { section: said } : {}) });
    const move = moves.slice(before).at(0);
    if (move?.kind !== "move" || !move.section) return { result: results.get(id) ?? "" };
    calls.moved(started.callId, id, { ran: true, cardId: frontId });
    return { pushed: move.section };
  });
  calls.end(started.callId);
  return outcomes;
}

describe("formal verification: a show-section move names only the section the voice was told of", () => {
  it("pushes that section on that version, or nothing with the reason, for every body of up to two sections", async () => {
    let ran = 0;
    const reached = new Map<string, number>();
    for (const made of cases()) {
      const outcomes = await run(made);
      for (const [at, said] of SAID.entries()) {
        ran += 1;
        const want = expectedOf(made, said);
        const got = outcomes[at];
        if (JSON.stringify(got) !== JSON.stringify(want))
          expect(got, `${JSON.stringify(made)}, said ${JSON.stringify(said)}`).toEqual(want);
        const kind = "pushed" in want ? "pushed" : want.result.slice(0, 60);
        reached.set(kind, (reached.get(kind) ?? 0) + 1);
      }
    }
    expect(ran).toBe(13 * 13 * 8 * SAID.length);
    // Pushed, no such handle, no handle named, another card's, and a changed card.
    expect(reached.get("pushed")).toBeGreaterThan(0);
    for (const why of [
      SECTION_REFUSALS.noHandle("s9"),
      SECTION_REFUSALS.noHandle(""),
      SECTION_REFUSALS.otherCard,
      SECTION_REFUSALS.changed,
    ])
      expect(reached.get(moveRefusedResult(why).slice(0, 60)), why).toBeGreaterThan(0);
  }, 300_000);
});
