import type { DroppedWork } from "./droppedWork";

/** Why a change was left out, in words its crewmate reads. */
export const LEFT_OUT_WORDS = {
  moved:
    "its pushed branch is no longer at the approved version, so the batch could not carry what was approved",
  conflict: "it no longer combines with the branch work goes into as it is now",
  unrelated:
    "its branch has no history in common with the branch this project's work goes into; rebuild it on that branch as it is now and show a new version",
  ahead: (title: string) =>
    `it combines with the branch work goes into but clashes with "${title}", an approved change ahead of it in the batch that is not merged yet`,
  nothing: "it changes nothing on the branch work goes into as it is now",
  fixClash: (held: string) =>
    `it is the held batch's fix, built on its version ${held}, and what it changes no longer combines with the batch as it is now; change the fix on a branch that still builds on ${held}, the version this repair stays measured from, or leave the batch to a new repair built on its current version`,
  fixBaseLost: (held: string) =>
    `it is the held batch's fix, built on its version ${held}, and its pushed branch no longer builds on that version, so the batch would carry work that was not approved with it; build the fix again on ${held}, the version this repair stays measured from, or leave the batch to a new repair built on its current version`,
  fixBaseUnread: (held: string) =>
    `it is the held batch's fix, and the batch's version ${held} it may be built on can no longer be read, so the batch could carry work that was not approved with it; this repair is measured from that version alone, so once it can be read here again push a new version of the fix on it and approve that version, or leave the batch to a new repair built on its current version`,
  stacked: (base: string) =>
    `it builds on ${base}, whose work is not merged or ahead of it in the batch, so the batch would carry work that was not approved with it`,
  baseClosed: (head: string) =>
    `it builds on ${head}, the approved version of a change that closed without merging, so the batch would carry that change's work that never merged; rebuild your branch on the branch work goes into without that work`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  fixEarlierWork: (held: string) =>
    `it is a held batch's fix, built on that batch's version ${held}, and what an earlier version of this same change already had there cannot be told apart, so the batch would leave files of this change out; bring the whole change again from a new task, built on the branch work goes into and on no version of that batch, since each may still hold those files`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  earlierWork: (head: string) =>
    `it was rebuilt on ${head}, and what an earlier version of this same change already had there cannot be told apart, so the batch would leave files of this change out; rebuild your branch with all of its own work, without that version, and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  departedWork: (head: string) =>
    `its branch also holds ${head}, a version of a batch that carried a change no longer approved as it was there, so the batch would carry work that was not approved with it; rebuild your branch with only its own work, without that version, and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  unknownWork: (head: string) =>
    `its branch holds ${head}, a version of a batch, and whose work that version holds cannot be told here, so the batch could leave files of this change out or carry work that was not approved with it; rebuild your branch with only its own work, without that version, and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  parentDropped: ({ version, files }: DroppedWork, approved: string) =>
    `its branch still holds ${version}, an earlier version of the change it was built on, and brings back work that ${approved}, that change's approved version, no longer has, in ${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}; rebuild your branch with only its own work, without that version, add whatever of that work your change still needs as its own, and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  batchChanged: (head: string) =>
    `it was rebuilt on ${head}, the changes it was built on are no longer all ahead of it at their versions, and what it changes since that version no longer combines with the batch as it is now; rebuild your branch on the batch's version as it is now and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  batchLost: (head: string) =>
    `it was declared rebuilt on ${head} and its pushed branch does not build on that version; rebuild your branch on the batch's version as it is now and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  batchClash: (head: string) =>
    `it was rebuilt on ${head} and what it changes since that version no longer combines with the batch as it is now; rebuild your branch on the batch's version as it is now and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  outsideNoMergeCommit:
    "it is an outside pull request, which a batch carries only as a merge commit, and the project no longer allows merge commits; the captain's kept approval merges it alone, so nothing is needed from you",
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  clashesBatch:
    "it no longer combines with the changes of the open batch ahead of it, which are not merged yet",
  // i18n-exempt: a left-out reason belongs to the crewmate’s rebuild instruction
  rebuildUnverified:
    "the open batch changed and the earlier rebuild instruction no longer applies; read the current batch and verify the published branch and its base before requesting a new version",
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  aheadInLine: (title: string) =>
    `it clashes with "${title}", an approved change that goes ahead of it in the next batch`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  batchMerged: (head: string) =>
    `it clashed with a batch that has since merged, and waits for its version rebuilt on that batch's version ${head}, which goes in the next batch`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  rebuildOverdue: (head: string) =>
    `it clashed with a batch that has since merged, before a version of it rebuilt on that batch's version ${head} arrived`,
  // i18n-exempt: served to the crewmate as a left-out reason
  baseUntold: (head: string) =>
    `it does not build on ${head}, the approved version of the change it was built on that merged, and no commit on the branch work goes into, as it is now, reads as the one that merged that change, so the batch cannot tell your branch's own work from that change's, and bringing your branch up to date would not change that; bring only your branch's own commits onto ${head} and show a new version`,
  behindBase: (head: string) =>
    `it does not build on ${head}, the approved version of the change it was built on that the batch carries or merged, so the batch would carry that change's earlier work that was not approved with it; bring your branch onto ${head} and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  stackMerged: (old: string, branch: string, landed: string) =>
    `the parent merged separately at ${landed}; fetch ${branch} and bring only the commits after ${old} onto the fetched branch work goes into, then check and push the rebuilt change`,
  // i18n-exempt: served to the crewmate as a left-out reason
  baseUnread: (head: string) =>
    `it does not build on ${head}, the approved version of the change it was built on that merged, the commit that merged that change cannot be read here, and no commit your branch holds of the branch work goes into holds that version, so the batch cannot tell your branch's own work from that change's; bring only your branch's own commits onto the branch work goes into as it is now, or your branch onto ${head}, and show a new version`,
} as const;
