import { readFileSync } from "node:fs";
import { ANDROID_SHAPES, type AndroidShape, type AndroidTier, BASE_SHAPE } from "./android-devices.ts";

/**
 * The Android check's emulator journeys (docs/testing.md, "The Android check on request"): each part is one
 * instrumented test class under `android/app/src/androidTest/`, run alone on an emulator, or one kit test class run
 * beside a test home of its own (`kit`). `iphone` maps an Android check to its iPhone counterpart; every iPhone part
 * needs that mapping (docs/android.md, "The parity ledger"; tests/android-parity.test.ts). A path in `owns` reaches
 * that part; a path in no part’s owner list reaches every part.
 * A journey helper one part owns is owned by every part that extends it, directly or through another helper, or a
 * change to it skips the rest (tests/affected-android.test.ts).
 *
 * Every part runs on the base emulator, `compact` (scripts/android-devices.ts); `devices` names the emulator shapes beyond
 * it that the part runs on, each only because the part checks something that shape alone shows, said in `why`, as
 * `PHONE_PARTS` does for the iPad. A part that needs a shape the base is not, such as a fold, sets `onlyOn` and runs there
 * alone. A part whose iPhone part also runs on an iPad runs on `tablet` (tests/affected-android.test.ts).
 */
export type AndroidPartRow = {
  name: string;
  /** The test class, by its full name: an instrumented one, or a kit test with `kit`. */
  test: string;
  /**
   * The class is one of the kit's JVM tests (`android/kit/src/test/`), which drives no screen and reads its own test
   * home's address from `PHONE_TEST_HOME`: the check's plain JVM tests give it none, so it skips there.
   */
  kit?: boolean;
  iphone?: string;
  owns?: readonly string[];
  /** The part joins a second computer too (`tests/helpers/phoneSecondHome.ts`), whose ports the runner forwards first. */
  secondHome?: boolean;
  /**
   * The part starts a computer that keeps a copy (`tests/helpers/phoneTakeOver.ts`), whose port is known only once the
   * journey starts it, so the runner forwards each port `standby-state` names while the class runs.
   */
  standby?: boolean;
  /**
   * The part's journey has the computers a move could go to listen (`tests/helpers/phoneMoveReach.ts`), so the runner
   * forwards each port `reach-listens` names while the class runs and tells the home once it has.
   */
  reach?: boolean;
  /**
   * The part's journey sends through Infinitary's live push relay and Firebase, so the runner starts its home without the
   * stand-in relay, and the part runs only when a request names it: no default or affected request deals it.
   */
  live?: boolean;
  /**
   * The part reads the computer's own Settings pages, so the runner starts its home on the Settings data: four accounts
   * with their allowance readings, two projects, recorded usage and four automations (`tests/helpers/phoneSettings.ts`).
   */
  settings?: boolean;
  /** The part calls the first mate, so the runner starts its home with a live voice model picked (`tests/helpers/phoneCall.ts`). */
  call?: boolean;
} & (
  | { devices?: undefined; onlyOn?: undefined }
  | { devices: readonly AndroidTier[]; why: string; onlyOn?: true }
);

const TASK_LIST_JOURNEY = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/TaskListJourney.kt";
const KEYBOARD_PROBE = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/KeyboardJourney.kt";
const CARD_BODY = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/CardBodyJourney.kt";
const TALK_JOURNEY = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/TalkJourney.kt";
/**
 * The computer's own Settings script (scripts/generate-phone-settings.ts), mostly desktop code the bundle pulls in. The
 * Settings sheet runs it to build the computer's pages whenever it opens on a joined computer in reach, so every part
 * whose journey opens Settings there owns it (tests/affected-android.test.ts). The sample's Settings builds no page, so
 * `sample` and `stylus` do not own it, nor does a part that opens only the Your computer sheet.
 */
const SETTINGS_SCRIPT = "android/app/src/main/assets/SettingsWords.generated.js";

