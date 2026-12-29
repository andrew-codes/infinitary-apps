import { z } from "zod";
import type { ActionLine } from "./actions";
import type { AbilityAnswer, DeviceAbility } from "./deviceAbilities";
import { HERE } from "./deviceNames";
import type { DeviceView } from "./devices";

export const deviceAbilityLines = {
  // A computer's two switches (docs/devices.md, "What a computer can do"):
  // only the captain's press on the app's own card, or on that computer's row
  // in Settings -> Devices, turns one.
  "device-ability": {
    area: "general",
    tier: "hands",
    proposes: "when-asked",
    multiMachine: true,
    change: "inf:devices:set-ability",
    current: "inf:devices:list",
    value: z.strictObject({
      deviceId: z.string().min(1).max(64),
      ability: z.enum(["control", "work"]),
      on: z.boolean(),
    }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: `Offer to turn one of a computer's switches when the captain asks: ability control is Can control your first mate (Infinitary open there shows you and your cards, and approves secret uses), work is Can take work (new tasks may start there). app_change puts up one card that says what turning it does, and only the captain's press on it changes it. A computer with control off keeps running its tasks; one with take work off finishes the tasks already there, and its projects run on ${HERE.this} after. A switch the computer lacks the part for cannot be turned this way. When it is the computer's last switch on, counting a copy it keeps, the card asks to remove the computer instead. Name it by its id from app_state.`,
    toRequest: (v) => [v.deviceId, v.ability, v.on],
    readValue: (c) => ({
      devices: (c as DeviceView[]).map(({ id, kind, name, abilities }) => ({
        id,
        kind,
        name,
        ...(abilities ? { control: abilities.control.on, work: abilities.work.on } : {}),
      })),
    }),
    // One computer's one switch, read from the request and its row before: the
    // devices list says neither which computer nor which switch (#1325).
    trailOf: ([deviceId, ability, on], result, before) => {
      const was = (before as DeviceView[]).find((device) => device.id === deviceId)?.abilities?.[
        ability as DeviceAbility
      ]?.on;
      return (result as AbilityAnswer).ok && was !== undefined && was !== on
        ? { deviceId, ability, on, was }
        : null;
    },
    settlesAs: (v) => ({ target: `${v.deviceId}/${v.ability}`, from: v.was, to: v.on }),
    // i18n-exempt: served to the first mate, a model, never shown
    done: (v) =>
      `turned ${v.on ? "on" : "off"} ${v.ability === "control" ? "Can control your first mate" : "Can take work"}`,
  },
  "device-scheduler": {
    area: "general",
    tier: "hands",
    proposes: "when-asked",
    multiMachine: true,
    change: "inf:devices:set-scheduler",
    current: "inf:devices:list",
    value: z.strictObject({ deviceId: z.string().min(1).max(64).nullable(), on: z.boolean() }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: `Offer to turn a computer's System resource scheduler on or off when the captain asks: on, the crew's heavy runs there wait their turn; off, they start at once. app_change puts up one card that says what happens to runs waiting there, and only the captain's press on it changes it. Name a computer that runs work by its id from app_state, or pass deviceId null for ${HERE.this}, which the list leaves out.`,
    toRequest: (v) => [v.deviceId, v.on],
    readValue: (c) => ({
      devices: (c as DeviceView[]).flatMap(({ id, name, scheduler }) =>
        scheduler === undefined ? [] : [{ id, name, scheduler }],
      ),
    }),
    // The change writes its own Activity line, naming the computer (`setDeviceScheduler`).
    trailOf: () => null,
    // i18n-exempt: served to the first mate, a model, never shown
    done: () => "turned a computer's System resource scheduler",
  },
} as const satisfies Record<string, ActionLine>;
