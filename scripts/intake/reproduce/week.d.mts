import type { LabEntry } from "./settle.mjs";
export type Week = { started: number; reproduced: number; limited: number };
export function weekOf(entries: Pick<LabEntry, "startedAt" | "status">[], now: number): Week;
export function weekLine(week: Week): string;
