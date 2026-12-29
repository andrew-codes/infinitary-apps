import * as m from "./i18n/messages.generated.ts";

type AgoStep =
  | { name: "recordAgeJustNow" }
  | { name: "recordMoveMinutesAgo" | "recordMoveHoursAgo" | "recordAgeDays"; count: number };

/** How long ago `at` was, as the message that says it and its count. */
export function agoStep(at: number, now: number): AgoStep {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return { name: "recordAgeJustNow" };
  if (minutes < 60) return { name: "recordMoveMinutesAgo", count: minutes };
  const hours = Math.floor(minutes / 60);
  return hours < 48
    ? { name: "recordMoveHoursAgo", count: hours }
    : { name: "recordAgeDays", count: Math.floor(hours / 24) };
}

/**
 * How long ago `at` was, in the language shown now: "3 hours ago". It calls each message by its own
 * name, since a message looked up by a name held in a value brings the whole catalog into the
 * phone's Settings script.
 */
export function agoShown(at: number, now: number): string {
  const step = agoStep(at, now);
  switch (step.name) {
    case "recordAgeJustNow":
      return m.recordAgeJustNow();
    case "recordMoveMinutesAgo":
      return m.recordMoveMinutesAgo({ count: step.count });
    case "recordMoveHoursAgo":
      return m.recordMoveHoursAgo({ count: step.count });
    case "recordAgeDays":
      return m.recordAgeDays({ count: step.count });
  }
}
