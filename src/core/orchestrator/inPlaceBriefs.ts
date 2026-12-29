import { type FetchFailure, folderRefreshWords, type StatusFailure } from "@shared/folderRefresh";
import type { InPlaceFacts, InPlacePull } from "@shared/routingPolicy";
import { appTool } from "../axi/appToolWords";

/** The title of the task the host files for a folder a merge left behind (INF-549). */
export const FOLDER_REPAIR_TITLE = "Bring the folder up to date";

/** What the project itself can do when its folder moved (`saveFollowingFolder`): the crewmate's to ask, the first mate's to do. */
const followMoved = () =>
  // i18n-exempt: served to the repair's crewmate
  `When it moved, the project can follow it there with its open tasks and their working copies, so nobody has to move it back: on that card offer to use the folder at the exact place you found, beside moving it back. On that choice ${appTool("report")} it with needs_firstmate, naming the project and that full path, for the first mate to change the project's folder; Infinitary then reads the folder there and closes this task itself.`;

/** How the in-place brief's own sentence opens; a scripted stand-in tells it by this. */
export const IN_PLACE_OPENING = "You work in place";

/**
 * The brief of the task the host files when it could not bring a project's
 * folder up to date after a merge (INF-549, approved by the captain), or
 * when other work found the folder missing or behind (INF-572): every line
 * is filled from the facts on the record, modelled on INB-9's hand-written
 * brief without its delivery line. It names no delivery, no pull request and
 * no completion decision, because the task ships nothing. A missing folder's
 * brief has the crewmate find out why, from the folder above it, and clone
 * it again only when it was deleted. A project with no address gets briefs
 * that add no remote: a missing folder's has nothing to clone it from, and
 * any other asks only that its folder holds the merged version.
 */
