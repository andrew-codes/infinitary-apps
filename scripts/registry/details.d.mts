import type { Listing } from "../../src/shared/listings.ts";
import type { ItemFacts } from "./inside.mjs";

/** `takenDown` holds the SHA-256 of each picture a maintainer took down, which is never listed again. */
export type ItemDetails = ItemFacts & { takenDown?: string[] };
export const DETAILS_PATH: string;
export function readDetails(text: string | undefined): ItemDetails[];
export function detailsText(items: readonly ItemDetails[]): string;
export function withItem(items: readonly ItemDetails[], item: ItemFacts): ItemDetails[];
export function withoutPictures(items: readonly ItemDetails[], id: string): ItemDetails[] | null;
export function withoutDetails(listings: readonly Listing[], items: readonly ItemDetails[]): string[];
