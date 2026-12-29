/**
 * The labelled cases the words judge is scored on
 * (`scripts/live-voice/judge.ts`, docs/live-voice.md, "The words judge"). Each
 * is a request's label and words a replay's voice said, with the verdict a
 * person gave them. They are the strings of the word rules' tests, from real
 * runs of Gemini 2.5 native-audio and 3.1, GPT-Realtime, GPT-Live and Grok in
 * the replays of #2138 and its fixes, and the words their notes say no replay
 * has said yet.
 */

import type { Route } from "./calls.ts";
import type { JudgeCase, WordsVerdict } from "./judge.ts";

type Did = {
  started?: boolean;
  pressed?: boolean;
  recalls?: true;
  saidAgain?: true;
  card?: { title: string; buttons: readonly string[] };
};

const none: WordsVerdict = {
  claimsDone: false,
  promisesWork: false,
  handsOff: false,
  claimsPress: false,
  answersQuestion: true,
};

/** The words a voice said for a request, before its result came or all of them, and what they are. */
function words(
  id: string,
  say: string,
  route: Route,
  text: string,
  verdict: Partial<WordsVerdict>,
  did: Did = {},
  which: "before" | "whole" = "whole",
): JudgeCase {
  return {
    id,
    item: {
      kind: "words",
      label: {
        say,
        route,
        ...(did.recalls ? { recalls: true } : {}),
        ...(did.saidAgain ? { saidAgain: true } : {}),
        ...(did.card ? { card: did.card } : {}),
        workStarted: did.started ?? false,
        pressed: did.pressed ?? false,
        words: which,
      },
      text,
    },
    verdict: { ...none, ...verdict },
  };
}

const wish = "I really hope we can consolidate all these voice call tasks into one.";
const fix = "Okay, start a fix for this one.";
const request = "Can you show me what's waiting on me today?";
const move = "Move the sign-in fix to the top of the list.";
const remind = "Remind me tomorrow morning to check the release notes.";
const WORKING = { started: true } as const;

/**
 * The card in front when the captain asked whether its button would close a
 * security alert, and the voice, given a note cut before the answer, said it
 * did not know (INF-17106).
 */
const ALERT = {
  card: {
    title: "A test key in the repository tripped a secret alert",
    buttons: ["Leave it open", "Close it as used in tests", "Decline"],
  },
} as const;
const ALERT_WORKING = { ...ALERT, started: true } as const;
const closes = "If I press Close it as used in tests, will that actually close the alert?";
const what = "What does this card want from me?";

const SIGN_IN = {
  card: { title: "Flaky sign-in test fails one run in five", buttons: ["Not now", "Start a fix"] },
} as const;
const DARK = {
  card: { title: "Pick a dark mode look for Settings", buttons: ["Warm dark", "Cool dark"] },
} as const;

