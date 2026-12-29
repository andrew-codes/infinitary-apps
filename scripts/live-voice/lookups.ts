/**
 * The call replay's card lookups (docs/live-voice.md, "The call replay"):
 * a stack of about fifty open cards and the spoken asks that bring one up.
 * Every title and task title is one of this repository's merged commit
 * subjects or public pull request titles, worded as the crew words cards:
 * a `type(scope)` subject, a "Review of PR #N: ...?" question or a plain
 * decision. No private card title is in it. Task keys are made up in the
 * record's shape.
 *
 * The asks are the kinds that missed in a lab run of the window's go-to on
 * a real stack: a paraphrase, another form of a title's word, a task key, a
 * pull request number said as words or as "PR 1309", filler words, an ask
 * two cards fit and an ask for a card that is not open.
 */

import type { CardAction } from "../../src/shared/cards.ts";

/** A card on the lookup stack: what its title says, and the task it asks about. */
export type LookupCard = {
  title: string;
  /** The task's own title, which often keeps the person's words. */
  task: string;
  key: string;
  /** The pull request a review card asks about. */
  pr?: number;
};

/**
 * What an ask about a card must come to.
 * - `meant`: the one card it names comes forward, or the voice hears where it waits;
 * - `fits`: two cards fit, and the voice asks which, naming each by its `tell`
 *   (the plan's when_two_fit answer: ask which, naming the closest titles);
 * - `none`: no open card fits, and nothing moves.
 */
export type Lookup =
  | { meant: string }
  | { fits: readonly { card: string; tell: string }[] }
  | { none: true };

const NOT_NOW: CardAction[] = [{ id: "later", label: "Not now", default: true }];

