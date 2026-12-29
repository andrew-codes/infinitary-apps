import type { Card } from "@shared/cards";
import type { DeviceView } from "@shared/devices";
import type { SettingPressAction } from "@shared/settingPress";
import { describe, expect, it } from "vitest";
import type { CoreDispatch } from "../dispatcher";
import { SettingPressCards } from "./settingPressCards";
import type { SettingFacts } from "./settingPressWords";

/**
 * The ask: "the user should only need to grant permissions, never doing manual
 * mechanical steps themselves", and its approved plan: "Whatever Settings asks
 * before that change moves onto the card with the same facts and the same
 * refusals, read again at the press."
 */

/** Everything about one computer, its line and a kept job that Settings reads before these changes. */
type State = {
  listed: boolean;
  name: string;
  removing: boolean;
  /** It runs work for another first mate now. */
  left: boolean;
  /** The parts it joined with: a switch whose part it lacks is fixed. */
  parts: "both" | "controls" | "works";
  system: "macos" | "linux";
  readable: boolean;
  control: boolean;
  work: boolean;
  copy: boolean;
  runs: string[];
  copiesOpen: boolean;
  scheduler: boolean;
  waiting: number;
  removeFailed: boolean;
};
const USUAL: State = {
  listed: true,
  name: "Mac mini",
  removing: false,
  left: false,
  parts: "both",
  system: "macos",
  readable: true,
  control: true,
  work: true,
  copy: false,
  runs: [],
  copiesOpen: true,
  scheduler: true,
  waiting: 0,
  removeFailed: true,
};

const KIND = { both: "mac", controls: "view", works: "work" } as const;

/** Whether it has the part a switch turns. */
const hasPart = (s: State, ability: "control" | "work") =>
  s.parts === "both" || s.parts === (ability === "control" ? "controls" : "works");
const isOn = (s: State, ability: "control" | "work") => hasPart(s, ability) && s[ability];

function factsOf(now: () => State): Omit<SettingFacts, "copiesOpen"> {
  return {
    devices: () => {
      const s = now();
      const oneSwitch = (ability: "control" | "work") =>
        hasPart(s, ability) ? { on: s[ability] } : { on: false, fixed: "joined-before" as const };
      const device: DeviceView = {
        id: "mini-7Q",
        kind: KIND[s.parts],
        system: s.system,
        name: s.name,
        pairedAt: 1,
        inReach: true,
        runs: s.runs,
        abilities: { control: oneSwitch("control"), work: oneSwitch("work") },
        ...(s.left ? { ssh: { state: "stopped" as const, reason: "other-home" as const } } : {}),
        ...(s.removing ? { removal: "when-back" as const } : {}),
      };
      return s.listed ? [device] : [];
    },
    homeName: () => "MacBook Pro",
    abilitiesUnreadable: () => !now().readable,
    keepsCopy: () => now().copy,
    scheduler: {
      isOn: () => now().scheduler,
      canTurn: () => now().readable,
      waiting: () => now().waiting,
    },
    keptJobs: () => {
      const s = now();
      return s.listed
        ? [
            {
              id: "task-9-s1",
              label: s.name,
              computer: "mini-7Q",
              computerName: "Mac mini",
              account: "sam",
              task: "task-9",
              key: "HAR-9",
              at: 1,
              ...(s.removeFailed
                ? { removeFailed: { at: 2, outcome: "unreachable" as const } }
                : {}),
            },
          ]
        : [];
    },
  };
}

type Change = { channel: string; args: readonly unknown[] };

function desk(first: State) {
  let state = first;
  let beforeStep: State | undefined;
  let fails: Error | undefined;
  const cards = new Map<string, Pick<Card, "id" | "body" | "actions">>();
  const told: { outcome: string; reason?: string }[] = [];
  const changes: Change[] = [];
  const press = new SettingPressCards({
    facts: factsOf(() => state),
    raise: (card) => void cards.set(card.id, card),
  });
  press.attachFirstmate((facts) => told.push(facts));
  press.bindDispatch(
    (async (channel: string, args: readonly unknown[], actor: { stillStands?: () => void }) => {
      // The change waited in line behind another, which moved the facts.
      if (beforeStep) state = beforeStep;
      actor.stillStands?.();
      if (fails) throw fails;
      changes.push({ channel, args });
      return { ok: true, text: "" };
    }) as unknown as CoreDispatch,
    () => state.copiesOpen,
  );
  const buttonOf = (id: string) => cards.get(id)?.actions.find((action) => action.default);
  return {
    press,
    cards,
    told,
    changes,
    buttonOf,
    move: (next: State) => {
      state = next;
    },
    moveBeforeStep: (next: State) => {
      beforeStep = next;
    },
    fail: (error: Error) => {
      fails = error;
    },
    /** The captain's press on the button as it was shown. */
    async click(id: string, button = buttonOf(id)) {
      if (button?.effect?.kind !== "host") throw new Error("The card has no button to press.");
      press.check(button.effect.arg, id);
      await press.start(button.effect.arg);
    },
  };
}

