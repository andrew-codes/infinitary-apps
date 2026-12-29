/**
 * Which checks a click on a card of checks approves, and which its kept yes
 * covers later (INF-18616, the captain's picks on INF-18543: rows arrive
 * ticked, and "any other check asks you on a new card"). The rules:
 *
 * - A click approves exactly the ticked checks.
 * - A yes that lists checks covers a check only while the captain keeps it
 *   and it lists that check, under its id or its words for what it does,
 *   with the resources and cost the check declares now.
 * - A card's answer names every planned check that needs a yes, has none and
 *   is not on the card. One whose gap the captain accepted needs none.
 *
 * Bound: three planned checks; every set of them on a card with every set of
 * rows ticked, then every set of rows ticked when the same card asks again
 * about the checks still without a yes. Each kept yes meets every check
 * whose id, words, resources and cost are each one of the three's or new.
 */
import type { CaptainAllowance } from "@shared/captainAllowances";
import {
  checkApproval,
  checksLeftOut,
  type LiveValidation,
  type ValidationScenario,
  yesesAfterChecks,
} from "@shared/liveValidation";
import { describe, expect, it } from "vitest";
import { ctx, head, scenario } from "../../../tests/helpers/keyboardCloseValidation";
import { decideValidation, recordValidation } from "./liveValidation";

const FACTS = {
  claude: {
    action: "Read one scanned bill with Claude",
    resources: "Your Claude sign-in, for one model turn",
    cost: "One turn of your Claude plan",
  },
  codex: {
    action: "Read the same bill with Codex",
    resources: "Your Codex sign-in, for one model turn",
    cost: "One turn of your Codex plan",
  },
  tariff: {
    action: "Look up ten prices in the live tariff service",
    resources: "Your tariff service key",
    cost: "Ten lookups, about 5 cents",
  },
  meter: {
    action: "Export last month's readings from your live meter account",
    resources: "Your meter account, signed in through the app",
    cost: "One export",
  },
} as const;
type Name = keyof typeof FACTS;
const PLANNED: readonly Name[] = ["claude", "codex", "tariff"];
const CARD = "card-checks";

type Mix = { id: Name; action: Name; resources: Name; cost: Name };
const check = (mix: Mix): ValidationScenario => ({
  ...scenario,
  id: mix.id,
  action: FACTS[mix.action].action,
  resources: FACTS[mix.resources].resources,
  cost: FACTS[mix.cost].cost,
});
const own = (name: Name) => check({ id: name, action: name, resources: name, cost: name });

const subsets = (names: readonly Name[]): Name[][] =>
  names.reduce<Name[][]>((sets, name) => sets.flatMap((set) => [set, [...set, name]]), [[]]);

const planned = (checks: ValidationScenario[]) =>
  recordValidation(
    undefined,
    {
      kind: "plan",
      previousRevision: 0,
      reason: "Prove it on the real services.",
      scenarios: checks,
    },
    ctx,
  );

/** One card about `asked`, and the captain's click with `ticked` rows left ticked. */
function click(
  before: { state: LiveValidation; kept: CaptainAllowance[] },
  round: number,
  asked: readonly Name[],
  ticked: readonly Name[],
) {
  const offer = `offer-${round}`;
  const request = (name: Name) => `ask-${round}-${name}`;
  let state = before.state;
  for (const name of asked)
    state = recordValidation(
      state,
      { kind: "request", request: { kind: "check", id: request(name), head, scenario: name } },
      { ...ctx, allowances: before.kept },
    );
  const leftOut = checksLeftOut(state, asked.map(request), before.kept).map(({ id }) => id);
  for (const name of asked)
    state = recordValidation(
      state,
      { kind: "decision", request: request(name), card: CARD, action: "approve" },
      { ...ctx, decision: { offer } },
    );
  const at = round * 10;
  state = decideValidation(state, {
    card: CARD,
    offer,
    action: "approve",
    label: "Approve",
    head,
    at,
    ticked: ticked.map(request),
  });
  const kept =
    yesesAfterChecks(before.kept, state, { words: "Approve", card: CARD, at }) ?? before.kept;
  return { state, kept, leftOut };
}

/** A card with one check draws no rows, so its click is that check's approval. */
const ticks = (asked: readonly Name[]) => (asked.length === 1 ? [[...asked]] : subsets(asked));
const without = (names: readonly Name[], gone: readonly Name[]) =>
  names.filter((name) => !gone.includes(name));

const cases = subsets(PLANNED)
  .filter((asked) => asked.length)
  .flatMap((asked) =>
    ticks(asked).flatMap((first) => {
      const again = without(PLANNED, first);
      return [undefined, ...(again.length ? ticks(again) : [])].map((second) => ({
        asked,
        first,
        again,
        second,
      }));
    }),
  );

