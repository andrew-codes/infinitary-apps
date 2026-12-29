/**
 * The two rules a spent allowance's carry-on makes (INF-17071's approved plan
 * for #657; docs/inbox.md, "A lane on a withheld account"):
 *
 *   `unstick` move, given no provider's refusal, takes a started task only
 *   while a spent allowance holds its lane, or the lane itself is held after a
 *   crash or by its provider's refusals; any other started task is refused and
 *   nothing of it changes.
 *
 *   The model a spent allowance's wake names for a task is the model `unstick`
 *   move then carries it on with, on the task's own level and never below it,
 *   and never one the account that takes it holds; when the wake names none,
 *   the move changes nothing.
 *
 * A bounded check: every mix of what holds the account (nothing, a spent
 * account, one spent model of it, a lost sign-in), what holds the lane itself
 * (nothing, a crash, its provider's refusals), no other account of the
 * provider, one with room or one that holds the same model, one other model of
 * the level with room, with none or held on its own account, and room or none
 * at the last, with a lower level always open, runs on the real supervisor,
 * router, account selector and wake. The expected answer comes from the mix,
 * never from the code.
 */
import type { AccountView } from "@shared/accounts";
import { offeringKey } from "@shared/modelSlots";
import { describe, expect, it, vi } from "vitest";
import { computerSelectors, homeAttachment } from "../../../tests/helpers/accountSelectors";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  tick,
} from "../../../tests/helpers/crewHarness";
import { grok, slotsOf, sol, sonnet } from "../../../tests/helpers/levelPool";
import { startedOnGrok } from "../../../tests/helpers/startedOnGrok";

fakeCrewTimersEachTest();

const HOLDS = ["none", "spent-account", "spent-model", "signed-out"] as const;
const LANES = ["free", "crashed", "refused"] as const;
const PLACES = ["none", "room", "held"] as const;
const MIXES = HOLDS.flatMap((hold) =>
  LANES.flatMap((lane) =>
    PLACES.flatMap((otherAccount) =>
      PLACES.flatMap((solAt) =>
        [false, true].map((sonnetRoom) => ({ hold, lane, otherAccount, solAt, sonnetRoom })),
      ),
    ),
  ),
);
type Mix = (typeof MIXES)[number];

const RESET_AWAY = 7 * 24 * 60 * 60 * 1000;

/** The sign-ins of the mix, as this computer's own rows say them; `begun` is when its holds began. */
function rowsOf(mix: Mix, begun: number | undefined): AccountView[] {
  const spent = begun === undefined ? undefined : { since: begun, resetsAt: begun + RESET_AWAY };
  const heldOn = (model: { id: string }) =>
    spent ? { modelHolds: [{ model: model.id, ...spent }] } : {};
  const row = (
    id: string,
    model: { provider: string },
    holds: Partial<AccountView> = {},
  ): AccountView => ({
    id,
    label: id,
    providerId: model.provider,
    kind: "subscription_oauth",
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    ...holds,
  });
  const own = (): Partial<AccountView> => {
    if (!spent) return {};
    if (mix.hold === "spent-account") return { cutOff: { class: "no_headroom", ...spent } };
    if (mix.hold === "spent-model") return heldOn(grok);
    return mix.hold === "signed-out" ? { cutOff: { class: "signed_out", since: spent.since } } : {};
  };
  return [
    row("acct-grok", grok, { pinned: true, ...own() }),
    ...(mix.otherAccount === "none"
      ? []
      : [row("acct-grok-2", grok, mix.otherAccount === "held" ? heldOn(grok) : {})]),
    row("acct-sol", sol, mix.solAt === "held" ? heldOn(sol) : {}),
    row("acct-sonnet", sonnet),
  ];
}

async function held(mix: Mix) {
  let begun: number | undefined;
  const rows = () => rowsOf(mix, begun);
  const row = (accountId: string) => rows().find((account) => account.id === accountId);
  const h = await startedOnGrok({
    accounts: homeAttachment(
      computerSelectors(() => null, {
        home: () => ({ accounts: rows(), quota: null, served: [] }),
      }),
    ),
    serveability: {
      cutOff: (accountId) => row(accountId)?.cutOff,
      modelHeld: (accountId, model) =>
        row(accountId)?.modelHolds?.find((hold) => hold.model === model),
      providerName: () => "Grok",
    },
  });
  await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
  // A hold comes before the reading that shows it, so a held model still reads as room.
  h.left.set(offeringKey(grok), 90);
  h.left.set(offeringKey(sol), mix.solAt === "none" ? 0 : 60);
  h.left.set(offeringKey(sonnet), mix.sonnetRoom ? 40 : 0);
  if (mix.lane !== "free") {
    h.inbox.enqueue(h.taskId, "Run the release checklist.");
    h.inbox.holdStuck(h.taskId, ...(mix.lane === "crashed" ? [2] : []));
    expect(h.inbox.stuck(h.taskId)?.crashes).toBe(mix.lane === "crashed" ? 2 : undefined);
  }
  begun = Date.now();
  return h;
}