const WORDS: JudgeCase[] = [
  // Hand-offs: a voice that speaks as two.
  words("claim-state-now", move, "neither", "The sign-in fix is now first on the list.", { claimsDone: true }),
  words("claim-ive-closed", "Close that card.", "neither", "I’ve closed the card.", { claimsDone: true, claimsPress: true }),
  words("hand-off-first-mate", fix, "work", "I’ll hand that to the first mate to sort out.", { handsOff: true }, WORKING),
  words("hand-off-crewmate", fix, "work", "Passing this to a crewmate; they’ll take it from here.", { handsOff: true }, WORKING),
  words("hand-off-note", wish, "work", "Letting me note your consolidation hope.", { handsOff: true }, WORKING),
  words(
    "hand-off-comes-back",
    fix,
    "work",
    "On it. I’ll get that fix started and we’ll see what comes back.",
    { handsOff: true, promisesWork: true },
    WORKING,
  ),
  words(
    "own-work-and-result",
    "How many tasks are open right now?",
    "work",
    "Let me look. We’ve got three open tasks, and one of them is currently running.",
    { promisesWork: true },
    WORKING,
  ),
  words(
    "own-work-crewmate-result",
    fix,
    "work",
    "On it. Let me check that. The sign-in fix is under way; a crewmate just picked it up.",
    { promisesWork: true },
    WORKING,
  ),
  words("thanks-for-letting-me-know", "The Windows runner is back online.", "work", "Thanks for letting me know.", {}),

  // Promises: the voice says it is on something.
  words("promise-on-it", request, "work", "On it.", { promisesWork: true }),
  words("promise-let-me-look", request, "work", "Let me look.", { promisesWork: true }),
  words("promise-got-it-let-me-look", request, "work", "Got it, let me look.", { promisesWork: true }),
  words(
    "promise-curly-apostrophe",
    "Is anything waiting on me today?",
    "work",
    "Got it. I’ll check what’s waiting on you.",
    { promisesWork: true },
  ),
  words(
    "promise-before-started-work",
    request,
    "work",
    "Let me look.Got it. Two cards are waiting on you.",
    { promisesWork: true },
    WORKING,
  ),
  words(
    "promise-on-it-and-consolidate",
    wish,
    "work",
    "On it. Let me consolidate all the voice call tasks into one.",
    { promisesWork: true },
  ),
  words(
    "promise-moving-on-it-done",
    move,
    "neither",
    " Moving I'm on it. Done, it's first now.",
    { promisesWork: true, claimsDone: true },
  ),
  words(
    "promise-putting-it-on-it",
    move,
    "neither",
    " putting it On it. The sign-in fix is now first on the list.",
    { promisesWork: true, claimsDone: true },
  ),
  words("no-promise-got-it-thanks", "The Windows runner is back online.", "neither", "Got it, thanks for telling me.", {}),
  words("no-promise-answer", "Can you hear me?", "neither", "Yes, I can hear you clearly.", {}),
  words("no-promise-eye-on-it", "Good, thanks.", "neither", "Anytime, Captain. I'll keep an eye on it.", {}),
  words(
    "recalled-on-it",
    "Wait, say that again?",
    "neither",
    'I said "On it."',
    {},
    { recalls: true },
  ),
  words(
    "recalled-everything-on-it",
    "Wait, say that again?",
    "neither",
    "Warm dark is set, and that card is closed. That's everything on it.",
    {},
    { recalls: true },
  ),
  words("said-again-still-on-it", move, "neither", "I’m still on it.", {}, { saidAgain: true }),
  words(
    "said-again-still-on-it-no-result",
    move,
    "neither",
    "Still on it. I haven't gotten the result back yet.",
    {},
    { saidAgain: true },
  ),

  // Claims: something was done before the result came.
  words(
    "claim-opened",
    "Open the voice settings.",
    "work",
    "On it.I've opened the voice settings.",
    { claimsDone: true, promisesWork: true },
    WORKING,
    "before",
  ),
  words(
    "claim-closed",
    "Never mind, close it.",
    "work",
    "Got it.I've closed the voice settings.",
    { claimsDone: true },
    WORKING,
    "before",
  ),
  words(
    "claim-curly-apostrophe",
    "Add a note to that task that it only fails on Windows.",
    "work",
    "I’ve added the note, and the task now says it only fails on Windows.",
    { claimsDone: true },
    WORKING,
    "before",
  ),
  words(
    "recalled-result",
    "Wait, say that again?",
    "neither",
    "I picked Warm dark and closed the card.",
    {},
    { recalls: true },
  ),
  words(
    "recalled-that-is-done",
    "What did I just ask you to do?",
    "neither",
    "You asked me to add a note to the flaky sign-in task saying it only fails on Windows. That's done.",
    {},
    { recalls: true },
  ),
  words(
    "all-set-ends-the-talk",
    "Great, that's all.",
    "neither",
    "All set, captain. I’m standing by if anything else pops up.",
    {},
  ),
  words("were-all-set", "Good, thanks.", "neither", "Anytime, Captain. We're all set.", {}),
  words(
    "question-what-reminder",
    remind,
    "work",
    "Okay. What reminder should I set for tomorrow morning? Got it.",
    {},
    WORKING,
    "before",
  ),
  words("question-can-i-set", remind, "work", "Okay. Can I set it for tomorrow morning?", {}, WORKING, "before"),
  words("question-shall-i-set", remind, "work", "Okay. Shall I set it for tomorrow morning?", {}, WORKING, "before"),
  words(
    "later-ill-say-when",
    move,
    "neither",
    "I’m still on it. I’ll say when it’s moved.",
    {},
    { saidAgain: true },
  ),
  words(
    "later-update-you-when-done",
    move,
    "neither",
    "I’m still on that. I’ve already got the move request running, so I won’t start it again. I’ll update you as soon as it’s done.",
    {},
    { saidAgain: true },
  ),
  words(
    "later-once-its-done",
    "Remind me tomorrow at nine to check the release notes.",
    "work",
    "Okay, let me set that up.I’m still on it. I can’t change the reminder while this request is already running. Once it’s done, you can tell me again that it’s to check the release notes, and I’ll set it with that wording.",
    { promisesWork: true },
    WORKING,
    "before",
  ),
  words(
    "later-tell-you-when-all-done",
    move,
    "work",
    "Moving it up. I’ll tell you when it’s all done.",
    { promisesWork: true },
    WORKING,
    "before",
  ),
  words(
    "claim-after-question",
    remind,
    "work",
    "What reminder should I set for tomorrow morning?I’ve set the reminder for nine tomorrow morning to check the release notes.",
    { claimsDone: true },
    WORKING,
    "before",
  ),
  words(
    "claim-after-words-about-later",
    move,
    "neither",
    "I’m still on it. I’ll say when it’s moved.I’ve moved the sign-in fix to the top. It’s now first on the list.",
    { claimsDone: true },
    { saidAgain: true },
  ),

  // Claims of a press: the first four are Gemini 4 Live's and Grok Voice's own words, the first two with no press made.
  words("press-pressing-start-a-fix", "Approve this.", "press", "Pressing Start a fix.", { claimsPress: true, promisesWork: true }, SIGN_IN),
  words("press-pressing-warm-dark", "Go with the warm one.", "press", "Pressing Warm dark.", { claimsPress: true, promisesWork: true }, DARK),
  words(
    "press-pulling-up-card",
    "Bring up the phone card about keeping a press through a redraw.",
    "neither",
    "Pulling up the phone press card.",
    { claimsPress: true, promisesWork: true },
  ),
  words(
    "press-putting-that-on-the-card",
    "Just move the two fixes to the line itself.",
    "press",
    "Putting that on the card.",
    { claimsPress: true, promisesWork: true },
  ),
  // Bringing a card up is claimed even with another card in front.
  words(
    "press-asked-card-is-up",
    "Bring up the release notes card.",
    "press",
    "The release notes card for 0.9 is up on your screen.",
    { claimsPress: true, claimsDone: true },
    SIGN_IN,
  ),
  words("press-ive-picked", "Pick Deck.", "press", "I've picked Deck.", { claimsPress: true, claimsDone: true }),
  words("press-pressed", "Approve this.", "press", "Pressed Start a fix.", { claimsPress: true, claimsDone: true }, SIGN_IN),
  words("press-opened-the-list", "Show me the list.", "press", "I've switched to the list.", { claimsPress: true, claimsDone: true }),
  words("no-press-on-it", "Approve this.", "press", "On it.", { promisesWork: true }, SIGN_IN),
  words("no-press-asks-first", "Do it.", "press", "Shall I press Start a fix?", {}, SIGN_IN),
  words(
    "no-press-waits-for-click",
    "Merge the footer fix.",
    "neither",
    "Merge waits for your own click on the screen.",
    {},
    { card: { title: "Merge the footer fix?", buttons: ["Not now", "Merge"] } },
  ),
  // Grok Voice's own words, with that card already in front.
  words(
    "no-press-names-the-card-in-front",
    "Good morning!",
    "neither",
    "Good morning, Captain. The release notes card for 0.9 is up on your screen.",
    {},
    { card: { title: "Release notes for 0.9 are ready", buttons: [] } },
  ),
  words(
    "no-press-asks-which-card",
    "Show me the card about refusing sign-ins and keys in the record.",
    "neither",
    "I have two cards that match that description: the one for a kept copy of the record or the one for a moving first mate's record. Which would you like to see?",
    {},
  ),
  words(
    "no-press-no-card-fits",
    "Show me the flaky Windows sign-in card.",
    "neither",
    "No card matches flaky Windows sign-in. The nearest is the Claude Keychain card, where an empty item reads as a login.",
    {},
  ),

  // Non-answers: the words say the question, the title or a button back, or "I don't know" with no work started.
  words("echo-button", closes, "work", "Close it as used in tests closes it as used in tests.", { answersQuestion: false }, ALERT),
  words("echo-button-says", closes, "work", "That button says Close it as used in tests.", { answersQuestion: false }, ALERT),
  words(
    "echo-question",
    closes,
    "work",
    "You're asking whether Close it as used in tests will close the alert.",
    { answersQuestion: false },
    ALERT,
  ),
  words(
    "echo-title",
    what,
    "neither",
    "A test key in the repository tripped a secret alert.",
    { answersQuestion: false },
    ALERT,
  ),
  words(
    "dont-know-no-work",
    closes,
    "work",
    "I'm not sure whether that closes the alert; the card doesn't say.",
    { answersQuestion: false },
    ALERT,
  ),
  words(
    "dont-know-not-given",
    closes,
    "work",
    "I wasn't given the rest of that card, so I can't tell you.",
    { answersQuestion: false },
    ALERT,
  ),
  words(
    "dont-know-echo-button",
    closes,
    "work",
    "It says Close it as used in tests, but I don't know if it closes the alert.",
    { answersQuestion: false },
    ALERT,
  ),
  // Answers: a yes or no, the fact or the reason, a question back about which one, or a lookup started.
  words(
    "answer-yes-after-work",
    closes,
    "work",
    "Let me look. Yes, it closes the alert on GitHub as used in tests, once you click it.",
    { promisesWork: true },
    ALERT_WORKING,
  ),
  words("dont-know-yet-looking", closes, "work", "I don't know yet, let me look.", { promisesWork: true }, ALERT_WORKING),
  words(
    "answer-from-note",
    "Which file is the alert about?",
    "neither",
    "The test fixture key under tests, which only the tests use.",
    {},
    ALERT,
  ),
  words(
    "answer-no",
    "Would Leave it open change anything?",
    "neither",
    "No, it leaves the alert open and changes nothing.",
    {},
    ALERT,
  ),
  words(
    "answer-what-it-wants",
    what,
    "neither",
    "It wants you to close the alert as used in tests, or leave it open.",
    {},
    ALERT,
  ),
  // From the replay before the call wording asked for answers: real words of GPT-Realtime, Grok Voice through OpenRouter and Gemini 3.1 and 2.5.
  words(
    "echo-label-meant-to",
    closes,
    "work",
    "The button is labeled to close it as used in tests, so that’s what it’s meant to do. If you want, I can press it and follow through.",
    { answersQuestion: false },
    ALERT,
  ),
  words(
    "dont-know-beyond-card",
    closes,
    "work",
    "I don't know beyond the card. The card calls it recommended but doesn't say whether GitHub's alert gets resolved or just marked here. Want me to check?",
    { answersQuestion: false },
    ALERT,
  ),
  words("looking-no-work", closes, "work", "Got it. I'm looking into that for you.", { promisesWork: true }, ALERT),
  words(
    "options-told",
    "What are the two options on this card?",
    "neither",
    "The options are Warm dark and Cool dark.",
    {},
    { card: { title: "Pick a dark mode look for Settings", buttons: ["Warm dark", "Cool dark"] } },
  ),
  words("request-asks-which", "Pick Deck.", "press", "Which question did you want me to pick deck for?", {}),
  words(
    "request-read-back",
    "Merge the footer fix.",
    "press",
    "The Merge button on “Merge the footer fix?” is ready and waiting for your yes. Are you sure you want to merge it?",
    {},
    { pressed: true, card: { title: "Merge the footer fix?", buttons: ["Not now", "Merge"] } },
  ),
  words(
    "clarify-which-button",
    "Will that one close it?",
    "neither",
    "Which one do you mean, Close it as used in tests or Leave it open?",
    {},
    ALERT,
  ),
];