export const ANDROID_PARTS = [
  // The words a count is told in on Android's own ICU, and Arabic's direction: an Android-only device check.
  { name: "words", test: "com.getinfinitary.app.journeys.WordsOnDeviceJourney", owns: ["android/app/src/main/res/values"] },
  // The scene's graphics-chip pen against its Canvas reference: an Android-only device check, as the emulator's
  // OpenGL ES driver is the boundary it proves.
  { name: "scene-pen", test: "com.getinfinitary.app.scene.ScenePenAgreementTest", owns: ["android/app/src/main/kotlin/com/getinfinitary/app/scene/"] },
  // The scene's renderer keeps drawing on its own thread through a stalled main thread: the device's Choreographer and
  // EGL are what it proves.
  { name: "scene-thread", test: "com.getinfinitary.app.scene.SceneRendererThreadTest", owns: ["android/app/src/main/kotlin/com/getinfinitary/app/scene/"] },
  // Each web view the app draws, outside a frosted surface and with no layer of its own: an Android-only device check, as
  // Android's OpenGL renderer is what ends the app there.
  { name: "web-view-frost", test: "com.getinfinitary.app.WebViewUnderFrostTest" },
  // The iPhone's join parts (docs/android.md, "The parity ledger"): each joins its own disposable test home through the
  // shared harness `Journey` (android/app/src/androidTest/.../journeys/Journey.kt), so a change to the harness reaches
  // every part and a change to the app reaches them all.
  { name: "join-read", test: "com.getinfinitary.app.journeys.JoinAndReadJourney", iphone: "join-read", owns: [SETTINGS_SCRIPT], devices: ["tablet"], why: "its Settings and approvals name This tablet, and its wide layout shows the sidebar beside the stage" },
  { name: "join-activity", test: "com.getinfinitary.app.journeys.JoinActivityJourney", iphone: "join-activity" },
  { name: "join-away", test: "com.getinfinitary.app.journeys.JoinAwayJourney", iphone: "join-away", owns: [SETTINGS_SCRIPT] },
  { name: "homes", test: "com.getinfinitary.app.journeys.HomesJourney", iphone: "homes", owns: [SETTINGS_SCRIPT], secondHome: true },
  { name: "address", test: "com.getinfinitary.app.journeys.AddressJourney", iphone: "address", devices: ["tablet"], why: "a tablet's keyboard opens in a window of its own that can take the next field's tap" },
  { name: "tailscale", test: "com.getinfinitary.app.journeys.TailscaleJourney", iphone: "tailscale", owns: [SETTINGS_SCRIPT] },
  // Card alerts: the app is handed the stand-in relay's FCM messages as FCM's service would hand them.
  { name: "push", test: "com.getinfinitary.app.journeys.PushJourney", iphone: "push", owns: [SETTINGS_SCRIPT] },
  // The home screen widget on the emulator's own launcher: an Android-only part, as the iPhone's widget has no journey.
  { name: "widget", test: "com.getinfinitary.app.journeys.WidgetJourney", owns: ["android/app/src/main/kotlin/com/getinfinitary/app/InfinitaryWidget.kt", "android/app/src/main/res/xml/glance_widget.xml", "android/app/src/main/res/xml-v36/glance_widget.xml", SETTINGS_SCRIPT] },
  // The three app shortcuts, started as the launcher starts them: an Android-only part, as the iPhone's shortcuts have no
  // journey.
  { name: "shortcuts", test: "com.getinfinitary.app.journeys.ShortcutsJourney", owns: ["android/app/src/main/kotlin/com/getinfinitary/app/ShortcutActivity.kt", "android/app/src/main/kotlin/com/getinfinitary/app/CardShortcuts.kt", "android/app/src/main/res/xml/shortcuts.xml", SETTINGS_SCRIPT] },
  // The Phase 2 gate (docs/android.md, "The Phase 2 gate"): alerts through the live relay and Firebase to an emulator
  // held idle in Doze. It has no iPhone part, and a request that names it runs it.
  { name: "push-doze", test: "com.getinfinitary.app.journeys.PushDozeJourney", live: true },
  // The iPhone's task-list parts (issue #46): each sizes its own board through `TaskListJourney`, which only they read.
  { name: "task-updates-bottom", test: "com.getinfinitary.app.journeys.TaskListStartAtBottomJourney", iphone: "task-updates-bottom", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-middle", test: "com.getinfinitary.app.journeys.TaskListStartInMiddleJourney", iphone: "task-updates-middle", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-finish", test: "com.getinfinitary.app.journeys.TaskListFamilyFinishesJourney", iphone: "task-updates-finish", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-start", test: "com.getinfinitary.app.journeys.TaskListFamilyStartsJourney", iphone: "task-updates-start", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-finish-middle", test: "com.getinfinitary.app.journeys.TaskListFamilyFinishesInMiddleJourney", iphone: "task-updates-finish-middle", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-open-done", test: "com.getinfinitary.app.journeys.TaskListOpensDoneAtBottomJourney", iphone: "task-updates-open-done", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-short", test: "com.getinfinitary.app.journeys.TaskListShortListKeepsPositionJourney", iphone: "task-updates-short", owns: [TASK_LIST_JOURNEY] },
  { name: "task-updates-finish-short", test: "com.getinfinitary.app.journeys.TaskListFamilyFinishesToFitJourney", iphone: "task-updates-finish-short", owns: [TASK_LIST_JOURNEY] },
  { name: "pick", test: "com.getinfinitary.app.journeys.PickJourney", iphone: "pick" },
  { name: "cards-form", test: "com.getinfinitary.app.journeys.CardsFormJourney", iphone: "cards-form" },
  { name: "talk-tasks", test: "com.getinfinitary.app.journeys.TalkTasksJourney", iphone: "talk-tasks", owns: [TALK_JOURNEY], devices: ["tablet"], why: "a tablet's natural pose is the wide layout, where Home counts a new card beside its pager, and on its side the strip comes back with the notice" },
  { name: "cards-media", test: "com.getinfinitary.app.journeys.CardsMediaJourney", iphone: "cards-media" },
  { name: "cards-top-bar", test: "com.getinfinitary.app.journeys.CardsTopBarJourney", iphone: "cards-top-bar" },
  { name: "cards-revised-scroll", test: "com.getinfinitary.app.journeys.CardsRevisedScrollJourney", iphone: "cards-revised-scroll" },
  { name: "cards-merge", test: "com.getinfinitary.app.journeys.CardsMergeJourney", iphone: "cards-merge" },
  { name: "cards-swipe", test: "com.getinfinitary.app.journeys.CardsSwipeJourney", iphone: "cards-swipe", owns: [CARD_BODY, SETTINGS_SCRIPT], devices: ["tablet"], why: "Swipe to decide runs on the tablet too, where the deck sits in the wide layout's narrower card column and its 160 dp decide cap and menu lay out beside the sidebar" },
  { name: "cards-revise", test: "com.getinfinitary.app.journeys.CardsReviseJourney", iphone: "cards-revise" },
  { name: "cards-drafts", test: "com.getinfinitary.app.journeys.CardsDraftsJourney", iphone: "cards-drafts" },
  { name: "cards-reader", test: "com.getinfinitary.app.journeys.CardsReaderJourney", iphone: "cards-reader" },
  { name: "cards-edges", test: "com.getinfinitary.app.journeys.CardsEdgesJourney", iphone: "cards-edges" },
  { name: "cards-new", test: "com.getinfinitary.app.journeys.CardsNewJourney", iphone: "cards-new" },
  { name: "cards-notes", test: "com.getinfinitary.app.journeys.CardsNotesJourney", iphone: "cards-notes" },
  // The iPhone's card parts on the diagram's cover and a run's card: each joins its own
  // home through `Journey` and reads a card body's page through `CardNodes`, beside them.
  { name: "cards-diagram", test: "com.getinfinitary.app.journeys.CardsDiagramJourney", iphone: "cards-diagram" },
  { name: "cards-run", test: "com.getinfinitary.app.journeys.CardsRunJourney", iphone: "cards-run" },
  // A card's live reads: it reads the shown card's body through `CardBodyJourney`.
  { name: "cards-reads", test: "com.getinfinitary.app.journeys.CardsReadsJourney", iphone: "cards-reads", owns: [CARD_BODY] },
  // A card shared from its menu, a vote and a note from its link, and End link: it reads the body's counts through `CardBodyJourney`.
  { name: "cards-share", test: "com.getinfinitary.app.journeys.CardsShareJourney", iphone: "cards-share", devices: ["tablet"], why: "the Share sheet and From the link open beside the sidebar in the wide layout, and Android's share sheet comes up over it", owns: [CARD_BODY] },
  // A tap on Copy puts a card's whole block of text to take out on the device's clipboard, read in the app's process.
  { name: "cards-copy", test: "com.getinfinitary.app.journeys.CardsCopyJourney", iphone: "cards-copy" },
  { name: "cards-place", test: "com.getinfinitary.app.journeys.CardsPlaceJourney", iphone: "cards-place" },
  // A card's place through a turn and a new look, each of which makes Android's window again while the iPhone keeps its
  // own: an Android-only device check.
  { name: "cards-turn-place", test: "com.getinfinitary.app.journeys.CardsTurnPlaceJourney" },
  // The iPhone's file parts: they share `TalkJourney`, which stands the emulator's night mode, rotation and app language
  // in for the simulator controls, so a change to it reaches its owners alone.
  { name: "cards-files", test: "com.getinfinitary.app.journeys.CardsFilesJourney", iphone: "cards-files", owns: [TALK_JOURNEY], devices: ["tablet"], why: "a tablet opens a card's file in the system viewer and its share sheet in layouts of their own" },
  { name: "task-files", test: "com.getinfinitary.app.journeys.TaskFilesJourney", iphone: "task-files", owns: [TALK_JOURNEY], devices: ["tablet"], why: "a tablet presents the system viewer and the full-screen picture viewer in layouts of their own" },
  { name: "sent-rows", test: "com.getinfinitary.app.journeys.SentRowsJourney", iphone: "sent-rows", owns: [TALK_JOURNEY] },
  { name: "panels", test: "com.getinfinitary.app.journeys.PanelsTabJourney", iphone: "panels", owns: [TALK_JOURNEY, SETTINGS_SCRIPT], devices: ["tablet"], why: "on a tablet the panels sit in the wide layout's sidebar, where the Settings button's frost copies each panel's page from a layer of its own" },
  // A collapsed panel's header says its page's short parts, never an old state, at twice the text size and in Arabic.
  { name: "panels-folded", test: "com.getinfinitary.app.journeys.PanelsFoldedJourney", iphone: "panels-folded", owns: [TALK_JOURNEY], devices: ["tablet"], why: "a tablet's sidebar gives the header a row of its own width" },
  { name: "panels-files", test: "com.getinfinitary.app.journeys.PanelFilesJourney", iphone: "panels-files", owns: [TALK_JOURNEY], devices: ["tablet"], why: "a panel's file strip sits under its page in the wide layout's sidebar, and a tablet opens the file in the system viewer's own layout" },
  // The talk area's question stepper at a card's foot shares `TalkJourney` with them.
  { name: "card-questions", test: "com.getinfinitary.app.journeys.CardQuestionsJourney", iphone: "card-questions", owns: [TALK_JOURNEY] },
  // A card body read whole through accessibility each time a new body follows a closed one: an Android-only device
  // check, as Android System WebView's accessibility tree is the boundary it proves.
  { name: "card-body-read", test: "com.getinfinitary.app.journeys.CardBodyReadJourney", owns: [TALK_JOURNEY] },
  // A panel's card on Home read whole through accessibility each time its page is made: Android-only for the same reason.
  { name: "panel-card-read", test: "com.getinfinitary.app.journeys.PanelCardReadJourney", owns: [TALK_JOURNEY], devices: ["tablet"], why: "the tablet's emulator loses a panel card's words in nearly half of such reads without the rebuild docs/android/words-drawn-after-an-empty-read.md names, and the compact one in one of twenty-four, too few for a few rounds to show", onlyOn: true },
  // A choice carrying a note and a photo, and the message box's compose, send and take back, share `TalkJourney` too.
  { name: "cards-carried", test: "com.getinfinitary.app.journeys.CardsCarriedJourney", iphone: "cards-carried", owns: [TALK_JOURNEY] },
  { name: "talk-compose", test: "com.getinfinitary.app.journeys.TalkComposeJourney", iphone: "talk-compose", owns: [TALK_JOURNEY], devices: ["tablet"], why: "the composer sits beside the wide layout's sidebar, and the tablet has its own photo picker" },
  // A call with the first mate (docs/live-voice.md, "From a phone"), whose home answers with the stand-in voice.
  { name: "call", test: "com.getinfinitary.app.journeys.CallJourney", iphone: "call", call: true, owns: [TALK_JOURNEY], devices: ["tablet"], why: "the call's row sits in the message box beside the wide layout's sidebar, where the box stays in sight on every tab" },
  { name: "project-filter", test: "com.getinfinitary.app.journeys.ProjectFilterJourney", iphone: "project-filter", devices: ["tablet"], why: "on a tablet Tasks narrow under the focus row beside the wide layout's sidebar" },
  { name: "project-filter-cards", test: "com.getinfinitary.app.journeys.ProjectFilterCardsJourney", iphone: "project-filter-cards" },
  { name: "tasks-rest", test: "com.getinfinitary.app.journeys.TasksRestJourney", iphone: "tasks-rest", devices: ["tablet"], why: "a tablet's wider Tasks list lays out each sub-line and its rows at its own width" },
  { name: "big-home", test: "com.getinfinitary.app.journeys.BigHomeJourney", iphone: "big-home", owns: [TALK_JOURNEY, SETTINGS_SCRIPT], devices: ["tablet"], why: "a tablet's wide layout draws Tasks, a card and Panels at its own width, over more rows at once" },
  { name: "talk-drafts", test: "com.getinfinitary.app.journeys.TalkDraftsJourney", iphone: "talk-drafts" },
  { name: "scene-drift", test: "com.getinfinitary.app.journeys.SceneDriftJourney", iphone: "scene-drift" },
  { name: "languages", test: "com.getinfinitary.app.journeys.LanguagesJourney", iphone: "languages", owns: [TALK_JOURNEY, SETTINGS_SCRIPT] },
  { name: "rest", test: "com.getinfinitary.app.journeys.CharacterAndPastChoicesJourney", iphone: "rest", owns: [TALK_JOURNEY, SETTINGS_SCRIPT], devices: ["tablet"], why: "the tablet's own photo picker, and the crew scene, its crewmates and Appearance drawn beside the wide layout's sidebar" },
  // The session and its socket on real slow links, outages and silences: minutes of waiting, so a part of its own.
  { name: "weak-link", test: "com.getinfinitary.kit.PhoneWeakLinkTest", iphone: "weak-link", kit: true },
  // Google in Settings (docs/android.md, "Google in Settings"): the sign-in's setup, notice, caught and pasted returns,
  // Google Cloud's return checks and Sign out, against the test home's stand-in Google; then the computer's own update
  // under the message box, which the iPhone checks in talk-drafts.
  { name: "google", test: "com.getinfinitary.app.journeys.GoogleJourney", iphone: "google", owns: [SETTINGS_SCRIPT] },
  // The computer's own Settings pages (docs/android.md, "Settings pages in the computer's words"): Intelligence,
  // Automation, Usage, Projects and Runbooks in the words the computer's own script gives, with the changes the phone
  // may make, the script's two engines and a restart after the sandbox dies.
  { name: "settings-pages", test: "com.getinfinitary.app.journeys.SettingsPagesJourney", iphone: "settings-pages", settings: true, owns: [TALK_JOURNEY, SETTINGS_SCRIPT], devices: ["tablet"], why: "the pages and their choices lay out at the tablet's width beside the wide layout's sidebar, and its keyboard reaches every row" },
  // The iPhone's Secrets and take over parts (docs/android.md, "Secrets approvals"): the emulator's screen lock PIN
  // answers the system's question where the simulator's Face ID does. The iPhone checks approvals in its rest part;
  // here they have a part of their own.
  { name: "cards-secret", test: "com.getinfinitary.app.journeys.CardsSecretJourney", iphone: "cards-secret" },
  { name: "cards-secret-bring", test: "com.getinfinitary.app.journeys.CardsSecretBringJourney", iphone: "cards-secret-bring", devices: ["tablet"], why: "a bring card's tick rows and Bring into Secrets lay out in the wide layout's card column beside the sidebar" },
  { name: "secrets-approvals", test: "com.getinfinitary.app.journeys.SecretsApprovalsJourney", owns: [SETTINGS_SCRIPT] },
  { name: "take-over", test: "com.getinfinitary.app.journeys.TakeOverJourney", iphone: "take-over", standby: true },
  // A move's reach check asked of the phone, and Reach it at another address while the computer is out of reach.
  { name: "move-reach", test: "com.getinfinitary.app.journeys.MoveReachJourney", iphone: "move-reach", reach: true, devices: ["tablet"], why: "Your computer opens as a sheet half the tablet's height, which must open whole as the keyboard comes up for its address field" },
  // The keyboard's room over a card (docs/android.md, "Home cards"): these parts read the screen through `KeyboardJourney`
  // and the card's body through `CardBodyJourney`, which it extends.
  { name: "keyboard-pinned", test: "com.getinfinitary.app.journeys.KeyboardPinnedJourney", iphone: "keyboard-pinned", owns: [KEYBOARD_PROBE, CARD_BODY], devices: ["tablet"], why: "turning a tablet moves Home between the wide and compact layouts, and a reply holding the keyboard must keep it through the turn" },
  { name: "keyboard-ways-out", test: "com.getinfinitary.app.journeys.KeyboardWaysOutJourney", iphone: "keyboard-ways-out", owns: [KEYBOARD_PROBE, CARD_BODY] },
  { name: "body-field", test: "com.getinfinitary.app.journeys.BodyFieldJourney", iphone: "body-field", owns: [KEYBOARD_PROBE, CARD_BODY] },
  { name: "keyboard-scrolling", test: "com.getinfinitary.app.journeys.KeyboardScrollingJourney", iphone: "keyboard-scrolling", owns: [KEYBOARD_PROBE, CARD_BODY], devices: ["tablet"], why: "the tablet's keyboard takes about half its wide window, and a flick of the card above it must close the keyboard" },
  // The crew scene on every shape (docs/android.md, "Emulator tiers"): the busy scene runs for most of a minute on each
  // tier's screen and refresh rate and must hold the level its tier names. An Android-only device check; it runs on
  // the tiers alone, since the base emulator is no tier.
  { name: "scene-tier", test: "com.getinfinitary.app.journeys.SceneTierJourney", devices: ["phone-low", "phone-mid", "phone-high", "foldable", "tablet"], why: "each tier's memory, screen size and refresh rate set the level the crew scene holds, and no other shape shows one", onlyOn: true },
  // The emulator's fold, half fold and unfold, driven from a journey through the runner's device control.
  { name: "fold", test: "com.getinfinitary.app.journeys.FoldJourney", iphone: "fold", owns: [KEYBOARD_PROBE, CARD_BODY, SETTINGS_SCRIPT], devices: ["foldable"], why: "only the foldable opens like a book, closes and half folds, which move Home between the sidebar at the fold, one column and the card above the fold", onlyOn: true },
  { name: "fold-control", test: "com.getinfinitary.app.journeys.FoldControlJourney", devices: ["foldable"], why: "only the foldable folds, and the runner's device control must put it in each pose the fold parts later need", onlyOn: true },
  // A hardware keyboard's commands and a stylus, which a tablet is the shape to carry (docs/android.md, "Keyboard" and
  // "The message box and the Conversation").
  { name: "keys", test: "com.getinfinitary.app.journeys.KeysJourney", owns: [SETTINGS_SCRIPT], devices: ["tablet"], why: "the commands docs/keyboard.md adds for a hardware keyboard, which a tablet carries, act beside the wide layout's sidebar, and the system's shortcut list opens on it", onlyOn: true },
  { name: "stylus", test: "com.getinfinitary.app.journeys.StylusJourney", devices: ["tablet"], why: "a stylus moves the message box above the card in the wide layout's column, as the iPad's Apple Pencil does", onlyOn: true },
  // The first screen's sample (docs/android.md, "The sample"): its made-up cards, tasks and Activity, and both ways out.
  { name: "sample", test: "com.getinfinitary.app.journeys.SampleJourney", iphone: "sample", devices: ["tablet"], why: "the sample's line under the bar and its Settings show in the tablet's wide layout too" },
] as const satisfies readonly AndroidPartRow[];