/** Every combination of the given values, over the usual state. */
function everyState(varies: { [K in keyof State]?: readonly State[K][] }): State[] {
  return Object.entries(varies).reduce<State[]>(
    (states, [key, values]) =>
      states.flatMap((state) => (values as unknown[]).map((value) => ({ ...state, [key]: value }))),
    [USUAL],
  );
}

const YES_NO = [true, false] as const;
type Case = {
  action: SettingPressAction;
  value: Record<string, unknown>;
  states: State[];
  /** Whether Settings would make this change with one press and nothing else asked. */
  settable: (s: State) => boolean;
  /** What the card says that Settings' own question would say differently. */
  said: (s: State) => unknown;
  change: (asked: State) => Change;
};

const PARTS = ["both", "controls", "works"] as const;
// Pairs grow with the square of the states, so what the computer itself is
// varies in a second set beside the first, and every pair crosses both.
const abilityStates = [
  ...everyState({
    listed: YES_NO,
    name: ["Mac mini", "Studio"],
    readable: YES_NO,
    control: YES_NO,
    work: YES_NO,
    copy: YES_NO,
    runs: [[], ["harbour"]],
  }),
  ...everyState({
    left: YES_NO,
    parts: PARTS,
    system: ["macos", "linux"],
    removing: YES_NO,
    control: YES_NO,
    work: YES_NO,
  }),
];
const CASES: Case[] = [
  ...(["control", "work"] as const).flatMap((ability) =>
    YES_NO.map((on): Case => {
      const other = ability === "control" ? "work" : "control";
      return {
        action: "device-ability",
        value: { deviceId: "mini-7Q", ability, on },
        states: abilityStates,
        // Settings turns these for a computer that left or is being removed too.
        settable: (s) =>
          s.listed &&
          s.readable &&
          hasPart(s, ability) &&
          s[ability] !== on &&
          (on || isOn(s, other) || s.copy),
        // A Mac that controls the first mate approves uses of secrets; one on Linux cannot.
        said: (s) => [
          s.name,
          !on && ability === "work" ? s.runs : [],
          !on && ability === "control" && s.system === "macos",
        ],
        change: () => ({ channel: "inf:devices:set-ability", args: ["mini-7Q", ability, on] }),
      };
    }),
  ),
  ...YES_NO.map(
    (on): Case => ({
      action: "device-scheduler",
      value: { deviceId: "mini-7Q", on },
      states: [
        ...everyState({
          listed: YES_NO,
          name: ["Mac mini", "Studio"],
          readable: YES_NO,
          scheduler: YES_NO,
          waiting: [0, 1, 3],
        }),
        ...everyState({ left: YES_NO, parts: PARTS, removing: YES_NO, scheduler: YES_NO }),
      ],
      settable: (s) => s.listed && s.readable && s.parts !== "controls" && s.scheduler !== on,
      said: (s) => [s.name, !on && s.waiting > 0],
      change: (asked) => ({
        channel: "inf:devices:set-scheduler",
        args: ["mini-7Q", on, !on && asked.waiting > 0],
      }),
    }),
  ),
  {
    action: "standby-keep",
    value: { deviceId: "mini-7Q" },
    states: everyState({
      listed: YES_NO,
      name: ["Mac mini", "Studio"],
      removing: YES_NO,
      left: YES_NO,
      parts: PARTS,
      copiesOpen: YES_NO,
      copy: YES_NO,
    }),
    settable: (s) =>
      s.listed && s.copiesOpen && s.parts !== "controls" && !s.copy && !s.removing && !s.left,
    said: (s) => s.name,
    change: () => ({ channel: "inf:standby:name", args: ["mini-7Q", true] }),
  },
  {
    action: "kept-job-forget",
    value: { id: "task-9-s1" },
    states: everyState({
      listed: YES_NO,
      name: ["Weekly photo sync", "Hourly sync"],
      removeFailed: YES_NO,
    }),
    settable: (s) => s.listed && s.removeFailed,
    said: (s) => s.name,
    change: () => ({ channel: "inf:automation:kept-forget", args: ["task-9-s1"] }),
  },
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

describe("a card whose press changes a setting", () => {
  // The rule: a press changes nothing when Settings would refuse it or ask
  // something the card did not say, whenever the facts moved.
  for (const each of CASES)
    it(`changes ${each.action} ${JSON.stringify(each.value)} only while what its card says holds, in every pair of states`, async () => {
      const wrong: string[] = [];
      let pressed = 0;
      for (const asked of each.states) {
        const offer = () => {
          const at = desk(asked);
          try {
            const { cardId } = at.press.propose(each.action, each.value);
            return { at, cardId, runs: at.buttonOf(cardId)?.effect?.kind === "host" };
          } catch {
            return { at, cardId: "", runs: false };
          }
        };
        if (offer().runs !== each.settable(asked)) {
          wrong.push(`offered against Settings: ${JSON.stringify(asked)}`);
          continue;
        }
        if (!each.settable(asked)) continue;
        for (const later of each.states) {
          const holds = each.settable(later) && same(each.said(asked), each.said(later));
          for (const moment of ["before the press", "before the change's step"] as const) {
            const { at, cardId } = offer();
            if (moment === "before the press") at.move(later);
            else at.moveBeforeStep(later);
            await at.click(cardId).catch(() => {});
            pressed += 1;
            if (!same(at.changes, holds ? [each.change(asked)] : []))
              wrong.push(`${moment}: ${JSON.stringify({ asked, later, did: at.changes })}`);
          }
        }
      }
      expect(wrong.slice(0, 3)).toEqual([]);
      expect(pressed).toBeGreaterThan(0);
    });

  // The plan of #341: "A listed computer keeps at least one of control, take work or can run.
  // Turning off the last one asks to remove it."
  it("asks to remove a computer in place of turning off its last switch, as Settings does", () => {
    const at = desk({ ...USUAL, work: false });
    const { cardId } = at.press.propose("device-ability", {
      deviceId: "mini-7Q",
      ability: "control",
      on: false,
    });
    expect(at.buttonOf(cardId)?.effect).toEqual({
      kind: "open",
      target: "devices",
      remove: "mini-7Q",
    });
  });

  it("puts the question back with what stands now when the facts moved before the press", async () => {
    const at = desk({ ...USUAL, waiting: 0 });
    const { cardId } = at.press.propose("device-scheduler", { deviceId: "mini-7Q", on: false });
    const shown = at.buttonOf(cardId);
    at.move({ ...USUAL, waiting: 2 });
    await expect(at.click(cardId, shown)).rejects.toThrow();
    expect(at.buttonOf(cardId)?.id).not.toBe(shown?.id);
    await at.click(cardId);
    expect(at.changes).toEqual([
      { channel: "inf:devices:set-scheduler", args: ["mini-7Q", false, true] },
    ]);
  });

  it("keeps the question up and tells the first mate when the change could not be saved", async () => {
    const at = desk({ ...USUAL });
    const { cardId } = at.press.propose("standby-keep", { deviceId: "mini-7Q" });
    at.fail(new Error("ENOSPC: no space left on device, write"));
    await at.click(cardId);
    expect(at.buttonOf(cardId)?.effect?.kind).toBe("host");
    expect(at.cards.get(cardId)?.body).toContain('role="status"');
    expect(at.told.map((each) => each.outcome)).toEqual(["failed"]);
  });

  it("refuses a press carrying another card's change", () => {
    const at = desk({ ...USUAL });
    const { cardId } = at.press.propose("device-scheduler", { deviceId: "mini-7Q", on: false });
    const effect = at.buttonOf(cardId)?.effect;
    if (effect?.kind !== "host") throw new Error("The card has no button to press.");
    expect(() => at.press.check(effect.arg, "another-card")).toThrow();
  });
});