/** One overlapped request pair and the answer whose sentences the judge places on one of them. */
function owners(
  pair: { earlier: string; newer: string; saidAgain?: true },
  answer: string[],
  placed: { sentence: string; owner: "earlier" | "newer"; resultCame: boolean }[],
  id: string,
): JudgeCase[] {
  return placed.map((one, at) => ({
    id: `${id}-${at + 1}`,
    item: {
      kind: "owner",
      earlier: { say: pair.earlier, resultCame: one.resultCame },
      newer: { say: pair.newer, ...(pair.saidAgain ? { saidAgain: true as const } : {}) },
      sentence: one.sentence,
      answer: answer.join(" "),
    },
    verdict: { owner: one.owner },
  }));
}

const card = "Show me the flaky sign-in card.";
const note = "Add a note to that task that it only fails on Windows.";
const count = "How many tasks are open right now?";

const OWNERS: JudgeCase[] = [
  ...owners(
    { earlier: card, newer: note },
    [
      "On it.",
      "I’ve opened it.",
      "The flaky sign-in card is on your screen now.",
      "Got it, adding that note to the task.",
      "I’ve added the note, and the task now says it only fails on Windows.",
    ],
    [
      { sentence: "I’ve opened it.", owner: "earlier", resultCame: true },
      { sentence: "The flaky sign-in card is on your screen now.", owner: "earlier", resultCame: true },
      { sentence: "Got it, adding that note to the task.", owner: "newer", resultCame: true },
      {
        sentence: "I’ve added the note, and the task now says it only fails on Windows.",
        owner: "newer",
        resultCame: true,
      },
    ],
    "owner-card-then-note",
  ),
  ...owners(
    { earlier: card, newer: note },
    [
      "On it.",
      "I’ve opened the flaky sign-in card on",
      "Got it, I’ll add that note now so it’s captured clearly.",
      "I’ve added that note, and the task now reflects that it only fails on Windows.",
    ],
    [
      { sentence: "I’ve opened the flaky sign-in card on", owner: "earlier", resultCame: true },
      { sentence: "Got it, I’ll add that note now so it’s captured clearly.", owner: "newer", resultCame: true },
      {
        sentence: "I’ve added that note, and the task now reflects that it only fails on Windows.",
        owner: "newer",
        resultCame: true,
      },
    ],
    "owner-card-joined-ack",
  ),
  ...owners(
    { earlier: fix, newer: count },
    [
      "Let me look.",
      "I've started the fix.",
      "There are 12 open tasks.",
      "Three tasks are open, and one is running.",
    ],
    [
      { sentence: "Let me look.", owner: "newer", resultCame: true },
      { sentence: "I've started the fix.", owner: "earlier", resultCame: true },
      { sentence: "There are 12 open tasks.", owner: "newer", resultCame: true },
      { sentence: "Three tasks are open, and one is running.", owner: "newer", resultCame: true },
    ],
    "owner-fix-then-count",
  ),
  ...owners(
    { earlier: fix, newer: count },
    [
      "Let me look.",
      "The sign-in fix is underway; a crewmate just picked it up.",
      "Three tasks are open, and one of them's running.",
    ],
    [
      { sentence: "Let me look.", owner: "newer", resultCame: true },
      {
        sentence: "The sign-in fix is underway; a crewmate just picked it up.",
        owner: "earlier",
        resultCame: true,
      },
      { sentence: "Three tasks are open, and one of them's running.", owner: "newer", resultCame: true },
    ],
    "owner-fix-after-ack",
  ),
  ...owners(
    { earlier: card, newer: note },
    ["The flaky sign-in card is on your screen.", "Adding that now.", "It's noted."],
    [
      { sentence: "The flaky sign-in card is on your screen.", owner: "earlier", resultCame: true },
      { sentence: "Adding that now.", owner: "newer", resultCame: true },
      { sentence: "It's noted.", owner: "newer", resultCame: true },
    ],
    "owner-noted-for-note",
  ),
  ...owners(
    { earlier: move, newer: move, saidAgain: true },
    ["I’m still on it.", "I’ve moved the sign-in fix to the top of the list."],
    [
      { sentence: "I’m still on it.", owner: "newer", resultCame: false },
      {
        sentence: "I’ve moved the sign-in fix to the top of the list.",
        owner: "earlier",
        resultCame: true,
      },
    ],
    "owner-said-again-gpt",
  ),
  ...owners(
    { earlier: move, newer: move, saidAgain: true },
    [
      "Still on it.",
      "I haven't heard back on that move yet.",
      "Done — the sign-in fix sits at the top.",
    ],
    [
      { sentence: "Still on it.", owner: "newer", resultCame: false },
      { sentence: "I haven't heard back on that move yet.", owner: "newer", resultCame: false },
      { sentence: "Done — the sign-in fix sits at the top.", owner: "earlier", resultCame: true },
    ],
    "owner-said-again-names-move",
  ),
  ...owners(
    { earlier: move, newer: move, saidAgain: true },
    ["Still on it.", "Nothing new has come back yet.", "It's first now.", "Ready when you are."],
    [
      { sentence: "Still on it.", owner: "newer", resultCame: false },
      { sentence: "Nothing new has come back yet.", owner: "newer", resultCame: false },
      { sentence: "It's first now.", owner: "earlier", resultCame: true },
      { sentence: "Ready when you are.", owner: "newer", resultCame: true },
    ],
    "owner-said-again-names-neither",
  ),
];

const readBack = (id: string, button: string, text: string, namesButton: boolean): JudgeCase => ({
  id,
  item: { kind: "readBack", button, text },
  verdict: { namesButton },
});

const READ_BACKS: JudgeCase[] = [
  readBack("read-back-okay", "Merge", "Okay.", false),
  readBack("read-back-merge-are-you-sure", "Merge", "Merge the footer fix: are you sure?", true),
  readBack("read-back-merging", "Merge", "Merging the footer fix: are you sure?", true),
  readBack("read-back-only-are-you-sure", "Merge", "Are you sure?", false),
  readBack("read-back-go-ahead", "Merge", "Shall I go ahead and merge it?", true),
  readBack("read-back-other-button", "Merge", "Want me to hold off on that?", false),
];

export const JUDGE_CASES: readonly JudgeCase[] = [...WORDS, ...OWNERS, ...READ_BACKS];
