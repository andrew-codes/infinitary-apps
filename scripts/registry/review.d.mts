import type { Listing } from "../../src/shared/listings.ts";
import type { Picture } from "./rules.mjs";

export const REVIEWER: { readonly model: string; readonly tools: readonly string[] };
export const READINGS: Record<"harm" | "match", readonly string[]>;
export type Submission = { listing: Listing; files: { path: string; text: string }[]; pictures?: Picture[]; report?: string };
export type Content = ({ type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: string; data: string } })[];
export type Reading = { answer?: unknown; error?: string; refused?: string[]; limited?: boolean; flagged?: boolean; tokens?: unknown };
export type ReviewVerdict = { result: string; reason: string };
export function systemPrompt(reading: string): string;
export function submissionContent(input: Submission, mark?: string): Content;
export function streamed(stdout: string): { result: string; changed: boolean };
export function review(input: Submission, ask: (reading: string, content: Content) => Promise<Reading>): Promise<ReviewVerdict>;
export function claudeAsk(options: {
  claude: string;
  cwd: string;
  home: string;
  token?: string;
  usage?: (reading: string, read: Reading) => void;
}): (reading: string, content: Content) => Promise<Reading>;
