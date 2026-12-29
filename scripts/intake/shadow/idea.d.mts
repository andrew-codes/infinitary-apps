import type { checkDraft } from "../draft-check.mjs";
export type Readings = { vision: "aligned" | "misaligned"; priority: "high" | "normal"; recommendation: "start" | "welcome" | "consider rejecting" };
export type Idea = Partial<Readings> & {
  misaligned: number | null;
  core: number | null;
  happened: number | null;
  reason: string | null;
  replies: Record<string, string | null>;
  problems: string[];
};
export function readingsOf(numbers?: { misaligned?: number; core?: number; happened?: number }): Readings | null;
export function ideaOf(input: {
  // biome-ignore lint/suspicious/noExplicitAny: a draft is the drafter's JSON answer.
  draft: any;
  reading: string;
  check: Omit<Parameters<typeof checkDraft>[0], "draft">;
}): Idea | null;
