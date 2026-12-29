import type { MergeAuthorization } from "../storage/taskRecords";

export type MergeIssuer = MergeAuthorization["issuer"];

// i18n-exempt: repair guidance served to the first mate and crewmate
export const NEW_MERGE_OFFER =
  "A new commit needs a new merge offer and a new decision once its checks pass.";

export function offerHead(approval: MergeAuthorization | undefined): string | undefined {
  return (
    approval?.questionHead ?? (approval?.issuer === "direction" ? approval.approvedHead : undefined)
  );
}

/** The version a kept approval's directions are read at; none for one a person gave by their own click. */
export function askedHead(approval: MergeAuthorization): string | undefined {
  return offerHead(approval) ?? (approval.issuer === "captain" ? undefined : approval.approvedHead);
}

/** A saved wake from before issuer recording cannot attest to a captain click. */
export function mergeApprover(issuer: MergeIssuer | undefined): string {
  // i18n-exempt: English issuer names for model messages and the English text of saved merge events
  return issuer === "direction"
    ? "the app under a standing direction"
    : issuer === "autonomy"
      ? "the app"
      : issuer === "captain"
        ? "the captain"
        : "the recorded approver";
}

export function approvalOwner(issuer: MergeIssuer | undefined, capital = false): string {
  const owner = issuer ? `${mergeApprover(issuer)}'s` : "the";
  return capital ? `T${owner.slice(1)}` : owner;
}
