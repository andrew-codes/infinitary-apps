import type { GitHubReader } from "../shadow/github.mjs";
import type { LabEntry } from "./settle.mjs";
/** Why the lab's workflow is off, or null while it runs. */
export type LabOff = "paused" | "idle" | null;
export const LAB: string;
export const LAB_WORKFLOW: string;
export function labState(gh: Pick<GitHubReader, "read" | "readAll">): Promise<{ off: LabOff; artifact: number | null }>;
export function hasNews(input: {
  index: { items: { number: number; reproducedAt?: string }[]; lab?: { off: LabOff } } | null;
  entries: LabEntry[];
  off: LabOff;
}): boolean;
