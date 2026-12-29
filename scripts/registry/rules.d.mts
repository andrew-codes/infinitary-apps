import type { Listing } from "../../src/shared/listings.ts";

export const REGISTRY_BRANCH: string;
export const INDEX_PATH: string;
export const INDEX_NOTICE_BYTES: number;
export const AGREEMENT_STATUS: string;
export const NEEDS_MAINTAINER: string;
export const REVIEWS_PER_AUTHOR: number;
export const REVIEWS_PER_DAY: number;
export const LISTING_BYTES_CAP: number;
export const REVIEW_CHARS_CAP: number;
export const FAILED_REVIEWS: number;
export const MARK: string;
export type Review = { day: string; author: number; head: string };
export type Verdict = { head: string; result: string };
export type CommentRecord = { reviews: Review[]; verdicts: Verdict[] };
export function isListingId(id: string): boolean;
export function listingPath(id: string): string;
export function quoted(words: unknown): string;
export function changedListing(
  files: readonly { filename: string; status: string }[],
): { id: string; path: string } | { refusal: string };
export function changeRefusals(change: { id: string; listing: Listing; before: Listing | null; author: string }): string[];
export type Picture = { path: string; type: string; data: string };
export function readFiles(
  files: readonly { path: string; bytes: Buffer }[],
): { why: string } | { files: { path: string; text: string }[]; pictures: Picture[] };
export function reviewRoom(
  reviews: readonly Review[],
  asked: { author: number; day: string },
): { ok: true } | { ok: false; why: string };
export function indexText(listings: readonly Listing[]): string;
export function blobId(text: string): string;
export function inPages<T>(all: readonly T[], size: number): T[][];
export function listingText(listing: Listing): string;
export function replaceListing(listings: readonly Listing[], listing: Listing): Listing[];
export function isRegistryComment(comment: { user?: { login?: string } | null; body?: string | null }): boolean;
export function readRecord(body: string | null | undefined): CommentRecord;
export function latestVerdict(record: CommentRecord, head: string): string | undefined;
export function reviewVerdict(record: CommentRecord, head: string): string | undefined;
export function recordVerdict(record: CommentRecord, head: string, result: string): void;
export function commentBody(record: CommentRecord, words: string): string;
export function reportedId(body: string | null | undefined): string | null;
export function reportedVersion(body: string | null | undefined): string | null;
export const PICTURE_REASON: string;
export function reportsPicture(body: string | null | undefined): boolean;