export function renderFolderRepairBrief(
  facts: InPlaceFacts & {
    project: string;
    folder: string;
    /** Where the project lives, when it has an address. */
    origin?: string | null;
    /** The crewmate's working directory, when it is not the folder itself. */
    workdir?: string;
  },
): string {
  const branch = facts.branch ?? "the default branch";
  const reach = facts.reach ?? `origin's ${branch} as you fetch it`;
  const found = folderFoundBy(facts);
  const factLines = [
    "Facts:",
    `- Project: ${facts.project}`,
    `- Folder: ${facts.folder}`,
    `- Where the project lives: ${facts.origin || "nowhere; it is kept only on this computer"}`,
    `- Default branch: ${facts.branch ?? (facts.origin ? "not named by where the project lives" : "none named")}`,
    `- Merged version: ${facts.reach ?? "not known"}`,
    // i18n-exempt: served to the repair's crewmate
    ...(facts.origin
      ? [`- ${branch} where the project lives, as last read: ${facts.remote ?? "not read"}`]
      : []),
    `- Why it was not brought up to date: ${folderRefreshWords(facts.cause)}`,
    // i18n-exempt: served to the repair's crewmate
    ...(facts.fetch ? [`- How the fetch failed: ${fetchFailureWords(facts.fetch)}`] : []),
    // i18n-exempt: served to the repair's crewmate
    ...(facts.status
      ? [`- How reading the folder failed: ${statusFailureWords(facts.status)}`]
      : []),
  ];
  if (facts.cause === "missing") {
    const workdir = facts.workdir
      ? `${facts.workdir}, the nearest folder above the missing one that exists`
      : `${facts.folder}, the project's folder itself, which is there now`;
    // A project with no address has nowhere to clone it from and no remote
    // branch to be level with: the host closes this task once the folder is
    // back and clean on its branch (#1854, #1978).
    if (!facts.origin) {
      // i18n-exempt: served to the repair's crewmate
      return [
        `Goal: bring back the folder of ${facts.project} at ${facts.folder}: there again, checked out on the branch work goes into, with no uncommitted edits.`,
        "",
        `Infinitary filed this task itself. ${found}, the project's folder was not there: ${folderRefreshWords(facts.cause)}. Work that needs the folder cannot run until it is back.`,
        "",
        ...factLines,
        "",
        `${IN_PLACE_OPENING}: your working directory is ${workdir}, not a working copy of your own. This task has no branch, no pull request and no merge card, and it ships nothing.`,
        "Find out why the folder is missing first: whether it was deleted, moved or renamed elsewhere, or sits on a drive that is not connected.",
        `This project is kept only on this computer, so there is nothing to clone it from: never create, initialize or clone a folder at ${facts.folder}, and add no remote.`,
        "Change nothing and ask the captain on a card what to do, saying what you found, such as a drive to connect, a folder that moved, or a deleted folder to restore from a backup. Never move, rename or delete another folder.",
        followMoved(),
        "Once the folder is back, clean and on the branch work goes into, report what you found and why it was missing in a few sentences. Infinitary reads that branch from the project's working branch, or with none set, from the branch the folder has checked out; it sees the folder back and closes this task itself.",
      ].join("\n");
    }
    return [
      `Goal: bring back the folder of ${facts.project} at ${facts.folder}: there again, checked out on the branch work goes into, with no uncommitted edits, and level with where the project lives.`,
      "",
      `Infinitary filed this task itself. ${found}, the project's folder was not there: ${folderRefreshWords(facts.cause)}. Work that needs the folder cannot run until it is back.`,
      "",
      ...factLines,
      "",
      `${IN_PLACE_OPENING}: your working directory is ${workdir}, not a working copy of your own. This task has no branch, no pull request and no merge card, and it ships nothing.`,
      "Find out why the folder is missing first: whether it was deleted, moved or renamed elsewhere, sits on a drive that is not connected, or was kept only on this computer.",
      `Only if it was deleted, and the project has an address where it lives, clone it again from there into exactly ${facts.folder}. A fresh clone cannot bring back branches or edits that were only in the deleted folder: say so in your report.`,
      "In every other case change nothing and ask the captain on a card what to do. Never move, rename or delete another folder, and never clone into any other path.",
      followMoved(),
      `Once the folder is back, clean, on the branch work goes into and level with where the project lives, report what you did and why it was missing in a few sentences. Infinitary sees the folder back and closes this task itself; show a card only when you must ask the captain.`,
    ].join("\n");
  }
  // A project with no address keeps its work in the folder itself: to close
  // this task the host reads its working branch, or with none the branch the
  // folder has checked out, so the brief asks for no remote (#1854, #1978).
  if (!facts.branch && !facts.origin) {
    // i18n-exempt: served to the repair's crewmate
    return [
      `Goal: make sure the folder of ${facts.project} at ${facts.folder} holds the merged version: checked out on the branch work goes into, with no uncommitted edits, and at or past ${facts.reach ?? "the merged version"}.`,
      "",
      `Infinitary filed this task itself. ${found}, it could not bring the project's folder up to date: ${folderRefreshWords(facts.cause)}. This project is kept only on this computer, so its work merges in the folder itself and there is nothing to fetch.`,
      "",
      ...factLines,
      "",
      `${IN_PLACE_OPENING}: your working directory is this folder itself, not a working copy of your own. This task has no branch, no pull request and no merge card, and it ships nothing.`,
      "Read the folder first: its status, the branch it is on, its stashes, and whether that branch holds the merged version.",
      "Add no remote: a project kept only on this computer needs none. Infinitary reads the branch work goes into from the project's working branch, or with none set, from the branch the folder has checked out.",
      "Uncommitted edits are the captain's: set them aside safely, on a backup branch or a stash with a message naming this task, and report exactly what you set aside and where.",
      "Never do any of these without the captain's word on a card: discard or overwrite uncommitted edits or commits, switch the folder to another branch, add, change or remove a remote, push, or open a pull request. Setting edits aside on a backup branch or a stash is allowed.",
      "When the merged version is not on the folder's branch, or you cannot tell whether it is safe, ask the captain on a card before you change anything.",
      "Once the folder is clean, on its branch and at or past the merged version, report what you found in a few sentences. Infinitary sees the folder up to date and closes this task itself; show a card only when you must ask the captain.",
    ].join("\n");
  }
  // With no default branch read, the folder is up to date only once origin's
  // HEAD names one: the host reads it there to close this task, and the next
  // merge's update reads it there too (INF-583).
  const unnamed = facts.branch
    ? []
    : [
        ...(facts.cause !== "no-origin"
          ? []
          : [
              `The folder has no remote called origin: add it at ${facts.origin}, where the project lives. Rename or remove no other remote without the captain's word on a card.`,
            ]),
        "Infinitary reads the folder's default branch from origin's HEAD (refs/remotes/origin/HEAD), after every merge and to see that this task is done, and it read none this time. Make sure origin's HEAD names the default branch: `git remote set-head origin --auto` sets it from where the project lives, while a pull or fetch of one branch leaves it unset.",
      ];
  return [
    `Goal: bring the folder of ${facts.project} at ${facts.folder} up to date: checked out on the branch work goes into${facts.branch ? ` ${facts.branch}` : ""}, with no uncommitted edits, ${facts.branch ? "and " : ""}at or past ${reach}${facts.branch ? "" : ", and with origin's HEAD naming that branch"}.`,
    "",
    `Infinitary filed this task itself. ${found}, it could not bring the project's folder up to date: ${folderRefreshWords(facts.cause)}. It only ever fast-forwards a clean folder on the branch work goes into, so the rest is yours to judge.`,
    "",
    ...factLines,
    "",
    `${IN_PLACE_OPENING}: your working directory is this folder itself, not a working copy of your own. This task has no branch, no pull request and no merge card, and it ships nothing.`,
    `Read the folder first: its status, the branch it is on, its stashes, and how ${facts.branch ? `its ${facts.branch}` : "the branch work goes into"} compares with origin's.`,
    ...unnamed,
    `Judge whether it is safe to bring up to date. A clean folder on ${branch} only needs a fetch and a fast-forward.`,
    `Uncommitted edits or unpushed commits are the captain's: set them aside safely, on a backup branch or a stash with a message naming this task, then bring ${branch} up to date, and report exactly what you set aside and where.`,
    "Never do any of these without the captain's word on a card: discard or overwrite uncommitted edits or unpushed commits, switch the folder off the branch work goes into, push, or open a pull request. Setting edits aside on a backup branch or a stash is allowed.",
    "When something of the captain's would have to go, or you cannot tell whether it is safe, ask them on a card before you change anything.",
    "If you can tell, say what put the folder in that state.",
    `Once ${facts.branch ? `the folder is clean, on ${branch}` : "origin's HEAD names the default branch and the folder is clean, on that branch"} and at or past the merged version, report what you did in a few sentences. Infinitary sees the folder up to date and closes this task itself; show a card only when you must ask the captain.`,
  ].join("\n");
}