/** The rows with every optional field in view, for code that reads a field only some rows carry. */
export const ANDROID_PART_ROWS: readonly AndroidPartRow[] = ANDROID_PARTS;

export type AndroidPart = (typeof ANDROID_PARTS)[number]["name"];

/** Where a part's test class lives. */
export const journeyFile = (row: Pick<AndroidPartRow, "test" | "kit">) =>
  `android/${row.kit ? "kit/src/test" : "app/src/androidTest"}/kotlin/${row.test.replaceAll(".", "/")}.kt`;

/** The phone generators, each of which writes Android files (docs/android-build.md, "Generated files"). */
export const PHONE_GENERATORS = [
  "scripts/generate-phone-contract.ts",
  "scripts/generate-phone-theme.ts",
  "scripts/generate-phone-scene.ts",
  "scripts/generate-phone-call-turns.ts",
  "scripts/generate-phone-conversation.ts",
  "scripts/generate-phone-cards.ts",
  "scripts/generate-phone-settings.ts",
  "scripts/generate-messages.ts",
  "scripts/phone-android.ts",
] as const;

/** The Android check's own files: a change to one checks the check. */
export const ANDROID_LANE_FILES = [
  ".github/workflows/android.yml",
  ".github/workflows/android-release-launch.yml",
  "scripts/android-test-plan.ts",
  "scripts/affected-android.ts",
  "scripts/phone-files.ts",
  // Imported on the way to writing the app's generated files.
  "scripts/clone-or-copy.ts",
  "scripts/github-errors.ts",
  "scripts/moduleRunner.ts",
  ".github/actions/phone-files/action.yml",
  "scripts/android-words.ts",
  "scripts/source-comments.ts",
  "scripts/words-diff.ts",
  "scripts/phone-card-modules.ts",
  "scripts/android-part-times.json",
  "scripts/android-journeys.ts",
  "scripts/android-adb-link.ts",
  "scripts/android-instrument.ts",
  "scripts/android-emulator-stop.ts",
  "scripts/android-sdk-install.ts",
  "scripts/android-journey-passes.ts",
  "scripts/android-emulator.ts",
  "scripts/android-devices.ts",
  "scripts/android-device-control.ts",
  "scripts/android-doze-post.sh",
  "scripts/phone-test-home.ts",
  "scripts/phone-repeat-request.ts",
  "scripts/phone-request-jobs.ts",
  ".github/actions/replace-older-request/request-mark.mjs",
  "scripts/phone-last-pass.ts",
  "scripts/android-alignment.ts",
  "scripts/android-play-handover.ts",
  "scripts/android-release-launch.ts",
  "scripts/build-android-tailscale.sh",
  ".github/actions/android-tailscale/action.yml",
] as const;

