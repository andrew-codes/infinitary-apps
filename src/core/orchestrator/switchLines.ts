import { type Said, type SaidPart, said, saidLine, saidPart } from "@shared/i18n/said";
import type { Slot } from "@shared/modelSlots";
import type { ModelSwitch, SpentHold } from "@shared/modelSwitch";
import { resetWhen } from "@shared/modelWhy";
import type { WorkShape } from "@shared/routingPolicy";
import type { MoveAsk } from "./crewRuntime";

/** The ask a saved switch carries out when its moment comes. */
export function askOf(waiting: ModelSwitch): MoveAsk {
  return {
    by: waiting.by,
    ...(waiting.model ? { model: waiting.model } : {}),
    ...(waiting.level ? { level: waiting.level } : {}),
    ...(waiting.from ? { from: waiting.from } : {}),
    ...(waiting.offered ? { offered: waiting.offered } : {}),
    ...(waiting.keepCrashHold ? { keepCrashHold: true as const } : {}),
    ...(waiting.carryOn ? { carryOn: true as const } : {}),
    ...(waiting.offRefused ? { offRefused: true as const } : {}),
    ...(waiting.ranOut ? { ranOut: waiting.ranOut } : {}),
  };
}

/**
 * The shape a switch routes by: a named model pins it as R0 does, and a
 * level takes the app's pick there - On demand as a premium ask, another level
 * as `level_ask` - each dropping the other two; neither leaves the shape as
 * it is.
 */
export function switchedShape(
  shape: WorkShape,
  asked: { model?: string | undefined; level?: Slot | undefined },
): WorkShape {
  if (!asked.model && !asked.level) return shape;
  const { premium_ask: _premium, level_ask: _level, override_model_id: _named, ...rest } = shape;
  if (asked.model) return { ...rest, override_model_id: asked.model };
  return asked.level === "premium"
    ? { ...rest, premium_ask: true }
    : { ...rest, level_ask: asked.level };
}

/**
 * What a switch keeps on the task's shape, so a later repair or reopen
 * routes the same way: a named model as `override_model_id`, On demand as
 * `premium_ask`, another level as `level_ask`. A move with neither, such as
 * the sign-in card's Move, keeps the shape as it was.
 */
export function switchChoice(ask: MoveAsk): {
  choice?: Partial<Pick<WorkShape, "override_model_id" | "premium_ask" | "level_ask">>;
} {
  if (ask.model)
    return {
      choice: { override_model_id: ask.model, premium_ask: undefined, level_ask: undefined },
    };
  if (!ask.level) return {};
  return {
    choice: {
      override_model_id: undefined,
      premium_ask: ask.level === "premium" ? true : undefined,
      level_ask: ask.level === "premium" ? undefined : ask.level,
    },
  };
}

type By = "captain" | "firstmate";
type Line = { text: string; said: Said };

/** The Activity line of a switch asked while the crewmate's turn runs. */
export function switchAskedLine(by: By, to: string | SaidPart): Line {
  return saidLine(
    by === "captain"
      ? said("crewmateModelSwitchAskedCaptain", { to })
      : said("crewmateModelSwitchAskedFirstmate", { to }),
  );
}

/** The Activity line of a carry-on the first mate asked mid-turn that names no model yet. */
export function carryOnAskedLine(): Line {
  return saidLine(said("crewmateCarryOnAsked"));
}

/** The Activity line of Keep, which ended a waiting switch. */
export function switchKeptLine(by: By, running: string, to: string | SaidPart): Line {
  return saidLine(
    by === "captain"
      ? said("crewmateModelSwitchKeptCaptain", { running, to })
      : said("crewmateModelSwitchKeptFirstmate", { running, to }),
  );
}

/**
 * The Activity and feed line of a switch from one model to another, naming
 * the new model's provider only when the switch changes it.
 */
export function modelSwitchedLine(
  by: By,
  from: string,
  to: string,
  { provider }: { provider?: string | undefined },
): Line {
  const fact = provider
    ? by === "captain"
      ? said("crewmateModelSwitchedProviderCaptain", { from, to, provider })
      : said("crewmateModelSwitchedProviderFirstmate", { from, to, provider })
    : by === "captain"
      ? said("crewmateModelSwitchedCaptain", { from, to })
      : said("crewmateModelSwitchedFirstmate", { from, to });
  return saidLine(fact);
}

/** The spent allowance a carry-on moved off, as a clause of its line. */
export function spentHoldPart(spent: SpentHold, now: number): SaidPart {
  const { provider, resetsAt, model, limit } = spent;
  if (resetsAt === undefined) return saidPart("crewmateSpentUnknown", { provider });
  // A weekly or monthly reset names its day, so it never reads as today's.
  const time = resetWhen(resetsAt, now);
  if (limit !== undefined) return saidPart("crewmateSpentLimit", { provider, limit, time });
  return model !== undefined
    ? saidPart("crewmateSpentCredits", { provider, time })
    : saidPart("crewmateSpentUntil", { provider, time });
}

/**
 * A move's line with the spent allowance it moved off, both kept as facts, so
 * the record still says why the task moved after the allowance is back. A
 * move with none keeps its line. `whole` is a line that is a sentence of its
 * own, which the allowance then follows as another.
 */
export function spentMoveLine(
  line: Line,
  spent: SpentHold | undefined,
  now: number,
  whole = false,
): Line {
  if (!spent) return line;
  const { m, a = {} } = line.said;
  // A fact holds messages one level deep (docs/i18n.md, "Saved facts"), so a
  // line that already fills a blank with one cannot fill a blank itself.
  const fills: SaidPart["a"] = {};
  for (const [blank, value] of Object.entries(a)) {
    if (typeof value === "object" && "m" in value) return line;
    fills[blank] = value;
  }
  const parts = { move: { m, a: fills }, spent: spentHoldPart(spent, now) };
  return saidLine(
    whole ? said("crewmateSpentMoveSentence", parts) : said("crewmateSpentMove", parts),
  );
}

/** Who asked a move, as its lines name them. */
export function whoAsked(by: "captain" | "firstmate"): string {
  return by === "captain" ? "the captain" : "the first mate";
}

export function noSwitchWaiting(handle: string): string {
  return `${handle} has no switch to another model still waiting.`;
}
