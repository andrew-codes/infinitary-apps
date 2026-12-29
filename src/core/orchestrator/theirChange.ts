import { type HeldAccount, pullIsTheirs } from "@shared/forgeAccounts";
import type { AuthorCarefulRecord, MergeReview, PullAuthor } from "@shared/mergeReview";
import type { TaskDelivery } from "../storage/taskRecords";
import { reviewCoversHead } from "./reviewCarry";

/**
 * Someone else's pull request a card is about (docs/delivery-rigor.md,
 * "Someone else's pull request"): the merge review it names, its author, and
 * how the author's Infinitary Careful record stands at the version on offer.
 * The record is display only: nothing here sets a care, passes a hold or
 * feeds a merge decision.
 */
export type TheirChange = {
  review: MergeReview;
  author: PullAuthor;
  /** The author's record and whether it covers the version on offer; absent when it carried none. */
  record?: { record: AuthorCarefulRecord; covers: boolean };
  /** The author's own Infinitary story; absent when the description held none. */
  story?: TheirStory;
};

/** The author's own story as a card draws it (`TheirStories.draw`). */
export type TheirStory = {
  handle: string;
  /** The kept story file (`MergeReview.authorStory`). */
  file: string;
  /** Whether it is about an earlier version than the one on offer. */
  earlier: boolean;
};

/**
 * The merge review a card is about: the one its merge effect names, else the
 * pull request the task selected as its current change (`checkTarget`).
 */
export function cardReviewOf(
  delivery: TaskDelivery | null | undefined,
  reviewId: string | undefined,
): MergeReview | undefined {
  if (!reviewId) return delivery?.checkTarget;
  return delivery?.checkTarget?.id === reviewId
    ? delivery.checkTarget
    : delivery?.mergeReviews?.find((entry) => entry.id === reviewId);
}

/**
 * Whether the author's record covers `offered`, under the rule the crew's own
 * reviews follow (`reviewCoversHead`): the version it names, or one whose
 * files are the same file for file (`reviewSameFilesAt`). The crew's own
 * carry and change readings belong to the crew's review, so they never stretch
 * the author's record.
 */
export function authorRecordCovers(
  delivery: TaskDelivery | null | undefined,
  record: AuthorCarefulRecord,
  offered: string,
): boolean {
  if (!delivery) return record.head === offered;
  const { reviewCarrySha: _carry, reviewChange: _change, ...rest } = delivery;
  return reviewCoversHead({ ...rest, reviewVerdict: "pass", reviewSha: record.head }, offered);
}

/**
 * Someone else's pull request the card is about, or undefined for the
 * captain's own and for one whose author the app cannot tell apart from the
 * captain's sign-ins (`pullIsTheirs`). `offered` is the version on offer,
 * the review's own when the delivery names none.
 */
export function theirChangeOf(
  delivery: TaskDelivery | null | undefined,
  reviewId: string | undefined,
  held: (host: string) => readonly HeldAccount[],
  offered?: string,
): TheirChange | undefined {
  const review = cardReviewOf(delivery, reviewId);
  const author = review?.author;
  if (!review || !author || !pullIsTheirs(author, review.host, held(review.host))) return undefined;
  const record = review.authorRecord;
  const version = offered ?? review.headSha;
  const story = storyOf(delivery, review);
  return {
    review,
    author,
    ...(record
      ? {
          record: {
            record,
            covers: authorRecordCovers(delivery, record, version),
          },
        }
      : {}),
    ...(story
      ? {
          story: {
            handle: author.handle,
            file: story.file,
            earlier: !authorRecordCovers(delivery, { head: story.head }, version),
          },
        }
      : {}),
  };
}

/**
 * The author's story a review carries. A review past the branch rules reads
 * no description, so it shows the one the newest ordinary review of the same
 * pull request read.
 */
function storyOf(
  delivery: TaskDelivery | null | undefined,
  review: MergeReview,
): MergeReview["authorStory"] {
  if (!review.skips) return review.authorStory;
  return (delivery?.mergeReviews ?? [])
    .filter((other) => !other.skips && samePull(other, review))
    .sort((a, b) => b.at - a.at)[0]?.authorStory;
}

/** Whether two reviews are of one pull request, whatever version each read. */
export function samePull(
  a: Pick<MergeReview, "host" | "owner" | "name" | "number">,
  b: Pick<MergeReview, "host" | "owner" | "name" | "number">,
): boolean {
  return a.host === b.host && a.owner === b.owner && a.name === b.name && a.number === b.number;
}

/** How the crew's own review stands at the version on offer, as the strip reads it. */
export type CrewReviewStanding = "none" | "covers" | "earlier" | "other";
/** How the author's record stands at the version on offer; `none` for the captain's own pull request. */
export type AuthorRecordStanding = "none" | "covers" | "earlier";

/**
 * What fills a fact strip's Review slot, first that holds (INF-16705's
 * plan): the crew's own review covering the version, or any verdict of the
 * crew's that is not a pass, since the crew's finding is never hidden; the
 * author's record covering it; the crew's pass at another version; the
 * author's record at an earlier version; the crew's review while it runs;
 * for someone else's pull request, "none recorded"; else nothing.
 */
export type ReviewSlot =
  | "crew"
  | "record"
  | "crew-earlier"
  | "record-earlier"
  | "open"
  | "none-recorded"
  | "empty";

export function reviewSlot(input: {
  crew: CrewReviewStanding;
  record: AuthorRecordStanding;
  open: boolean;
  theirs: boolean;
}): ReviewSlot {
  if (input.crew === "covers" || input.crew === "other") return "crew";
  if (input.theirs && input.record === "covers") return "record";
  if (input.crew === "earlier") return "crew-earlier";
  if (input.theirs && input.record === "earlier") return "record-earlier";
  if (input.open) return "open";
  return input.theirs ? "none-recorded" : "empty";
}