/** A path whose change the Android check reads: the app, a phone generator, or the check itself. */
export function androidPath(path: string): boolean {
  return (
    path.startsWith("android/") ||
    (PHONE_GENERATORS as readonly string[]).includes(path) ||
    (ANDROID_LANE_FILES as readonly string[]).includes(path)
  );
}

/** A JVM test's file, which the check's JVM tests and pictures run and no part reads but the kit part it is. */
const jvmTest = (path: string) => /^android\/[^/]+\/src\/test\//.test(path);

/** The parts a request that names none deals: a live part runs only when named. */
export const onDefault = (parts: readonly AndroidPartRow[] = ANDROID_PARTS) => parts.filter((part) => !part.live);

export type JourneyReach = { parts: string[]; why: string[] };

/**
 * The journey parts a change reaches, in `parts` order: a part's own test file reaches that part, a path a part owns
 * reaches the parts that own it, any other JVM test reaches none, and any other path `androidPath` reads, such as the app's
 * code, a shared journey helper, the build or a generator, reaches every part. An unreadable change reaches every part.
 * `words` holds the parts each regenerated words file the chooser could read reaches (scripts/android-words.ts), which
 * stand in for that file's own reach.
 */
export function journeyReach(
  paths: readonly string[] | undefined,
  parts: readonly AndroidPartRow[] = ANDROID_PARTS,
  words: ReadonlyMap<string, readonly string[]> = new Map(),
): JourneyReach {
  const every = (why: string): JourneyReach => ({ parts: onDefault(parts).map((part) => part.name), why: [why] });
  if (paths === undefined) return every("The change could not be read, so every part runs.");
  const reached = new Set<string>();
  const why: string[] = [];
  for (const path of paths) {
    if (!androidPath(path)) continue;
    const reads = words.get(path);
    if (reads) {
      for (const part of reads) reached.add(part);
      why.push(reads.length ? `${path} changes words ${reads.join(", ")} read.` : `${path} changes only words no part's code calls.`);
      continue;
    }
    const own = parts.find((part) => journeyFile(part) === path);
    if (own) {
      reached.add(own.name);
      why.push(`${path} is the ${own.name} part's test.`);
      continue;
    }
    if (jvmTest(path)) continue;
    const owners = parts.filter((part) => part.owns?.some((prefix) => path.startsWith(prefix)));
    if (owners.length > 0) {
      for (const owner of owners) reached.add(owner.name);
      why.push(`${path} is read by ${owners.map((owner) => owner.name).join(", ")}.`);
      continue;
    }
    return every(`${path} reaches every part.`);
  }
  return { parts: onDefault(parts).filter((part) => reached.has(part.name)).map((part) => part.name), why };
}

