import { createHash } from "node:crypto";
import { WATCH_REST_MS, type WatchConsent, watchBurst } from "../integrations/answerWatch";
import type { ScheduleRecord, ScheduleSpec } from "../storage/scheduleStore";
import type { WatchGate } from "./watchGate";

/**
 * The Scheduler's side of a watch (docs/automation.md, "Watches"): whose
 * yes a rule's read rests on when it is saved, and whether a turned-on
 * watch may look on this tick.
 */

/** A watch as the Scheduler finds it: the sign-in it reads through and its read's rule now. */
export type ListenedWatch = {
  signIn: string;
  consent: (filter: Record<string, string> | undefined) => WatchConsent;
};

/** The filter fields that say how a watch tells, not what it reads. */
const TELLING = new Set(["tell", "burst"]);

/**
 * The read a watch's rule names, as the hash its yes is kept under: the
 * integration, the event and every filter field but how it tells, so a yes
 * given for one read never covers another.
 */
export function watchReadKey(spec: ScheduleSpec): string | undefined {
  if (spec.kind !== "event") return undefined;
  const read = Object.entries(spec.filter ?? {})
    .filter(([name]) => !TELLING.has(name))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256")
    .update(JSON.stringify([spec.integration, spec.event, read]))
    .digest("hex")
    .slice(0, 32);
}

/** Who saves a watch: the captain in Settings, the first mate, or a hold or put-off it files. */
export type WatchSaver = "captain" | "firstmate" | "linked";

/**
 * What a save of a watch takes from its read's rule now: refused when the
 * read is off, refused for a hold or put-off, which no Turn on reviews, when
 * the read asks, a draft when the first mate saves a read that asks, and the
 * captain's yes kept when the captain saves it.
 */
export function watchSave(
  watch: ListenedWatch | undefined,
  spec: ScheduleSpec,
  saver: WatchSaver,
): { refused?: string; draft?: true; readYes?: string } {
  if (!watch || spec.kind !== "event") return {};
  const consent = watch.consent(spec.filter);
  if (typeof consent === "object") return { refused: consent.off };
  if (saver === "captain") return { readYes: watchReadKey(spec) as string };
  if (consent === "allowed") return {};
  if (saver === "linked")
    return {
      // i18n-exempt: served to the first mate in English
      refused:
        "This read asks the captain before it runs, so a wait cannot watch it. Save an Automation rule instead, which the captain turns on in Settings, Automation, or ask the captain to set the read to Always allowed.",
    };
  return { draft: true };
}

/**
 * Why a turned-on watch does not look now: `quiet` while it waits after a
 * run, for its host's time or for room among its sign-in's looks, which
 * changes nothing; or words for a failed look when its read is off or asks
 * with no Turn on for it, so the rule shows as failing in time.
 */
export function watchHeld(
  record: ScheduleRecord,
  watch: ListenedWatch,
  gate: WatchGate,
  lastRun: number | undefined,
  now: number,
): "quiet" | { failed: string } | undefined {
  const spec = record.spec;
  if (spec.kind !== "event") return undefined;
  if (
    watchBurst(spec.filter) === "wait-15" &&
    lastRun !== undefined &&
    now - lastRun < WATCH_REST_MS
  )
    return "quiet";
  if (gate.held(watch.signIn, record.id, now)) return "quiet";
  const consent = watch.consent(spec.filter);
  if (typeof consent === "object") return { failed: consent.off };
  if (consent === "asks" && record.readYes !== watchReadKey(spec))
    return {
      // i18n-exempt: served to the first mate in English; Settings shows it as the rule's newest answer
      failed:
        "This read now asks before it runs, and the rule was not turned on for it in Settings, so it did not look. Save the rule in Settings, Automation to turn it on for this read.",
    };
  return undefined;
}
