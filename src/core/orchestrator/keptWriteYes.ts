import { fixedHoldWords, softHoldWords } from "@shared/holds";
import { said, saidLine } from "@shared/i18n/said";
import { appTool } from "../axi/appToolWords";
import type { ApiRoute } from "../forge";
import type { WriteAskSent } from "./githubGateway";

/**
 * What the crewmate and the task's timeline hear of a kept write's soft
 * hold (`kept-write`, docs/delivery-rigor.md "The holds"; docs/forge.md,
 * "A write that asks"): a write where a project lives that the task keeps
 * for the captain's click, which a yes of the captain's that still stands
 * also passes when the crewmate names it as `github_write`'s allowance.
 * Whether it passes is the one check's answer (`cover`,
 * src/core/yeses/outsideYeses.ts).
 */

/** The answer to an allowance that names no yes standing on the task: nothing kept or sent. */
export function notStandingWords(allowance: string): string {
  // i18n-exempt: served to the crewmate as a tool answer
  return `Refused: nothing was kept or sent. ${allowance} is no yes that still stands on this task: a direction you are served counts only while its served heard is not false, a card only while it is on your Already allowed list, and standing only while the captain's standing override stands. Name one whose words cover this write, or leave allowance out and the write is kept for the captain's click. ${softHoldWords("kept-write", "crewmate", appTool("github_write"))}`;
}

/**
 * The answer to an allowance that names a yes the action gate kept, which
 * lets only the one call it stopped run, once (docs/action-gate.md, "The
 * captain's yes"): nothing kept or sent.
 */
export function gateYesWords(allowance: string): string {
  // i18n-exempt: served to the crewmate as a tool answer
  return `Refused: nothing was kept or sent. ${allowance} is the captain's yes to one call the action gate stopped, and it lets only that call run, once; it passes no other write. Name a yes whose words cover this write, or leave allowance out and the write asks the captain on the app's approval card.`;
}

/**
 * The answer to an integrations call that would have asked for a read or
 * write the crewmate's own tool makes at once
 * (`GithubGatewayService.ownCall`): the call to make, with the path as the
 * host takes it.
 */
export function ownCallWords(
  route: Pick<ApiRoute, "method" | "path" | "write">,
  hasBody: boolean,
): string {
  const tool = appTool(route.write ? "github_write" : "github_read");
  // i18n-exempt: served to the crewmate as a tool answer
  return `Not run, and no approval card was raised: ${tool} makes this call at once with no card. Call ${tool} with method ${route.method}, path ${route.path}${hasBody ? " and the same body" : ""}.`;
}

/** The answer to an integrations call whose path no host could take, with the refusal's own words. */
export function placeholderPathWords(refusal: string): string {
  // i18n-exempt: served to the crewmate as a tool answer
  return `Not run, and no approval card was raised: ${refusal}`;
}

/**
 * The answer to a write kept for the captain that names no reason: it
 * would ask on the app's approval card, which shows the crewmate's reason,
 * so nothing is kept or sent until a call gives one.
 */
export function noReasonWords(why: string): string {
  // i18n-exempt: served to the crewmate as a tool answer
  return `Not sent: ${why}. It asks on the app's approval card, which shows your reason, so call ${appTool("github_write")} again with reason saying what it does and why, for a captain who has forgotten the task, naming any choice of theirs it changes. Nothing was kept or sent.`;
}

/** What a kept write's answer adds when the call offered standing words the card cannot carry. */
export const STANDING_NOT_OFFERED =
  // i18n-exempt: served to the crewmate as a tool answer
  "The card offers no Yes, and make it standing for this write: a yes in words passes only a write this task would keep on its own project or through the github.com sign-in.";

/** The line a kept write's answer ends with when the allowance it named could not pass it. */
export function passedNothingWords(allowance: string): string {
  // i18n-exempt: served to the crewmate as a tool answer
  return `The allowance ${allowance} passed nothing: a named yes passes only a write this task would keep on its own project or through the github.com sign-in, never an unsafe data reader's write, one through an integration, or one to another project outside the github.com sign-in.`;
}

/** What the crewmate hears of a write sent once on the yes it named, by what came of it. */
export function sentOnYesWords(sent: WriteAskSent, yes: string): string {
  const id = sent.ask?.id ?? "";
  switch (sent.outcome.kind) {
    case "answered":
      // i18n-exempt: served to the crewmate as a tool answer
      return `Sent once on ${yes}, which still stands, with no card: kept on this task as ask ${id}, which is never sent again.\n${sent.answer ?? ""}`;
    case "unknown":
      // i18n-exempt: served to the crewmate as a tool answer
      return `Sent once on ${yes}, but what came of it is unknown (${sent.outcome.why}). Ask ${id} is never sent again: read ${sent.place} with ${appTool("github_read")} to learn whether it arrived, and never send it another way. ${fixedHoldWords("sent-once")}`;
    default:
      // i18n-exempt: served to the crewmate as a tool answer
      return `Not sent: ${"why" in sent.outcome ? sent.outcome.why : ""}. Ask ${id} named ${yes} and is closed; call ${appTool("github_write")} again if the write is still needed.`;
  }
}

/** The longest run of the captain's words a timeline line quotes. */
const WORDS_SHOWN = 120;

function shown(words: string): string {
  const flat = words.replace(/\s+/g, " ").trim();
  if (flat.length <= WORDS_SHOWN) return flat;
  const cut = flat.slice(0, WORDS_SHOWN - 1);
  // Cut at the last whole word, and drop the comma or stop it ended on.
  return `${cut.replace(/\s+\S*$/, "").replace(/[\s,;:.]+$/, "") || cut}…`;
}

/** The task's timeline line for a write sent on a yes, quoting the captain's words it named. */
export function sentOnYesLine(sent: WriteAskSent, words: string): ReturnType<typeof saidLine> {
  const fills = { call: sent.call, place: sent.place, words: shown(words) };
  switch (sent.outcome.kind) {
    case "answered":
      return saidLine(said("feedWriteSentOnWords", { ...fills, status: `${sent.outcome.status}` }));
    case "unknown":
      return saidLine(said("feedWriteUnknownOnWords", fills));
    default:
      return saidLine(
        said("feedWriteNotSentOnWords", {
          ...fills,
          why: "why" in sent.outcome ? sent.outcome.why : "",
        }),
      );
  }
}
