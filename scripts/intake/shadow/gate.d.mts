import type { GitHubReader } from "./github.mjs";
import type { Idea } from "./idea.mjs";
// biome-ignore lint/suspicious/noExplicitAny: drafts, digests and verdicts are the agents' JSON answers.
export type Json = any;
export type Meta = { kind: "issue" | "pull"; state: string; author: string; labels?: string[]; createdAt: string; comments: { bot: boolean; canWrite: boolean; crewReply?: boolean; createdAt: string }[]; openPulls?: number[] };
export type Action = { post: boolean; label: string | null };
export const ANSWERS: string[];
export const JUDGES: number;
export const AWAITS_JUDGE: string;
export function mayReply(reply: { reading?: string; disposition: string | null }): boolean;
export function hasCrewReply(meta: Meta): boolean;
export function newestCrewReply(meta: Meta): number;
export function hashOf(body: string): string;
export function actionFor(input: { decision: Json; digest?: Json; meta?: Meta | null; finished: boolean }): Action;
export function owesReply(meta: Meta): boolean;
export function newestOutsideAct(meta: Meta): string;
export function decide(input: {
  draft: Json;
  digest?: Json;
  judged?: Json[];
  verdict?: Json;
  meta?: Meta | null;
  releases: Json[];
  strategyFile: string;
  pagePath?: string;
}): { decision: string; reasons: string[]; disposition?: string | null; countsHigh?: boolean; idea?: Idea };
export function gateBatch(input: {
  batch: number[];
  digest: Json;
  drafts: Json;
  answers: Json;
  verdicts: Json;
  metas: Record<number, Meta | null>;
  releases: Json[];
  strategyFile: string;
  pagePath?: string;
}): Json[];
export function openPullsNaming(gh: Pick<GitHubReader, "readAll">, issue: { number: number; repositoryUrl?: string }): Promise<number[]>;
// biome-ignore lint/suspicious/noExplicitAny: the reader is gitHubReader's.
export function readMetas(gh: any, numbers: number[], options?: { pulls?: boolean }): Promise<Record<number, Meta | null>>;
