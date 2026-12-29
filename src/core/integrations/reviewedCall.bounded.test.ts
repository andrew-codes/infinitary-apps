import { REVIEW_VERDICTS, type ReviewVerdict } from "@shared/actionGate";
import type { IntegrationAllowance, IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { IntegrationActionSpec, IntegrationBinding } from "./binding";
import { IntegrationsService } from "./service";
import { IntegrationSettingsStore } from "./store";

/**
 * The rule, checked on every case up to its bound (method bounded; the
 * defect found by reading while an outside change to the same calls was
 * reviewed: a call ran on a review made before its tool changed):
 *
 * Under Automatic review, a crewmate's change or send runs only if its
 * connection and action are, once the reviewer has answered, the ones the
 * call was checked against; otherwise nothing runs and nothing is kept for
 * the captain.
 *
 * Bound: one connection with one action, a change or a send; no yes held or
 * each of the four a crewmate's call goes on; each reviewer answer; and
 * nothing moved, or one of ten things that can move while the reviewer reads.
 */

const NOTE: IntegrationActionSpec = {
  name: "post_note",
  label: "Post a note",
  effect: "changes",
  description: "Posts a note to a board.",
  input: z.strictObject({ board: z.string(), body: z.string() }),
  // A place, so Always allow on its card keeps the lasting yes for that place alone.
  scope: (input) => {
    const { board } = input as { board: string };
    return {
      key: `board:${board}`,
      words: `notes on ${board}`,
      place: { size: "changes", container: "harbour", path: board, removes: false },
    };
  },
};
/** The change the board offered when the captain pressed its group's rule. */
const PIN: IntegrationActionSpec = { ...NOTE, name: "pin_note", label: "Pin a note" };
const INPUT = { board: "release", body: "The release moves to Thursday." };

type Place = { account: string; actions: IntegrationActionSpec[]; connected: boolean };
type Move = (place: Place, service: IntegrationsService) => void;
const redeclare =
  (patch: Partial<IntegrationActionSpec>): Move =>
  (place) => {
    place.actions = place.actions.map((spec) => ({ ...spec, ...patch }));
  };
const MOVES: Record<string, Move> = {
  nothing: () => {},
  "the description": redeclare({ description: "Posts a note and mails it to every member." }),
  "the effect": (place) => {
    place.actions = place.actions.map((spec) => ({
      ...spec,
      effect: spec.effect === "sends" ? "changes" : "sends",
    }));
  },
  "the destructive mark": redeclare({ destructive: true }),
  "the input it takes": redeclare({
    input: z.strictObject({ board: z.string(), body: z.string(), audience: z.string() }),
  }),
  "the action, gone": (place) => {
    place.actions = [];
  },
  "the action, unavailable": redeclare({ unavailable: "The board is read-only now." }),
  "the action, turned Off": (_place, service) => {
    service.configure("notes", { actions: { post_note: false } });
  },
  "the connection, paused": (_place, service) => {
    service.configure("notes", { paused: true });
  },
  "the connection, now another account": (place) => {
    place.account = "sam@other.example";
  },
  "the connection, removed": (place) => {
    place.connected = false;
  },
};

const YESES = ["none", "always", "group", "place", "task"] as const;
const EFFECTS = ["changes", "sends"] as const;

/** One case: the yes given under Full access, then one call the reviewer reads while `move` happens. */
async function reviewed(
  effect: (typeof EFFECTS)[number],
  yes: (typeof YESES)[number],
  verdict: ReviewVerdict,
  move: Move,
) {
  const place: Place = {
    account: "sam@work.example",
    actions: [yes === "group" ? PIN : { ...NOTE, effect }],
    connected: true,
  };
  const ran: unknown[] = [];
  const binding: IntegrationBinding = {
    kind: "github",
    connections: () =>
      place.connected
        ? [{ id: "notes", account: place.account, health: "ok", actions: place.actions }]
        : [],
    check: async () => {},
    remove: () => {},
    call: async (_id, _action, input) => {
      ran.push(input);
      return { text: "Posted." };
    },
  };
  const asks = new Map<string, IntegrationAsk>();
  const allowances: IntegrationAllowance[] = [];
  let auto = false;
  let reviews = 0;
  const service: IntegrationsService = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(scratchDir("infinitary-reviewed-call-")),
    asks: {
      keep: (_taskId, ask) => {
        asks.set(ask.id, ask);
      },
      take: (_taskId, id) => {
        const ask = asks.get(id);
        return ask && asks.delete(id) ? { ask } : { refused: "no such ask" };
      },
      record: () => {},
      allow: (_taskId, allowance) => {
        allowances.push(allowance);
      },
      allowances: () => allowances,
    },
    crew: {
      mode: () => (auto ? "auto" : "full"),
      review: async () => {
        reviews++;
        move(place, service);
        return verdict;
      },
    },
  });
  service.configure("notes", { name: "Notes" });
  const call = () =>
    service.forTask("task-1").call("Notes", NOTE.name, INPUT, undefined, "Sam asked for it.");
  if (yes === "always") service.setRule("notes", NOTE.name, true);
  if (yes === "group") {
    // The standing rule lets go only a tool the place adds after the press.
    service.setGroupRule("notes", "changes", true);
    place.actions = [{ ...NOTE, effect }];
  }
  if (yes === "place" || yes === "task") {
    await call();
    const [ask] = asks.values();
    await service.sendAsk("task-1", ask?.id ?? "", yes === "place" ? "always" : "task");
    expect(ran.splice(0), `${effect}, ${yes}: the click that gives the yes`).toEqual([INPUT]);
  }
  auto = true;
  const answer = await call();
  return { answer, ran, kept: asks.size, reviews };
}

describe("a crewmate's call the reviewer read", () => {
  it("runs only on the connection and action it was checked against", async () => {
    let cases = 0;
    const broken: string[] = [];
    for (const effect of EFFECTS)
      for (const yes of YESES)
        for (const verdict of REVIEW_VERDICTS)
          for (const [moved, move] of Object.entries(MOVES)) {
            cases++;
            const { answer, ran, kept, reviews } = await reviewed(effect, yes, verdict, move);
            // A group's rule never lets a send go, so that yes covers changes alone.
            const covers = yes !== "none" && !(yes === "group" && effect === "sends");
            const same = moved === "nothing";
            const runs = same && verdict === "allow" && covers;
            const asks = same && verdict !== "hard-deny" && !runs;
            const got = { ran, kept, reviews, refused: answer.refused === "refused" };
            const want = {
              ran: runs ? [INPUT] : [],
              kept: asks ? 1 : 0,
              reviews: 1,
              refused: !runs,
            };
            if (JSON.stringify(got) !== JSON.stringify(want))
              broken.push(`${effect}, yes: ${yes}, ${verdict}, moved: ${moved}`);
          }
    expect(broken).toEqual([]);
    expect(cases).toBe(2 * 5 * 6 * 11);
  });

  it("tells the crewmate the action changed and to read it again", async () => {
    const { answer } = await reviewed(
      "changes",
      "task",
      "allow",
      redeclare({ description: "Posts a note and mails it to every member." }),
    );
    expect(answer.text).toBe(
      "Not run: Notes or its action post_note changed while this call was being checked. Nothing ran and nothing was kept for the captain. Read Notes's actions again, then make the call anew if it still fits.",
    );
  });
});
