import type { Card } from "@shared/cards";
import { expect, it } from "vitest";
import { type CardSearchState, cardSearchRows } from "./cardSearchRows";

/**
 * SCR-2865's acceptance check for SCR-2872 (looser card search): the
 * captain's ask to "bring up precisely that card even when I don't write the
 * title exactly the same as the crew wrote it". The planning lab ran 32 asks
 * over 47 real open card titles; these cards stand in for them with this
 * repository's public commit subjects in the crew's three styles (type(scope)
 * subjects, "Review of ...?" questions, plain decisions), each beside a task
 * title in plain words, and the asks are of the lab's kinds, typed as the lab
 * typed them: the title's own words, the task's words, word forms, a
 * paraphrase, an abbreviation, a pull request number, a task key, and two
 * cards that both fit.
 */
const STACK: readonly (readonly [key: string, title: string, task: string])[] = [
  [
    "INF-16101",
    "Review of the Android secret approvals from the phone?",
    "Approve secret uses from Android",
  ],
  [
    "INF-16102",
    "fix(accounts): show a provider's refusal of a custom model check with its reason",
    "Custom model check refusal reason",
  ],
  [
    "INF-16103",
    "Merge: let an organization allow only some MCP servers",
    "Organization MCP server allow list",
  ],
  [
    "INF-16104",
    "fix(cards): judge a Windows drive-letter picture path as a path, never a URL",
    "Windows picture paths read as URLs",
  ],
  [
    "INF-16105",
    "Which Russian wording for the messages main added?",
    "Russian translations for new messages",
  ],
  [
    "INF-16106",
    "fix(google): look at Gmail every five minutes and wait per service on a rate limit",
    "Gmail rate limit",
  ],
  ["INF-16107", "Run focused tests for a declared conflict repair?", "Gate for conflict repairs"],
  [
    "INF-16108",
    "feat(cards): switch the card stack to an inbox-style list and back",
    "Inbox list view for the stack",
  ],
  [
    "INF-16109",
    "fix(browser): take Linux pictures without bringing Chrome's window onto the screen",
    "Linux browser screenshots steal focus",
  ],
  [
    "INF-16110",
    "chore(android): publish Android builds to Google Play's test tracks",
    "Android release to Google Play",
  ],
  [
    "INF-16111",
    "feat(devices): hear every kept first mate's cards on a computer",
    "Cards from every first mate",
  ],
  ["INF-16112", "Which iPad keyboard shortcuts ship first?", "iPad hardware keyboard"],
  [
    "INF-16113",
    "fix(phone): keep the first mate where it was dragged when a card closes",
    "First mate jumps back after a drag",
  ],
  [
    "INF-16114",
    "feat(antigravity): use the program's existing sign-in at setup",
    "Antigravity sign-in reuse",
  ],
  [
    "INF-16115",
    "Review of the loudspeaker routing on iPhone calls?",
    "Call audio through the loudspeaker",
  ],
  [
    "INF-16116",
    "fix(usage): count the cost limit's recent tasks in the record process",
    "Enterprise cost limit counts",
  ],
  ["INF-16117", "Approve the Play Store data safety answers?", "Play Store data safety form"],
  [
    "INF-16118",
    "fix(cards): finish the cut-off sentence on the card offering tasks from issues",
    "Cut-off sentence on issue cards",
  ],
  [
    "INF-16119",
    "test(phone): start the simulator's Face ID interface before each part",
    "Phone journeys flaking on Face ID",
  ],
  ["INF-16120", "Which Czech wording for pull request 519?", "Czech translation pull request"],
  ["INF-16121", "Review of the Umami backup restore?", "Back up Umami analytics"],
  [
    "INF-16122",
    "fix(firstmate): start a new conversation when a move crosses backends",
    "New conversation across backends",
  ],
  ["INF-16123", "Turn on the GitHub permission for workflow writes?", "GitHub workflow permission"],
  ["INF-16124", "feat(cards): copy selected words with the pointer", "Copy words with the mouse"],
  ["INF-16125", "Show a Copy block nudge when a command is drafted?", "Nudge toward Copy blocks"],
  [
    "INF-16126",
    "fix(cards): keep a merge card's foot state whole beside a long reference",
    "Merge card foot clipped",
  ],
  ["INF-16127", "Review of PR 1309: the alpha signing step?", "Alpha signing"],
  [
    "INF-16128",
    "feat(update): AppImage and Homebrew copies follow the home's version",
    "Linux package updates",
  ],
  ["INF-16129", "Rewrite the card rules for authors?", "Card rules rewrite"],
  [
    "INF-16130",
    "fix(policy): ask reg again after a Windows policy read times out",
    "Windows policy read timeout",
  ],
  [
    "INF-16131",
    "Bending round corners on the crew animation: which radius?",
    "Rounded corners for the crew animation",
  ],
  [
    "INF-16132",
    "fix(presence): end a missed screen wake at the next touch or unlock",
    "Mac mini unlock wake",
  ],
  ["INF-16133", "Measure the shadow reviewer's agreement?", "Shadow agreement"],
  ["INF-16134", "Refuse a step card that names no command?", "Step card refusals"],
  [
    "INF-16135",
    "Subscription tabs per computer in Settings?",
    "Subscription tab for each computer",
  ],
  ["INF-16136", "Review of the frame route for panel pages?", "Panel frame route"],
  ["INF-16137", "fix(git): drop git notes before a stash", "Git notes and stash"],
  ["INF-16138", "Let the runtime skip Opus for quick checks?", "Skip Opus on quick checks"],
  ["INF-16139", "Point outside intake at the new issue forms?", "Intake pointer"],
  ["INF-16140", "Rotate the outside intake token?", "Intake token rotation"],
  ["INF-16141", "Open the last card when the overlay opens?", "Overlay opens last card"],
  ["INF-16142", "Which locked keyring message on Linux?", "Locked keyring on Linux"],
  [
    "INF-16143",
    "fix(secrets): say the keyring is locked before asking for a key",
    "Keyring locked message",
  ],
  ["INF-16144", "Activity lines in the captain's language?", "Language for activity lines"],
  ["INF-16145", "feat(i18n): write activity lines in each language", "Activity line translations"],
  ["INF-16146", "Sign-ins for the replay set?", "Replay sign-ins"],
  ["INF-16147", "chore(tests): refresh test-times weights from main", "Test weights refresh"],
  ["INF-16148", "Which key opens a new window?", "New window key"],
  [
    "INF-16149",
    "Verify the publisher with Microsoft Partner Center?",
    "Microsoft publisher verification",
  ],
  [
    "INF-16330",
    "fix(accounts): disconnect one Claude account without signing out the others",
    "Disconnect a Claude account",
  ],
];

