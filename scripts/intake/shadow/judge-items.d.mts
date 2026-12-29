import type { Json } from "./gate.mjs";
export const ISSUES_PER_JUDGE: number;
export function issuesToJudge(input: { digest: Json; drafts: Json; verdicts: Json; releases: Json[]; strategyFile: string }): Json[][];
