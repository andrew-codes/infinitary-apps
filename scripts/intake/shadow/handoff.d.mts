import type { LabOff } from "../reproduce/lab.mjs";
import type { LabEntry } from "../reproduce/settle.mjs";
import type { Week } from "../reproduce/week.mjs";
import type { GitHubReader } from "./github.mjs";
import type { Idea } from "./idea.mjs";
export const DIGESTS_PER_FILE: number;
export type Labeled = { number: number; createdAt: string; labels: string[]; allLabels: string[]; comments: number; repositoryUrl?: string };
export type Digests = Map<number, { actAt: string; digest: Digest }>;
export type HandoffItem = { number: number; labels: string[]; actAt: string | null; file: string | null; reproducedAt?: string };
export type Lab = { off: LabOff; entries: LabEntry[]; now: number };
// biome-ignore lint/suspicious/noExplicitAny: a digest is the reader's JSON, checked by digest.mjs.
export type Digest = any;
export function readLabeled(gh: Pick<GitHubReader, "readAll">): Promise<Labeled[]>;
export function handoffFiles(labeled: Labeled[], digests: Digests, times: Map<number, string | null>, pulls: Map<number, number[] | "unknown">, lab?: Lab | null): { "index.json": { items: HandoffItem[]; lab?: { off: LabOff; week: Week } }; [file: string]: { items: Digest[] } };
export function replyTimes(gh: Pick<GitHubReader, "read" | "readAll">, labeled: Labeled[], digests: Digests): Promise<Map<number, string | null>>;
export function pullsNaming(gh: Pick<GitHubReader, "readAll">, labeled: Labeled[], times: Map<number, string | null>): Promise<Map<number, number[] | "unknown">>;
/** GitHub's draft for one issue: `reply` is null, with why in `reasons`, when it made none. */
// biome-ignore lint/suspicious/noExplicitAny: what the agents said is their JSON answer.
export type GitHubDraft = { reply: { body: string; disposition: string | null; noMark: boolean; offer: string | null } | null; reasons: string[]; idea?: Idea } & Record<string, any>;
// biome-ignore lint/suspicious/noExplicitAny: a decision is the gate's JSON record.
export function draftOf(decision: any): GitHubDraft;
export function readDigests(input: { source?: string; previous?: string }): Digests;
export function reproductions(entries: LabEntry[] | undefined): Map<number, LabEntry>;
export function readLab(dir: string | undefined, now?: number): Lab | null;