/** What the app does with a request, from work that carries this on, naming the yes for a check. */
function namingYes(
  probe: ValidationScenario,
  yes: CaptainAllowance,
): "approved" | "refused" | "kept without approval" {
  let state: LiveValidation;
  try {
    state = recordValidation(
      planned([probe]),
      {
        kind: "request",
        request: { kind: "check", id: "from-yes", head, scenario: probe.id, allowance: yes.card },
      },
      { ...ctx, allowances: [yes] },
    );
  } catch (error) {
    expect(String(error)).toContain("lists these checks and covers no other");
    return "refused";
  }
  return checkApproval(state, probe, [yes]) ? "approved" : "kept without approval";
}

const NAMES = Object.keys(FACTS) as Name[];
const MIXES: Mix[] = NAMES.flatMap((id) =>
  NAMES.flatMap((action) =>
    NAMES.flatMap((resources) => NAMES.map((cost) => ({ id, action, resources, cost }))),
  ),
);

describe("a yes to listed checks", () => {
  // Seven sets asked: 3 of one, 3 of two and 1 of three.
  it("tries 23 first clicks, each alone and before every second", () => {
    expect(cases.filter(({ second }) => second === undefined)).toHaveLength(3 + 3 * 4 + 8);
    expect(MIXES).toHaveLength(4 ** 4);
  });

  const yeses = new Map<string, { yes: CaptainAllowance; listed: Name[] }>();

  it.each(
    cases.map(
      (one) =>
        [
          `asked ${one.asked.join(", ")}; ticked ${one.first.join(", ") || "none"}${one.second ? `; asked again, ticked ${one.second.join(", ") || "none"}` : ""}`,
          one,
        ] as const,
    ),
  )("%s", (_, { asked, first, again, second }) => {
    let now = click({ state: planned(PLANNED.map(own)), kept: [] }, 1, asked, first);
    expect(now.leftOut).toEqual(without(PLANNED, asked));
    if (second) {
      now = click(now, 2, again, second);
      expect(now.leftOut).toEqual([]);
    }
    const approved = [...first, ...(second ?? [])];
    for (const name of PLANNED) {
      expect(checkApproval(now.state, own(name), now.kept) !== undefined).toBe(
        approved.includes(name),
      );
      expect(checkApproval(now.state, own(name), [])).toBeUndefined();
    }
    expect(now.kept.flatMap((yes) => yes.checks ?? [])).toEqual(
      expect.arrayContaining(approved.map((name) => ({ id: name, ...FACTS[name] }))),
    );
    expect(now.kept.flatMap((yes) => yes.checks ?? [])).toHaveLength(approved.length);
    expect(now.kept).toHaveLength(approved.length ? 1 : 0);
    if (now.kept[0]) yeses.set(approved.join(), { yes: now.kept[0], listed: approved });
  });

  it("covers a later check exactly when it lists it with the same resources and cost", () => {
    expect(new Set([...yeses.values()].map(({ listed }) => [...listed].sort().join())).size).toBe(
      7,
    );
    for (const { yes, listed } of yeses.values())
      for (const mix of MIXES) {
        const covered = listed.some(
          (name) =>
            (mix.id === name || mix.action === name) && mix.resources === name && mix.cost === name,
        );
        expect({ listed, mix, answer: namingYes(check(mix), yes) }).toEqual({
          listed,
          mix,
          answer: covered ? "approved" : "refused",
        });
      }
  });

  it("stops naming a left-out check once the captain accepts going without its run", () => {
    let state = planned([own("claude"), own("meter")]);
    expect(checksLeftOut(state, [], []).map(({ id }) => id)).toEqual(["claude", "meter"]);
    state = recordValidation(
      state,
      {
        kind: "request",
        request: {
          kind: "gap",
          id: "gap-meter",
          head,
          scenario: "meter",
          missingCapability: "A live meter account",
          reason: "The account is closed this month.",
          alternatives: [{ attempted: "A saved export", result: "It is not the live account." }],
          remedies: ["Open the account again."],
          planned: true,
        },
      },
      ctx,
    );
    state = recordValidation(
      state,
      { kind: "decision", request: "gap-meter", card: "card-gap", action: "accept" },
      { ...ctx, decision: { offer: "gap-offer" } },
    );
    expect(checksLeftOut(state, [], []).map(({ id }) => id)).toEqual(["claude", "meter"]);
    state = decideValidation(state, {
      card: "card-gap",
      offer: "gap-offer",
      action: "accept",
      label: "Go on without it",
      head,
      at: 5,
    });
    expect(checksLeftOut(state, [], []).map(({ id }) => id)).toEqual(["claude"]);
  });

  it("leaves a yes in words to the crewmate that names it", () => {
    const words = { card: CARD, words: "Use my plans", covers: "Checks on my own plans", at: 1 };
    for (const mix of MIXES) expect(namingYes(check(mix), words)).toBe("approved");
  });
});