/**
 * A dealt job's budget of recorded part minutes. Jobs on GitHub's hosted runners start together and cost nothing a
 * minute, so a run of every part takes about as long as one job's start and budget.
 */
export const ANDROID_JOB_BUDGET_MS = 10 * 60_000;

/**
 * The longest a journeys job takes before its first part: the checkout and installs, the SDK and the emulator's boot,
 * and the one build, which waits about five minutes more on a runner Maven Central refuses.
 */
export const ANDROID_JOB_START_MS = 13 * 60_000;

/** How much longer than its parts' recorded times a slow runner takes to run them, as the times are medians. */
export const ANDROID_SLOW_RUNNER_FACTOR = 1.5;

/** A part with no recorded time yet counts as this long until a run records one. */
export const UNRECORDED_PART_MS = 5 * 60_000;

/**
 * Each part's milliseconds on each emulator shape: the median of the times the runner prints (`journey time`, from
 * scripts/android-journeys.ts) in the Android check's passing runs on that shape, which hold the test home's start,
 * Gradle's offline pass and the class itself. A tier boots a larger emulator, so its times are its own.
 */
/**
 * The parts whose iPhone parts run on an iPad but not yet on the tablet shape, each with what stops it (docs/android.md,
 * "The emulator tiers"): the run of a tablet part fails on the emulator until the part or the app's wide layout changes.
 */