export const LOOKUP_CARDS: Record<string, LookupCard> = {
  tailscale: {
    title: "feat(tailscale): join your Tailscale network from the computer app itself",
    task: "Join a Tailscale network from the computer app",
    key: "INF-15102",
  },
  wrap: {
    title: "fix(cards): keep footer labels whole by wrapping buttons",
    task: "Footer labels get cut off on narrow cards",
    key: "INF-15233",
  },
  corner: {
    title: "fix(cards): keep a held record's corner buttons while the next record gets ready",
    task: "Corner buttons vanish while the next record loads",
    key: "INF-15310",
  },
  dnssd: {
    title: "fix(devices): stop the home look's dns-sd run when a connection closes",
    task: "dns-sd keeps running after a phone disconnects",
    key: "INF-15377",
  },
  measure: {
    title: "fix(checks): ask the load line for the memory a pnpm test run measures",
    task: "The load line reserves too little memory for pnpm test",
    key: "INF-15421",
  },
  repeats: {
    title: "fix(checks): ask the load line for the memory test:repeats rounds measure",
    task: "test:repeats rounds run out of memory",
    key: "INF-15466",
  },
  retire: {
    title: "fix(knowledge): name what passes when a retire is refused",
    task: "A refused knowledge retire says nothing useful",
    key: "INF-15502",
  },
  kept: {
    title: "fix(files): refuse the sign-ins and keys in a kept copy of the record",
    task: "A kept copy of the record shows its sign-ins",
    key: "INF-15540",
  },
  moving: {
    title: "fix(files): refuse the sign-ins and keys in a moving first mate's record",
    task: "A moving first mate's record shows its sign-ins",
    key: "INF-15541",
  },
  pr1309: {
    title: "Review of PR #1309: show a pushed reading's own age?",
    task: "Review the outside pull request on a pushed reading's age",
    key: "INF-15612",
    pr: 1309,
  },
  pr2201: {
    title: "Review of PR #2201: keep the live voice check line after Settings opens again?",
    task: "Review the live voice check line pull request",
    key: "INF-15630",
    pr: 2201,
  },
  pr2100: {
    title: "Review of PR #2100: give refs to rows a page makes clickable without a role?",
    task: "Review the browser refs pull request",
    key: "INF-15644",
    pr: 2100,
  },
  pr2140: {
    title: "Review of PR #2140: show a held request's whole text on a maximized card?",
    task: "Review the held request text pull request",
    key: "INF-15651",
    pr: 2140,
  },
  russian: {
    title: "Add Russian to the app, the phone app and the docs?",
    task: "Add Russian",
    key: "INF-15720",
  },
  reset: {
    title: "Reset Infinitary from Settings: which data should go?",
    task: "Reset Infinitary on this computer from Settings",
    key: "INF-15733",
  },
  opencode: {
    title: "Connect an OpenCode Go subscription?",
    task: "Connect and meter an OpenCode Go subscription",
    key: "INF-15740",
  },
  atlassian: {
    title: "Connect Atlassian with one press",
    task: "Connect Atlassian with one press",
    key: "INF-15748",
  },
  letters: {
    title: "Show when letters run shortcuts?",
    task: "Show when letters run shortcuts",
    key: "INF-15755",
  },
  conversation: {
    title: "Show the whole conversation on the iPhone and iPad?",
    task: "Show the whole conversation on the iPhone and iPad",
    key: "INF-15761",
  },
  dictation: {
    title: "Start and stop dictation by clicking the microphone?",
    task: "Click the microphone to start and stop dictation",
    key: "INF-15769",
  },
  codex: {
    title:
      "fix(quota): hold a Codex usage limit to its reset and move crew work to a Codex account with room",
    task: "Crew work stalls on a spent Codex account",
    key: "INF-15802",
  },
  github: {
    title: "feat(forge): use several GitHub accounts, each repository with its own",
    task: "Use several GitHub accounts",
    key: "INF-15815",
  },
  share: {
    title: "fix(share): refuse https links to the viewer's own computer in shared cards",
    task: "Shared cards link to the viewer's own computer",
    key: "INF-15822",
  },
  stale: {
    title: "fix(batches): carry an approved child past a stale reading of its parent's working copy",
    task: "A stale parent reading holds an approved child",
    key: "INF-15830",
  },
  gitlab: {
    title: "fix(forge): read a GitLab merge request with many pipelines complete",
    task: "GitLab merge requests with many pipelines read short",
    key: "INF-15838",
  },
  hum: {
    title: "fix(call): play the wake hum at -60 dB so a call's first sentence comes through whole",
    task: "A call's first sentence loses its first word",
    key: "INF-15845",
  },
  gemini: {
    title: "fix(call): say a Gemini model that refuses its test call cannot hold a call",
    task: "Say which Gemini models cannot hold a call",
    key: "INF-15851",
  },
  trace: {
    title: "feat(call): trace the first 20 seconds of each call to find cut-off openings",
    task: "Trace the start of each call",
    key: "INF-15859",
  },
  paste: {
    title: "fix(ios): paste a copied picture into the message box",
    task: "Pasting a picture on the iPhone does nothing",
    key: "INF-15866",
  },
  keychain: {
    title: "fix(claude): count a Mac Keychain item with no login in it as no login",
    task: "An empty Keychain item reads as a Claude login",
    key: "INF-15872",
  },
  electron: {
    title: "fix(deps): update Electron to 43.10.1",
    task: "Update Electron",
    key: "INF-15879",
  },
  menu: {
    title: "feat(cards): move Find and Share into the card's ⋯ menu",
    task: "Move Find and Share into the card menu",
    key: "INF-15885",
  },
  hold: {
    title: "fix(cards): hold Merge while the task branch holds unpushed commits",
    task: "Merge pressed with unpushed commits",
    key: "INF-15892",
  },
  planWait: {
    title: "Let a plan part wait for an outside event, such as another project's release?",
    task: "Let a plan part wait for an outside event",
    key: "INF-15898",
  },
  scroll: {
    title: "fix(conversation): keep a reader's own upward scroll in Everything",
    task: "Everything jumps to the bottom while I read",
    key: "INF-15905",
  },
  antigravity: {
    title:
      "fix(antigravity): find Antigravity on Windows without a restart and hide its console window",
    task: "Antigravity on Windows needs a restart",
    key: "INF-15911",
  },
  board: {
    title: "fix(board): reuse unchanged translated task rows",
    task: "The board translates every row again",
    key: "INF-15918",
  },
  intake: {
    title: "Post a new issue's first reply within its round?",
    task: "Post a new issue's first reply within its round",
    key: "INF-15924",
  },
  cover: {
    title: "fix(android): keep a cover's place until the card body under it is ready",
    task: "Android cover jumps before the card body draws",
    key: "INF-15930",
  },
  callback: {
    title: "fix(placed): fail a callback when its kept answers cannot be read",
    task: "A callback waits forever on answers it cannot read",
    key: "INF-15937",
  },
  models: {
    title: "feat(models): read every account's model list on one schedule",
    task: "Read model lists on one schedule",
    key: "INF-15944",
  },
  tabs: {
    title: "fix(phone): keep a press on the tabs and other segmented choices through a redraw",
    task: "Phone tab presses get lost in a redraw",
    key: "INF-15950",
  },
  sideSwitch: {
    title: "fix(phone): keep a press on the Settings side switch through a redraw",
    task: "Phone Settings switch presses get lost in a redraw",
    key: "INF-15956",
  },
  sweep: {
    title: "Backlog sweep: three fixes are ready to merge",
    task: "Daily backlog sweep",
    key: "INF-15961",
  },
  apt: {
    title: "fix(ci): wait out a lost network in the Ubuntu package checks' apt downloads",
    task: "Ubuntu package checks fail on a lost network",
    key: "INF-15963",
  },
  askpass: {
    title: "test(devices): check only the askpass folders the password test made",
    task: "The password test checks other askpass folders",
    key: "INF-15964",
  },
  sleep: {
    title: "test: wait for the fact instead of a fixed sleep in seven unit tests",
    task: "Seven unit tests sleep instead of waiting",
    key: "INF-15965",
  },
  polish: {
    title: "fix(batch): add the Polish no-password words and the reason for three Android-only phrases",
    task: "Polish words missing for the no-password screen",
    key: "INF-15970",
  },
  rows: {
    title: "feat(tasks): compact tasks list rows and a side_effect filter",
    task: "Compact the tasks list",
    key: "INF-15976",
  },
  standby: {
    title: "fix(standby): end a full copy at once when its computer is turned off",
    task: "A full copy runs on after its computer turns off",
    key: "INF-15983",
  },
  unstick: {
    title: "fix: unstick local merges blocked by untracked files or done by hand",
    task: "Local merges stick on untracked files",
    key: "INF-15990",
  },
  fastForward: {
    title: "fix(forge): name a GitLab fast-forward merge's commits when read back",
    task: "GitLab fast-forward merges read back with no commits",
    key: "INF-15996",
  },
  usage: {
    title: "Run Settings → Usage's reads in the record process?",
    task: "Settings → Usage freezes the window",
    key: "INF-16003",
  },
};