/**
 * How a folder's fetch failed, for the repair's crewmate (INF-14571): its
 * kind, and git's own line when it said one.
 */
export function fetchFailureWords(fetch: FetchFailure): string {
  // i18n-exempt: served to the repair's crewmate, in its brief and the update it is told
  const how = {
    timeout: "it ran past the app's time limit and was stopped",
    "ref-update":
      "git fetched but could not write the folder's copy of the branch, as when a lock file or another fetch holds it",
    transport:
      "git fetched nothing: it could not reach where the project lives, the sign-in was refused, the branch is not there, or the download broke",
    other: "git failed in another way",
  }[fetch.kind];
  return fetch.said ? `${how}; git said: ${fetch.said}` : how;
}

/** How git status failed on the folder, for the repair's crewmate (INF-14995). */
export function statusFailureWords(status: StatusFailure): string {
  // i18n-exempt: served to the repair's crewmate, in its brief and the update it is told
  return status.said
    ? `git status failed; git said: ${status.said}`
    : "git status failed and said nothing";
}

/** What found the folder, opening the repair brief's account (INF-572). */
function folderFoundBy(facts: InPlaceFacts): string {
  const who = facts.after ?? "a task";
  switch (facts.noticed) {
    case "start":
      return `When ${who} was starting on this computer`;
    case "branch-home":
      return `When ${who}'s branch was coming here from the computer it runs on`;
    case "land":
      return `When it was merging ${who} into the folder`;
    case "app-start":
      return "When the app started and read where the project lives";
    default:
      return facts.after ? `After it merged ${facts.after}` : "After a merge";
  }
}

/** The title of the task the host files for a pull request an abandoned task left open (INF-549). */
export const PULL_REPAIR_TITLE = "Close the pull request";

/**
 * The brief of the task the host files when a discarded, cancelled, failed
 * or superseded task's pull request could not be closed (INF-549's sibling,
 * approved by the captain: "a brief that says close the pull request or
 * report why not"). Filled from the facts on the record like the folder's,
 * and like it the task ships nothing: no delivery line, no pull request of
 * its own and no completion decision.
 */
export function renderPullRepairBrief(
  facts: InPlacePull & { project: string; folder: string },
): string {
  const { pull } = facts;
  const which = `${pull.label}${pull.url ? ` (${pull.url})` : ""}`;
  return [
    `Goal: close the pull request ${which} of ${facts.project} where the project lives, or report why it cannot be closed.`,
    "",
    `Infinitary filed this task itself. ${facts.after ? `It closed ${facts.after}` : "It closed a task"} without merging its work, and tried to close that task's pull request, but it could not, so the pull request is still open with nobody working on it.`,
    "",
    "Facts:",
    `- Project: ${facts.project}`,
    `- Pull request: ${pull.label}`,
    `- Link: ${pull.url ?? "not known"}`,
    `- Its branch where the project lives: ${pull.branch ?? "not known"}`,
    `- The task that opened it: ${facts.after ?? "not known"}`,
    `- What the project's host answered: ${pull.problem ?? "nothing"}`,
    "",
    `${IN_PLACE_OPENING}: your working directory is the project's folder, ${facts.folder}, not a working copy of your own. Leave the folder exactly as it is; this task needs nothing from it. This task has no branch, no pull request of its own and no merge card, and it ships nothing.`,
    `Read the pull request with ${appTool("github_read")} first. If it is already closed or merged, there is nothing to do.`,
    `If it is open, close it with ${appTool("github_write")}: on GitHub PATCH /repos/{owner}/{repo}/pulls/${pull.number} with {"state":"closed"}, on GitLab PUT /projects/{url-encoded path}/merge_requests/${pull.number} with {"state_event":"close"}. Then read it again to see it closed.`,
    "Never merge it, push, delete a branch, or open a pull request. Leave its branch where the project lives as it is.",
    "If you cannot close it, report why not in a few sentences: what the host answered, and what would let it close, such as a sign-in only the captain can give. Do not try another way in.",
    "Once it is closed, report what you did in a few sentences. Infinitary reads it closed and closes this task itself; show a card only when you must ask the captain.",
  ].join("\n");
}