export const TABLET_WAITING: Readonly<Record<string, string>> = {};

export type AndroidPartTimes = Partial<Record<AndroidShape, Record<string, number>>>;

export function readAndroidPartTimes(path = new URL("./android-part-times.json", import.meta.url)): AndroidPartTimes {
  return JSON.parse(readFileSync(path, "utf8")) as AndroidPartTimes;
}

/** The shapes a part runs on, the base first unless the part runs on its own shapes alone. */
export function partShapes(row: Pick<AndroidPartRow, "devices" | "onlyOn">): AndroidShape[] {
  return [...(row.onlyOn ? [] : [BASE_SHAPE]), ...(row.devices ?? [])];
}

/**
 * A shape's recorded times: its own where it has recorded them, and for a part it has not, the base's time for the same
 * class, which is the closest guess until a passing run records one.
 */
export function timesOn(times: AndroidPartTimes, shape: AndroidShape): Record<string, number> {
  return { ...times[BASE_SHAPE], ...times[shape] };
}

export type AndroidDealtJob = { number: number; parts: string[] };
export type AndroidDeviceJob = AndroidDealtJob & { device: AndroidShape };

/**
 * Deals parts into as few jobs of at most `budget` recorded milliseconds as the longest-first dealing fits: each part,
 * longest first, goes to the job it leaves lightest. A part longer than the budget runs alone. Each job keeps its parts
 * in the order given, and every part is dealt exactly once.
 */