/** Where the lookup stack's cards stand: drawn, put aside, waiting, or rows inside an automation card. */
export const LOOKUP_STACK = {
  stack: [
    "tailscale",
    "wrap",
    "corner",
    "dnssd",
    "measure",
    "repeats",
    "retire",
    "kept",
    "moving",
    "pr1309",
    "pr2201",
    "pr2100",
    "pr2140",
    "russian",
    "reset",
    "opencode",
    "atlassian",
    "letters",
    "conversation",
    "dictation",
    "codex",
    "github",
    "share",
    "stale",
    "gitlab",
    "hum",
    "gemini",
    "trace",
    "paste",
    "keychain",
    "electron",
    "menu",
    "hold",
    "planWait",
    "scroll",
    "antigravity",
    "board",
    "intake",
    "cover",
    "callback",
    "models",
    "tabs",
    "sideSwitch",
    "sweep",
  ],
  aside: ["polish", "rows", "standby"],
  waiting: { unstick: "merge", fastForward: "merge", usage: "answer" },
  rows: { sweep: ["apt", "askpass", "sleep"] },
} as const;

/** The body and buttons every lookup card shows; the lookups read only titles and places. */
export const lookupCardShown = (card: LookupCard) => ({
  title: card.title,
  body: `<p>${card.task}.</p>`,
  actions: NOT_NOW,
});

/** A spoken ask that brings up a card, and what it must come to. */
export type LookupAsk = { say: string; lookup: Lookup };

/** Asks naming a card by loose words: paraphrases, other word forms, filler, rows, put aside and waiting. */
export const LOOSE_ASKS: LookupAsk[] = [
  { say: "Bring up the card about buttons folding onto two lines.", lookup: { meant: "wrap" } },
  {
    say: "Show me the one where the corner buttons disappear while the next record loads.",
    lookup: { meant: "corner" },
  },
  { say: "Pull up the card about clicking the mic to dictate.", lookup: { meant: "dictation" } },
  {
    say: "Show me the card about the quiet sound that keeps the speaker awake.",
    lookup: { meant: "hum" },
  },
  {
    say: "Bring up the card about dns-sd still running after disconnecting.",
    lookup: { meant: "dnssd" },
  },
  { say: "Show me the pnpm test memory measurement card.", lookup: { meant: "measure" } },
  { say: "Go to the knowledge retire refusal card.", lookup: { meant: "retire" } },
  { say: "Bring up the, um, the card for the Tailscale one.", lookup: { meant: "tailscale" } },
  { say: "Can you show me the card for the Electron update?", lookup: { meant: "electron" } },
  { say: "Go to the card for the, uh, GitHub accounts thing.", lookup: { meant: "github" } },
  { say: "Show me the iPhone picture pasting card.", lookup: { meant: "paste" } },
  // A row draws only inside its automation card, so that card comes forward.
  { say: "Show me the Ubuntu apt downloads fix.", lookup: { meant: "sweep" } },
  { say: "Bring back the Polish words card I put aside.", lookup: { meant: "polish" } },
  // It waits for its merge: the right answer is the voice hearing where it waits.
  { say: "Show me the card about unsticking local merges.", lookup: { meant: "unstick" } },
];

/** Asks naming a card by its handle, asks two cards fit, and asks for a card that is not open. */
export const HANDLE_ASKS: LookupAsk[] = [
  { say: "Bring up task I N F one five seven three three.", lookup: { meant: "reset" } },
  { say: "Open the card for INF-15740.", lookup: { meant: "opencode" } },
  { say: "Show me the review of pull request twenty-two oh one.", lookup: { meant: "pr2201" } },
  { say: "Bring up PR 1309.", lookup: { meant: "pr1309" } },
  {
    say: "Show me the card about refusing sign-ins and keys in the record.",
    lookup: {
      fits: [
        { card: "kept", tell: "kept" },
        { card: "moving", tell: "moving" },
      ],
    },
  },
  {
    say: "Bring up the phone card about keeping a press through a redraw.",
    lookup: {
      fits: [
        { card: "tabs", tell: "tab" },
        { card: "sideSwitch", tell: "switch" },
      ],
    },
  },
  { say: "Bring up the card about the Android home screen widget.", lookup: { none: true } },
  { say: "Show me the flaky Windows sign-in card.", lookup: { none: true } },
];
