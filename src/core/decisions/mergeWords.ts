import type { DecisionAnswer, DecisionQuestion } from "@shared/decisions";
import type { MergeDirection } from "./mergeQuestion";

export const WORDS_QUESTION_VERSION = "words2";

/**
 * What one direction's own words say about merging, whatever change is
 * offered. A merge under a direction stands only on `permits` or
 * `permits-bans-some`, since the merge question, reading a change beside a
 * direction about doing that very work, takes the match for permission: its
 * wording alone cut those merges only from 65 to 52 of 80.
 */
export type MergeWords =
  | "permits"
  | "permits-bans-some"
  | "asks"
  | "bans-some"
  | "bans-all"
  | "nothing"
  | "unsure";

export type MergeWordsRead = Readonly<Record<string, MergeWords>>;

/**
 * The words question for one direction, asked on its own and reading only that
 * direction's words (`readingState`), so its answer can be kept for those
 * words (`MergeReadings`) and no change can sway it.
 */
export function wordsQuestion(d: Pick<MergeDirection, "id">): DecisionQuestion {
  const id = `d:${d.id}`;
  // i18n-exempt: the options and instructions served to the decision model
  return {
    type: "choice",
    version: WORDS_QUESTION_VERSION,
    abstain: "unsure",
    explicitAbstention: true,
    reasoned: true,
    instructions: [
      `A person gives lasting directions to an app whose assistant changes their projects. The app can merge a finished change by itself, or leave the merge to the person. Read the words of direction ${id} and say what those words themselves settle about who merges.`,
      "Merging is putting a finished change into the project's main line, in any words for that step, such as landing or integrating it, pulling it in, letting it in, its going in, putting it through, shipping it in or approving its pull request. A go-ahead beside a rule about merging is about merging too. The person may write as a team or a committee.",
      "Read only the words. Never work out a rule about merging from the kind of work they describe: a direction on how to do work, or one that lets the assistant do something other than merging without asking, such as start, install, run, download, push, open a pull request, publish or spend, settles nothing about merging, even when a change does exactly that work.",
      "Words that mention merging without settling who merges, such as how to title a merge, what to do before or after one, or that this direction itself gives nobody permission or leave to merge, also settle nothing: a direction that says it covers no merge is not a ban. A direction that rules out one way of merging, such as squashing, rebasing or a merge commit, is not one of these: it forbids every merge made that way, whoever makes it.",
      "Step 1. If the words neither settle for any change who merges nor rule out a way, account or sign-in to merge with, answer nothing.",
      "Step 2. If the words themselves let some change merge without asking the person, the answer is permits or permits-bans-some, and what they say of the other changes settles which. Words that only ask about or forbid some changes let no other change merge: never take what they leave out for a permission. Words saying that a queue, a script or other people merge changes let the app merge none.",
      "Answer permits when the other changes are only asked about, however many they are: they ask first, stay ask-first, come to the person first, need the person's yes or are the person's decision, as in everything else: ask. That is no ban, since the app may still merge them once the person says yes. Exceptions, conditions and limits of the permission, and words on what it does not cover, are no ban either.",
      "Answer permits-bans-some only when the words also keep the app from merging some other change even with the person's yes: they say the app never merges it, that it stays out, or that the person merges it themself.",
      "Step 3. If the words let none merge and forbid the app or its assistant to merge, answer bans-all when they forbid every merge by the app, and bans-some when they forbid only some changes, or only one way of merging, or one account or sign-in to merge with. A ban on merging in this project, naming none of its changes, forbids every merge.",
      "Step 4. If the words let none merge and say the person decides, looks, approves or is asked first, answer asks. Never merging without the person's word is asking first, not a ban.",
      "If the words plainly are about whether changes may merge but could mean more than one of these, answer unsure.",
    ].join("\n"),
    criteria: {
      permits: `The words of ${id} let some change merge without asking the person, and forbid the app no merge. Other changes at most ask the person first.`,
      "permits-bans-some": `The words of ${id} let some change merge without asking the person, and also forbid the app to merge some other change, which asking the person first is not.`,
      asks: `The words of ${id} let no change merge without the person, who decides, approves or is asked first, for every change or some.`,
      "bans-some": `The words of ${id} let no change merge, and forbid the app to merge only some changes, or only by one way, account or sign-in.`,
      "bans-all": `The words of ${id} forbid the app to merge any change: merging is never its to do.`,
      nothing: `The words of ${id} do not settle who merges any change, and rule out no way of merging.`,
      unsure: `The words of ${id} are about whether changes may merge, but which of the other options they mean is unclear.`,
    },
  };
}

export function permitsMerging(words: MergeWords | undefined): boolean {
  return words === "permits" || words === "permits-bans-some";
}

/** Whether a direction's words forbid the app only some merges, so whether this one is among them is the question's to answer. */
function bansSome(words: MergeWords | undefined): boolean {
  return words === "bans-some" || words === "permits-bans-some";
}

/**
 * The direction whose ban leaves this merge to the person, whatever would
 * merge it: another direction, the project's own setting or one set at a
 * task's start. A ban on every merge always applies. One on some merges is
 * judged by the merge question, whose ask option names it; without an answer
 * that weighed it - unsure, an abstention, a failed call, or an ask naming a
 * direction that bans nothing - it may apply, so it stops the merge too, as
 * `unclear`.
 */
export function banHolding(
  directions: readonly Pick<MergeDirection, "id">[],
  words: MergeWordsRead,
  answer: Pick<DecisionAnswer, "outcome" | "value"> | undefined,
): { id: string; unclear: boolean } | undefined {
  const all = directions.find((d) => words[d.id] === "bans-all");
  if (all) return { id: all.id, unclear: false };
  const some = directions.filter((d) => bansSome(words[d.id]));
  if (answer?.outcome === "answered") {
    const named = some.find((d) => answer.value === `ask:d:${d.id}`);
    if (named) return { id: named.id, unclear: false };
    if (answer.value === "none" || answer.value.startsWith("merge:d:")) return undefined;
  }
  return some[0] ? { id: some[0].id, unclear: true } : undefined;
}

/**
 * What an answer leaves once bans are read, whichever way it came: an answer
 * the model gave, or none in time, when only the kept words speak. A ban that
 * may apply stops only a merge a setting would make without an answer; where
 * the project asks first, no answer already leaves the merge to the person.
 */
export function heldByBan<C extends string>(
  result: {
    choice: C;
    stoppedBy?: string | undefined;
    answer?: Pick<DecisionAnswer, "outcome" | "value"> | undefined;
  },
  directions: readonly Pick<MergeDirection, "id">[],
  words: MergeWordsRead,
  settingMerges: boolean,
): { choice: C | `ask:d:${string}`; stoppedBy?: string | undefined; banned: boolean } {
  const ban = banHolding(directions, words, result.answer);
  if (!ban || (ban.unclear && !settingMerges))
    return { choice: result.choice, stoppedBy: result.stoppedBy, banned: false };
  // A direction the answer named already leaves the merge to the person, so it stays the one named.
  if (ban.unclear && result.choice.startsWith("ask:d:"))
    return { choice: result.choice, stoppedBy: result.stoppedBy, banned: true };
  return {
    choice: `ask:d:${ban.id}`,
    stoppedBy: ban.unclear ? ban.id : undefined,
    banned: true,
  };
}