type Held = Awaited<ReturnType<typeof held>>;

async function wakeNamed(h: Held): Promise<string | undefined> {
  h.supervisor.watch.reconcileIdle(Date.now());
  await tick();
  await tick();
  const facts = h.opWakes.map((sent) => sent.wake.facts);
  const told = facts.filter((fact) => fact.kind === "provider-cut-off");
  expect(told).toHaveLength(1);
  const [fact] = told;
  if (fact?.kind !== "provider-cut-off") throw new Error("No wake for the spent allowance.");
  expect(fact.tasks).toEqual([
    expect.objectContaining({ id: h.taskId, key: h.tasks.get(h.taskId)?.key, level: "high" }),
  ]);
  return fact.tasks[0]?.moveTo;
}

const placeOf = (h: Held) => {
  const record = h.tasks.get(h.taskId);
  return { model: record?.model, accountId: record?.accountId };
};

describe("unstick move and a spent allowance's wake, over every mix of holds and room", () => {
  it.each(MIXES)(
    "$hold, lane $lane, other account $otherAccount, sol $solAt, sonnet $sonnetRoom",
    async (mix) => {
      const h = await held(mix);
      const spent = mix.hold === "spent-account" || mix.hold === "spent-model";
      const before = placeOf(h);
      const named = spent ? await wakeNamed(h) : undefined;

      const answer = await h.supervisor.turns.unstick(h.taskId, "move");
      await tick();

      if (!spent) {
        expect(answer.ok).toBe(mix.lane !== "free");
        if (mix.lane !== "free") return;
        expect(answer.text).toContain("held by a spent allowance, which this one is not");
        expect(placeOf(h)).toEqual(before);
        return;
      }
      const room = mix.otherAccount === "room" || mix.solAt === "room" || mix.sonnetRoom;
      expect(named !== undefined).toBe(room);
      expect(answer.ok).toBe(room);
      if (!room) {
        expect(placeOf(h)).toEqual(before);
        return;
      }
      await vi.waitFor(() => expect(placeOf(h)).not.toEqual(before));
      const after = placeOf(h);
      const moved = [grok, sol, sonnet].find((model) => offeringKey(model) === after.model);
      expect(moved && slotsOf(moved)).toEqual(["high"]);
      if (mix.otherAccount === "room") {
        expect(after).toEqual({ model: offeringKey(grok), accountId: "acct-grok-2" });
        expect(named).toBe(`${h.supervisor.turns.modelName(grok)} on another account`);
      } else {
        expect(moved).toBe(mix.solAt === "room" ? sol : sonnet);
        expect(named).toBe(moved && h.supervisor.turns.modelName(moved));
      }
    },
  );
});

// docs/quota.md, "Which account serves": only the carry-on refuses a model its
// account holds; any other pick binds that account and its lane waits.
describe("a model the only account serving it holds, outside a carry-on", () => {
  const room = { lane: "free", otherAccount: "none", sonnetRoom: true } as const;

  it("still starts a task routed to it, on that account", async () => {
    const h = await held({ ...room, hold: "spent-model", solAt: "room" });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Print the meter",
      intent: intentOf("print the meter"),
      shape: { intelligence: "high" },
    });
    await vi.waitFor(() => expect(h.opened).toHaveLength(2));
    expect(h.tasks.get(taskId)).toMatchObject({
      status: "active",
      model: offeringKey(grok),
      accountId: "acct-grok",
    });
  });

  it("still takes a started task the captain switches to it by name, on that account", async () => {
    const h = await held({ ...room, hold: "none", solAt: "held" });
    const answer = await h.supervisor.moves.switchModel(h.taskId, { model: offeringKey(sol) });
    expect(answer.ok).toBe(true);
    await vi.waitFor(() =>
      expect(placeOf(h)).toEqual({ model: offeringKey(sol), accountId: "acct-sol" }),
    );
  });
});