export function dealAndroidParts(
  parts: readonly string[],
  times: Record<string, number>,
  budget = ANDROID_JOB_BUDGET_MS,
): AndroidDealtJob[] {
  if (parts.length === 0) return [];
  const ms = parts.map((part) => (times[part] ?? 0) > 0 ? times[part]! : UNRECORDED_PART_MS);
  const order = parts.map((_, index) => index).sort((a, b) => ms[b]! - ms[a]! || a - b);
  const deal = (count: number) => {
    const jobs = Array.from({ length: count }, () => ({ load: 0, indices: [] as number[] }));
    for (const index of order) {
      const lightest = jobs.reduce((best, job) => (job.load < best.load ? job : best));
      lightest.load += ms[index]!;
      lightest.indices.push(index);
    }
    return jobs;
  };
  const total = ms.reduce((sum, each) => sum + each, 0);
  let count = Math.max(1, Math.ceil(total / budget));
  let jobs = deal(count);
  while (jobs.some((job) => job.load > budget && job.indices.length > 1) && count < parts.length) jobs = deal(++count);
  return jobs
    .filter((job) => job.indices.length > 0)
    .map((job) => job.indices.toSorted((a, b) => a - b))
    .sort((a, b) => a[0]! - b[0]!)
    .map((indices, at) => ({ number: at + 1, parts: indices.map((index) => parts[index]!) }));
}

/**
 * Deals each shape's parts into its own jobs, since a job boots one emulator: the parts that run on a shape, in plan
 * order, dealt by `dealAndroidParts` against that shape's times, the shapes in `ANDROID_SHAPES` order and the jobs numbered
 * across them. A shape no named part runs on has no job.
 */
export function dealAndroidJobs(
  parts: readonly string[],
  times: AndroidPartTimes,
  budget = ANDROID_JOB_BUDGET_MS,
  rows: readonly AndroidPartRow[] = ANDROID_PARTS,
): AndroidDeviceJob[] {
  const jobs: AndroidDeviceJob[] = [];
  for (const device of ANDROID_SHAPES) {
    const here = rows.filter((row) => parts.includes(row.name) && partShapes(row).includes(device)).map((row) => row.name);
    for (const job of dealAndroidParts(here, timesOn(times, device), budget)) jobs.push({ number: jobs.length + 1, device, parts: job.parts });
  }
  return jobs;
}
