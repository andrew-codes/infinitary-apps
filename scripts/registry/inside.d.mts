export type PreviewFacts = { path: string; sha256: string; bytes: number; width: number; height: number };
export type ItemFacts = {
  id: string;
  /** The version these were read at; they say nothing about another. */
  commit: string;
  skills: number;
  cardParts: number;
  panels: number;
  /** A panel's alone: its previews, by path in its folder. */
  pictures?: PreviewFacts[];
};
type Files = readonly { path: string; bytes: Buffer }[];
export const PREVIEWS: readonly string[];
export const PREVIEW_WIDTH: number;
export const PREVIEW_BYTES_CAP: number;
export function previewRefusal(bytes: Buffer): string | null;
export function previewRefusals(files: Files): string[];
export function itemFacts(item: { id: string; kind: "panel" | "runbook"; commit: string; files: Files }): ItemFacts;