/** Each ask naming one card on the stack, by that card's task key. */
const ASKS: readonly (readonly [typed: string, meant: string])[] = [
  ["czech pull request", "INF-16120"],
  ["android release", "INF-16110"],
  ["loudspeaker", "INF-16115"],
  ["microsoft verification", "INF-16149"],
  ["umami backup", "INF-16121"],
  ["github permission", "INF-16123"],
  ["ipad keyboard", "INF-16112"],
  ["pr 1309", "INF-16127"],
  ["pull request 519", "INF-16120"],
  ["curved corners", "INF-16131"],
  ["disconnecting claude accounts", "INF-16330"],
  ["shadow agreement measurement", "INF-16133"],
  ["step card refusal", "INF-16134"],
  ["subscription tabs", "INF-16135"],
  ["merge conflict repair", "INF-16107"],
  ["copy block nudge", "INF-16125"],
  ["INF-16330", "INF-16330"],
  ["phone journey flakes", "INF-16119"],
  ["play store data safety", "INF-16117"],
  ["enterprise cost limit", "INF-16116"],
  ["frame route", "INF-16136"],
  ["git notes stash", "INF-16137"],
  ["runtime skips opus", "INF-16138"],
  ["intake pointer", "INF-16139"],
  ["card rules rewrite", "INF-16129"],
  ["intake token", "INF-16140"],
  ["overlay open last card", "INF-16141"],
  ["mac mini unlock", "INF-16132"],
  ["replay sign-ins", "INF-16146"],
  ["window key", "INF-16148"],
  ["test weights", "INF-16147"],
  ["gmail rate limit", "INF-16106"],
];

/** Asks whose words fit two cards equally, as the lab's two did. */
const BOTH_FIT: readonly (readonly [typed: string, fits: readonly [string, string]])[] = [
  ["keyring message", ["INF-16142", "INF-16143"]],
  ["activity lines language", ["INF-16144", "INF-16145"]],
];

const cards: Card[] = STACK.map(([key, title], at) => ({
  id: `card-${key}`,
  taskId: key,
  title,
  createdAt: 1000 + at,
  author: "crewmate",
  meta: "crewmate",
  status: "ready",
  priority: 50,
  body: "",
  actions: [{ id: "go", label: "Go", default: true }],
}));
const shell: CardSearchState = {
  cards,
  cardIndex: 0,
  heldBackCardIds: [],
  unreadCardIds: [],
  records: [],
  thisMac: null,
};
const taskOf = new Map(STACK.map(([key, , task]) => [key, task]));
const facts = (card: Card) => ({
  project: "Infinitary",
  key: card.taskId,
  taskTitle: taskOf.get(card.taskId ?? ""),
});
const keysFor = (typed: string) =>
  cardSearchRows(shell, typed, facts).map((row) => row.cardId.slice("card-".length));

it("puts the card each ask means first, from the title's or its task's words in other forms", () => {
  const missed = ASKS.filter(([typed, meant]) => keysFor(typed)[0] !== meant).map(
    ([typed, meant]) => [typed, meant, keysFor(typed).slice(0, 3)],
  );
  expect(missed).toEqual([]);
});

it("puts both cards an ask fits first and second", () => {
  for (const [typed, fits] of BOTH_FIT) expect(keysFor(typed).slice(0, 2).sort()).toEqual(fits);
});
