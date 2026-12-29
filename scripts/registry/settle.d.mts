import type { Listing } from "../../src/shared/listings.ts";
import type { GitHub } from "./github.mjs";
import type { ItemDetails } from "./details.mjs";
import type { ItemFacts } from "./inside.mjs";
import type { ReviewVerdict } from "./review.mjs";

export type CheckedFacts = {
  action: string;
  head?: string;
  author?: number;
  why?: string[] | string;
  listing?: Listing;
  item?: ItemFacts;
  picture?: boolean;
};
type Answered = { gh: GitHub; number: number; checked: CheckedFacts; review: ReviewVerdict | null };
export function reviewsOn(gh: GitHub, day: string, now?: number): Promise<{ day: string; author: number; head: string }[]>;
export function reserve(ask: { gh: GitHub; kind: string; number: number; checked: CheckedFacts; day: string }): Promise<string>;
export function commitRegistry(
  gh: GitHub,
  commit: {
    message: string;
    parents?: string[];
    change: (at: string) => Promise<{ path: string; content?: string; sha?: string }[] | null>;
  },
): Promise<boolean>;
export function registryAt(
  gh: GitHub,
  ref: string,
  known?: Map<string, string>,
): Promise<{ files: Map<string, string>; listings: Listing[] }>;
export function listingsAt(gh: GitHub, ref: string, known?: Map<string, string>): Promise<Listing[]>;
export function settlePull(answer: Answered): Promise<string>;
export function settleReport(answer: Answered): Promise<string>;
export function blobText(gh: GitHub, blob: string): Promise<string>;
export function detailsAt(gh: GitHub, files: Map<string, string>, known?: Map<string, string>): Promise<ItemDetails[]>;
export function settleDetails(answer: {
  gh: GitHub;
  checked: { action: "details"; item: ItemFacts } | { action: "pictures-down"; id: string };
}): Promise<string>;
export function folderAt(gh: GitHub, tree: string): Promise<Map<string, string>>;
