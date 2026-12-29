import type { StoreValue } from "@infinitary/contracts";

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] as const;

export function asWeek(value: StoreValue | undefined): Record<string, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([day, meal]) => [day, String(meal)]));
}
