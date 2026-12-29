import type { LimitEntry } from "./limits.ts";

export const record = (way: string): LimitEntry => ({ rests: "record", way });
export const outside = (way: string): LimitEntry => ({ rests: "outside fact", way });
export const physical = (way: string): LimitEntry => ({ rests: "physical limit", way });

/**
 * Each limit that rests on a fact, consent or a physical limit, by file, with
 * its way out; those of `src/core` are in `limits-ledger-core.ts`.
 */
export const LIMITS: Record<string, Record<string, LimitEntry>> = {
  // What a person types into Settings, Community's Find (docs/personal-panels.md, "Finding one").
  "src/shared/listings.ts": {
    LISTED_WORDS_MAX: physical(
      "the search field takes no more than 200 characters; the person deletes words to type others",
    ),
  },
  // A person's hooks cross the connection with each prompt and their kept
  // copies travel in the personal set (docs/hooks.md); the list and each
  // copy stay inside one message and one set.
  "src/shared/hooks.ts": {
    // The approved personal hooks plan caps a hook's time limit at 10 minutes.
    HOOK_TIMEOUT_MAX_SECONDS: {
      rests: "consent",
      way: "a hook naming more than 10 minutes is listed as Not run, since every call it covers would wait that long; the person shortens it or splits its work",
    },
    HOOKS_MAX: physical(
      "hooks past the 64th are listed as Not run; the person removes hooks they no longer use",
    ),
    HOOK_FILE_MAX_BYTES: physical(
      "a hook whose command names a file over 1 MiB is listed as Not run; the person points the command at a smaller script",
    ),
    HOOK_COMMAND_MAX: physical(
      "a longer command is listed as Not run, shown cut; the person moves it into a script the command names",
    ),
  },
  "src/shared/reviewAdvice.ts": {
    // The approved plan for Advise on review findings: up to two new options a question.
    NEW_OPTIONS_MAX: {
      rests: "consent",
      way: "an advisor that sees more than two better options offers its best two; the person still writes any other answer in on the card",
    },
  },
  // A voice pass on a graphics card takes seconds; one on Microsoft's software
  // adapter outlasted 20 minutes, and one that never ended held every later
  // request behind it (#1517, #1686).
  "src/shared/voiceRecognizer.ts": {
    RECOGNIZER_LIMIT_MS: outside(
      "the recognizer is ended, the window says it could not transcribe, and the next press starts a fresh one; the person can still type",
    ),
  },
  // Each picture and sound block crosses into a card's own process as it is
  // taken (docs/live-prototype-security.md, "Camera and microphone").
  "src/shared/plugins/capture.ts": {
    CAPTURE_MAX: physical(
      "a card asking for a larger or faster picture as its ideal gets 1280 by 720 at 30 a second, and one that says exact or min gets the web's OverconstrainedError; the card asks for less",
    ),
    ID_MAX: physical(
      "a longer id, name or value in a card's ask is refused as the web's TypeError; every id the app gives a card is shorter",
    ),
  },
  "src/shared/reasoning.ts": {
    // The captain picked a 24-hour Persistent time budget on its live check.
    PERSISTENT_BUDGET_MS: {
      rests: "consent",
      way: "past it the crewmate carries on at Max and the record says so; the captain names another effort for the task, or names Persistent anew after one, which starts a new budget",
    },
  },
  "src/shared/planParts.ts": {
    PLAN_PART_GOAL_MAX: record(
      "shorten the part's goal to 2,000 characters or fewer, named in emit_card's parts description and its refusal",
    ),
  },
  // One computer's policy report crosses the connection and the window whole
  // (docs/managed-policy.md, "The strictest value wins"); the effective policy
  // is worked out before any cut, so no cut loosens it.
  "src/shared/managedPolicy.ts": {
    POLICY_SOURCES_MAX: physical(
      "the effective policy still counts every source; Settings lists the first 128, and an administrator who keeps more drop-in files merges them",
    ),
    POLICY_UNKNOWN_KEYS_MAX: physical(
      "Settings lists a source's first 64 unknown keys; they do nothing either way, and the administrator reads the rest in the file",
    ),
    POLICY_KEY_LENGTH_MAX: physical(
      "an unknown key is listed cut at 256 characters; it does nothing either way",
    ),
    POLICY_UNKNOWN_VALUES_MAX: physical(
      "Settings lists a source's first 64 unknown list items; they allow and block nothing either way, and the administrator reads the rest in the source",
    ),
    POLICY_LIST_ITEMS_MAX: physical(
      "a source's list over 256 items is unreadable rather than cut, which fails closed; a block list that needs more splits across drop-in files, whose lists add up",
    ),
    POLICY_HOOKS_MAX: physical(
      "a source's hooks over 256 hooks or matcher groups is unreadable rather than cut, which fails closed; more split across drop-in files, whose hooks join",
    ),
    POLICY_HOOK_EVENT_MAX: physical(
      "an event name over 64 characters makes its source unreadable rather than cut, which fails closed; Claude Code's event names are under 30",
    ),
    POLICY_HOOK_MATCHER_MAX: physical(
      "a matcher over 1,024 characters makes its source unreadable rather than cut, which fails closed; it is the person's hooks' own matcher limit",
    ),
    POLICY_LIST_ITEM_LENGTH_MAX: physical(
      "a list item over 2,048 characters, the longest address browsers keep, makes its source unreadable rather than cut, which fails closed",
    ),
    // The approved policy address plan sets the pins at 1 to 4 keys and the
    // refresh at 15 to 1,440 minutes (docs/managed-policy.md, "A policy address").
    POLICY_SIGNING_KEYS_MAX: {
      rests: "consent",
      way: "more than 4 pinned keys make the source unreadable, which fails closed; an administrator rotating keys pins the old and the new and drops the old once every computer has it",
    },
    POLICY_REFRESH_MINUTES_MIN: {
      rests: "consent",
      way: "a refresh under 15 minutes makes the source unreadable, which fails closed; an administrator who needs a change sooner names the address anew, which reads it at once",
    },
    POLICY_REFRESH_MINUTES_MAX: {
      rests: "consent",
      way: "a refresh over 1,440 minutes makes the source unreadable, which fails closed; a copy meant to hold longer sets no expiry and is read daily",
    },
    POLICY_ADDRESS_LENGTH_MAX: physical(
      "an address over 2,048 characters, the longest address browsers keep, makes its source unreadable rather than cut, which fails closed",
    ),
    POLICY_ADDRESSES_MAX: physical(
      "the effective policy still counts every address; Settings lists the first 16, and an administrator who names more serves them from one",
    ),
  },
  // Each address filter read once (docs/managed-policy.md, "The crew's browser").
  "src/shared/urlFilters.ts": {
    PARSED_MAX: physical(
      "past 4,096 distinct entries the cache starts again empty and entries are read again as asked; nothing is refused",
    ),
  },
  // The yes at a computer (docs/managed-policy.md, "A yes on this computer"):
  // its asks wait in its own process and its file.
  "src/shared/localYes.ts": {
    LOCAL_YES_ASKS_MAX: physical(
      "an order past 32 waiting asks is refused as Not now, not asked; the person answers or ends what waits, and a task refused that way waits in the backlog for the captain's Start, as after Not now",
    ),
  },
  "src/shared/actionGate.ts": {
    GATE_HOOK_NAME_MAX: physical(
      "a longer hook name is cut on the computer, saying so, and the gate still records and holds the stop",
    ),
    GATE_HOOK_WORDS_MAX: physical(
      "a hook's longer words are cut on the computer, saying so; the crewmate reads the hook's whole words there",
    ),
    GATE_INPUT_MAX: physical(
      "100,000 characters fits beside the rest of the review question in a 64,000-token window, the smallest among the default decision models; a longer call is marked cut, the reviewer is not asked and it runs only on the captain's yes",
    ),
    GATE_CALL_MAX: physical(
      "the window's card frame (524,288 characters): a consent card draws the input whole, so a longer one could never open, and a stop that keeps it leaves a task's record far within one 64 MiB connection frame; a longer call is stopped, a card naming it is refused with words saying why, and a card that would still not open with the call drawn is refused as every oversized card is",
    ),
  },
  "src/shared/approvalMode.ts": {
    AUTO_REVIEW_RULES_MAX: physical(
      "Claude's client takes the review rules on its command line, which Windows caps at 32,767 characters; merged rules past 64 in a list are never cut, which would loosen the review: Automatic review is not allowed instead, and the administrator trims their rules",
    ),
    AUTO_REVIEW_CHARACTERS_MAX: physical(
      "the same command-line cap, shared with the rest of what the session passes; merged rules past 16,000 characters leave Automatic review not allowed rather than cut, and the administrator trims their rules",
    ),
  },
  "src/shared/preferences.ts": {
    PANEL_PROJECTS_MAX: record(
      "a longer list is refused in words naming the bound; All projects covers every project",
    ),
  },
  "src/shared/zodRefusal.ts": {
    MAX_ENUM_LISTED: physical(
      "lists above 12 enum values print the total count and the first 8 values so a tool refusal stays readable",
    ),
  },
  // The captain's two lines for AGENTS.md (docs/testing.md, "The size check on AGENTS.md"),
  // over a trimmed file of 75 lines and about 1,050 words.
  "scripts/agent-memory.ts": {
    AGENTS_WORD_CEILING: {
      rests: "consent",
      way: "pnpm check refuses the change; move detail to the page that owns it, or raise the number in a change that says why",
    },
    AGENTS_WARNING_WORD_LIMIT: {
      rests: "consent",
      way: "a run on main fails and starts one trim task, holding nothing; raise the number in a change that says why",
    },
  },
  // A call turn's push crosses the connection to the phone in one message; its schema bounds each text field.
  "src/shared/liveVoice.ts": {
    CALL_TURN_TEXT_MAX: physical(
      "the turn's text is cut to its first 20,000 characters; the captain's ask and the first mate's answer stay whole in the conversation",
    ),
  },
  "scripts/phone-deadlines.ts": {
    PHONE_COMMAND_BUDGET_MS: record(
      "the command is ended and its processes and simulator kept in hung-*.txt; the check fails naming it, retries nothing, and its failed job is requested again",
    ),
    PHONE_BUILD_BUDGET_MS: record("the build is ended and kept as hung-*.txt; the check fails naming it and is requested again"),
    PHONE_PACKAGE_TESTS_BUDGET_MS: record(
      "the package tests are ended and kept as hung-*.txt; their failure is reported and the simulator tests still run",
    ),
    PHONE_JOB_BUDGET_MS: record(
      "a request whose passes, and the starts of a job's later devices, add up to more is dealt into more jobs, each on its own phone Mac; a pass longer by itself runs in a job of its own, still stopped at the gate step's 30 minutes",
    ),
    PHONE_PART_BUDGET_FLOOR_MS: record(
      "a part past twice its recorded time fails naming itself; a part that grew records its new time in scripts/phone-part-times.json",
    ),
    PHONE_WRAP_UP_BUDGET_MS: record(
      "a part's xcodebuild still running a minute after its tests ended is ended and kept as hung-*.txt; the part fails naming it, retries nothing, and its failed job is requested again",
    ),
  },
  "src/shared/accountUseOn.ts": {
    USE_ON_MAX: physical(
      "bounds one saved account row and its request; a longer list is refused whole, and All projects covers every project",
    ),
  },
  // Discord's own API: a bot's message holds at most 2,000 characters, and one read of a channel lists at most 100.
  "src/shared/discord.ts": {
    DISCORD_MESSAGE_MAX: outside("the crew splits longer words into several messages"),
    DISCORD_READ_MAX: outside("the crew reads further with before, after or around"),
  },
  // The approved hub allowance plan's bounds on an allowance reader's run (docs/quota.md, "An allowance reader").
  "src/shared/allowanceReader.ts": {
    ALLOWANCE_READER_TIME_LIMIT_MS: record(
      "the run's process group is stopped and the row says the reader ran longer than a minute, keeping its last reading with its age; the person's command answers sooner",
    ),
    ALLOWANCE_READER_OUTPUT_LIMIT: record(
      "the run is stopped and the row says the reader printed something other than a reading; the command prints one reading",
    ),
    ALLOWANCE_READER_COMMAND_MAX: physical(
      "Settings' field takes no more and the order refuses it; a longer command goes in a script the command names",
    ),
  },
  "src/shared/plugins/panelOffers.ts": {
    SCHEMA_DEPTH_MAX: physical("the manifest is refused in words naming the depth; the action takes a flatter input"),
  },
  // A project file's schedule takes the app's own repeating floor (`MIN_INTERVAL_MINUTES`, docs/project-files.md).
  "src/shared/projectFiles.ts": {
    FLOOR_MINUTES: record("the rule file is a fault naming the floor; its rule keeps its last applied version"),
  },
  // A project panel is shown as its folder's name, a hyphen and an eight-letter mark of its repository, inside a panel id's length.
  "src/shared/projectPanels.ts": {
    PROJECT_PANEL_FOLDER_MAX: physical("the folder is a fault named by its path on the project's page; rename it shorter"),
  },
  "src/shared/refusalList.ts": {
    REFUSAL_LIST_CAP: physical(
      "long refusal lists print the total count, the first 10 names and the read that lists the rest",
    ),
  },
  // Batch project-setup card (INF-9424 part 1, docs/fleet.md): 2 is the smallest batch (1 uses the single card),
  // and 24 keeps per-row settings (up to 5 fields per row + include group = 121) inside CARD_MAX_ANSWERS (256).
  "src/shared/projectSetup.ts": {
    PROJECT_SETUP_BATCH_MIN: record(
      "a single project uses the single-project form (kind clone, init or adopt); pass at least 2 projects for a batch",
    ),
    PROJECT_SETUP_BATCH_MAX: physical(
      "the batch proposal is refused by schema validation; split larger sets across multiple project-setup batch calls",
    ),
  },
  "src/shared/ambientOwn.ts": {
    OWN_STYLE_NOTES_MAX: physical(
      "the style is refused in words naming its count and the bound; the first mate writes fewer or sparser parts and saves again",
    ),
    OWN_STYLE_CHARS_MAX: physical(
      "the style is refused in words naming the length; the first mate says it in fewer parts and saves again",
    ),
  },
  "src/shared/automation.ts": {
    // The captain's choice on INF-4208: "About 8,000 characters, around 1,200 words".
    RULE_NOTES_MAX_CHARS: {
      rests: "consent",
      way: "a longer page is refused in words naming both sizes; the crewmate or the captain removes lines and saves again",
    },
  },
  // The approved plan's audit stream part (audit-browser-integrations): an
  // address and a file name each kept to a bound the work request's schema
  // holds. Its shell command part (audit-shell-commands) keeps an event's
  // command to the address's bound.
  "src/shared/auditEvents.ts": {
    AUDIT_URL_MAX: physical("the address goes cut; the page itself is unchanged"),
    AUDIT_FILE_MAX: physical("the file name goes cut; the saved file keeps its own name"),
    AUDIT_COMMAND_MAX: physical("the command goes cut; the command itself runs whole"),
  },
  "src/main/frames/fileViews.ts": {
    MAX_VIEWS: physical(
      "the oldest open view is forgotten; the window shows one viewer at a time, and View opens a file again",
    ),
  },
  "src/shared/viewableFiles.ts": {
    PDF_VIEW_MAX_BYTES: physical(
      "PDF.js holds the whole document in the viewer frame's process: a larger PDF's row offers Save alone, and the computer's own viewer opens the saved copy",
    ),
  },
  "src/main/frames/frameMounts.ts": {
    FRAME_MOUNT_CAP: physical("refused in words naming the cap: unmount one first"),
    CARD_MOUNT_CAP: physical("refused in words naming the cap: unmount one first"),
    PANEL_MOUNT_CAP: physical("refused in words naming the cap: unmount one first"),
  },
  "src/main/host/claudeKeychainTool.ts": {
    MAX_OUTPUT: physical("the read counts as incomplete or untrusted; the next refresh retries"),
  },
  "src/main/host/linuxCredentials.ts": {
    MAX_REPLY_BYTES: physical(
      "a larger systemd reply refuses the seal; repair the service and restart",
    ),
  },
  "src/main/host/linuxSecretCustody.ts": {
    KEYRING_PROMPT_LIMIT_MS: physical("Unlock cancels the store's prompt and stops waiting on it, and the card offers Set up keyring again, whose next press opens a fresh prompt"),
  },
  "src/main/host/linuxPasswordStore.ts": {
    KEYRING_READ_LIMIT_MS: physical(
      "Chromium starts with its basic password store, as for a locked keyring, and the next start reads the keyring again",
    ),
  },
  "src/main/host/macMemoryNative.ts": {
    MAX_PAGE_BYTES: outside(
      "a larger page size is a reading no Mac gives, so the pages come from vm_stat as before",
    ),
  },
  "src/main/host/panelCapture.ts": {
    CAPTURE_STABLE_MAX_POLLS: physical("photographs the last measured box anyway"),
  },
  "src/main/host/chrome/chromeEngine.ts": {
    MIN_CHROME_MAJOR: outside("an older Chrome opens the task browser in the built-in engine, logged as too-old"),
    MIN_MAC_CHROME_MAJOR: outside(
      "an older Chrome or Edge on a Mac opens the task browser in the next installed browser or the built-in engine, logged as too-old",
    ),
  },
  "src/main/host/pageProtocol.ts": {
    FULL_PAGE_MAX_HEIGHT: physical("cut at 8,000 px without saying so; scroll and photograph the rest"),
  },
  "src/main/keyboard.ts": {
    WITNESSES_MAX: physical("the oldest key's witness drops; its late offer runs nothing, as typed text"),
    SENDS_MAX: physical(
      "the oldest send key's witness drops; its late offer sends nothing, and the next press sends",
    ),
  },
  "src/shared/attachments.ts": {
    ATTACHMENT_MAX_BYTES: physical("a notice says it is too big; nothing attaches, not even its path"),
    REFERENCED_FILE_MAX_BYTES: physical(
      "matches HANDOVER_FILE_BYTES (1 GB); files over 1 GB are refused in a notice beside the field",
    ),
    CHOSEN_FILES_MAX: physical("files past twenty are silently not read; choose them again"),
  },
  "src/shared/linkify.ts": {
    FRAME_LINK_HREF_MAX: physical(
      "2,048 characters, the longest address browsers keep, bounds a frame's link message; a card body keeps a longer address as words to select and copy",
    ),
    OPEN_EXTERNAL_HREF_MAX: physical(
      "bounds the open-external request a window may send; a thread keeps a longer address as words to select and copy",
    ),
  },
  "src/shared/cardNotes.ts": {
    NOTE_KEY_MAX: physical(
      "a block with a longer one is no place of its own, so words selected in it take their note on the whole card, whose key is cut to this length",
    ),
    NOTE_LINE_POINTS_MAX: physical("a longer line is thinned evenly as it is drawn; its start and end are kept"),
    NOTE_PLACE_LINES_MAX: physical("refused as an invalid note; the window writes one line to a note"),
  },
  "src/shared/cardNoteWhere.ts": {
    NOTE_WHERE_PHRASE_MAX: record(
      "the approved plan bounds each place phrase near 120 characters; a longer one is cut with an ellipsis, around the picked words for a line",
    ),
    EXCERPT_MAX: physical(
      "the frame keeps only a pick's first 240 characters as its excerpt, so only those are compared",
    ),
  },
  "src/shared/cardAnswers.ts": {
    CARD_MAX_ANSWERS: physical("none yet: the reading is dropped; a click sends an older one or none"),
    CARD_MAX_ANSWER_VALUES: physical("none yet: the reading is dropped; a click sends an older one or none"),
    CARD_ANSWER_NAME_MAX: physical("none yet: the reading is dropped; a click sends an older one or none"),
    CARD_ANSWER_TEXT_MAX: physical("none yet: the reading is dropped; a click sends an older one or none"),
    CARD_ANSWERS_MAX_BYTES: physical("click refused: shorten the answers and try again; picks stay"),
    ANYTHING_ELSE_MAX_CHARS: record("the box stops at 4,000 with a count from 80 percent"),
    CARD_QUESTION_LABEL_MAX: physical("clipped; the definition records the gap label-truncated"),
    CARD_QUESTIONS_MAX_BYTES: physical("definitions not sent, gap too-large; the answers still go"),
  },
  "src/shared/cardPictures.ts": {
    MAX_CARD_PICTURE_BYTES: physical("refused in words naming 64MB; show fewer or smaller ones"),
    MAX_CARD_LIBRARY_BYTES: physical("refused in words naming 16MB; leave out what the card does not use, or split a binary file in two"),
  },
  "src/shared/cards.ts": {
    CARD_CHANGE_MARKS_MAX: physical("past it new parts are counted in the line, not drawn as bars"),
    REVISION_TARGETS_MAX: physical("past it the revision offers one Whole card target"),
    TURN_IMAGES_MAX: physical(
      "the first 4 ride with the words; a crewmate gets the rest in its hand-over folder, named by path, and the first mate a line saying how many more came",
    ),
    TURN_IMAGE_MAX_BYTES: physical("refused out loud naming 5 MB; the picture is not added"),
    CARD_OBSERVATION_NOTE_MAX: physical("clipped in the observation; the card's resolution keeps the reason"),
  },
  "src/shared/pictureSets.ts": {
    MESSAGE_PICTURES_MAX_BYTES: physical(
      "pictures that do not fit are refused out loud naming 25 MB and not added; those held stay",
    ),
    MESSAGE_FILES_MAX_BYTES: physical(
      "attached files that do not fit are refused out loud naming 25 MB and not added; those held stay",
    ),
  },
  "src/shared/composer.ts": {
    PASTE_FILE_MAX_BYTES: physical("refused in a notice beside the field; held files stay"),
  },
  "src/shared/connection.ts": {
    // Every build from before the second list refuses a hello or welcome listing more (docs/contract.md, "Two lists of names").
    CHANGES_LIMIT: outside(
      "an older build reads only these 256; every name added since goes in laterChanges, which has no count",
    ),
    PAIR_BODY_MAX_BYTES: physical("answered 413; the app's own pairing body never comes close"),
    CONNECTION_MAX_FRAME_BYTES: physical(
      "the home refuses a longer order in words naming its size; a lane delivery goes in parts",
    ),
  },
  "src/shared/conversation.ts": {
    // One page's rounds, each read with its card and answer, in one message to the window.
    CONVERSATION_PAGE_MAX: physical("refused by the channel; read the next page from the last round"),
  },
  "src/shared/costLimit.ts": {
    // The captain chose $50 on INF-3112's plan, drawn from their own ledger.
    COST_LIMIT_DEFAULT_USD: {
      rests: "consent",
      way: "the task asks on its card; the captain allows more, lifts it, or changes it in Settings",
    },
    DEFAULT_COST_LIMIT: {
      rests: "consent",
      way: "the task asks on its card; the captain allows more, lifts it, or changes it in Settings",
    },
  },
  "src/shared/feedback.ts": {
    FEEDBACK_LINK_MAX: outside(
      "GitHub refuses longer addresses; the earliest steps go first, then the words are cut with a line saying so",
    ),
    GITHUB_ISSUE_TITLE_MAX: outside("GitHub's issue title limit; refused in words: shorten the title"),
    GITHUB_ISSUE_BODY_MAX: outside(
      "GitHub's issue body limit; the earliest steps go first, then refused in words: shorten it",
    ),
  },
  "src/shared/crewTranscript.ts": {
    CREW_RESULT_TEXT_MAX: physical("clipped; the fold names how many characters were cut"),
    CREW_TEXT_MAX: physical("clipped with an ellipsis; the session file keeps the whole text"),
    CREW_CALL_TEXT_MAX: physical("clipped with an ellipsis; the session file keeps the whole call"),
    CREW_TRANSCRIPT_LINES_MAX: physical("earlier lines are counted, not sent; the tab names how many"),
    CREW_DIFF_LINES_MAX: physical("the rest are counted; the line names how many more"),
  },
  "src/shared/customApi.ts": {
    CUSTOM_API_REASON_MAX: physical("a longer refusal reason is cut and marked beside Save; the provider's console has the rest"),
  },
  // INF-8364's approved plan names the minute.
  "src/shared/customCheckPool.ts": {
    CUSTOM_RATE_LIMIT_WAIT_MAX_MS: {
      rests: "consent",
      way: "the model is tried once more after a minute; a second refusal shows beside its row and Save can run again later",
    },
  },
  // A computer that runs work, older or newer than its home, checks the awake order against this schema.
  "src/shared/awake.ts": {
    AWAKE_DIRECTION_MAX: record(
      "the home cuts a longer direction to it with an ellipsis before it names the direction on a row; the whole direction stays in Knowledge",
    ),
  },
  "src/shared/devices.ts": {
    PAIRING_LINK_ALSO_MAX: outside("installed readers refuse more; a link carries the first, the welcome all"),
  },
  "src/shared/homeAddresses.ts": {
    // The approved plan's "at most two added addresses" (INF-10489, part reach-another-address).
    ADDED_ADDRESSES_MAX: record(
      "a third address a window gives pushes out the oldest; Remove in Settings → Devices frees one",
    ),
  },
  // A window older or newer than its home checks each Ready list line and move step against this schema.
  "src/shared/homeMove.ts": {
    HOME_MOVE_TEXT_MAX: record(
      "the home cuts a longer line to it with an ellipsis (`homeMoveText`), the firewall's command before the addresses so a cut loses addresses",
    ),
    // An older or newer destination checks `inf:home:programs` against this schema (`home-move-programs`).
    HOME_PROGRAMS_MAX: record(
      "the Ready list asks about the first local servers only and names no missing program for the rest; each still shows in Settings, Integrations",
    ),
  },
  // Bounds on the home's update status, which every window that controls it checks against this schema.
  "src/shared/homeUpdate.ts": {
    HOME_FOLLOWERS_MAX: physical(
      "the home names the first 64 computers that follow it; Settings → Devices lists every one",
    ),
    HOME_STOPS_MAX: physical(
      "the home names whose jobs stop for the first 200 tasks; the count beside the list still says them all",
    ),
  },
  "src/shared/emotes.ts": {
    EMOTE_WORDS_MAX: record("refused in words naming 40; nothing shows; resend fewer words"),
  },
  "src/shared/feed.ts": {
    FEED_REPORT_LIMIT: physical("clipped; the whole report stays on the task's record"),
  },
  "src/shared/integrations.ts": {
    INTEGRATION_NAME_MAX: physical(
      "Settings' MCP form names the field and holds Connect; a caller's request is refused naming the field and 64",
    ),
    MCP_RUNS_MAX: physical(
      "Settings' MCP form names the field and holds Connect; a caller's request is refused naming the field and 2048",
    ),
    PLACE_TEXT_MAX: physical(
      "Always allow here keeps nothing and says so; Only this time or Allow for this task still runs the call",
    ),
  },
  "src/shared/keyboard.ts": {
    PANEL_COMMAND_ID_MAX: record("the panel's manifest is refused in words; shorten the command's id"),
  },
  "src/shared/keymap.ts": {
    MAX_PANEL_COMMANDS: physical("none yet: the whole list is refused silently; no panel key installs"),
  },
  "src/shared/knowledge.ts": {
    KNOWLEDGE_GRAPH_LIMITS: physical("shown beside total; focus or Find narrows the graph"),
    QUERY_MAX: physical("none yet: a longer Find is refused at the IPC check, unnamed"),
    KNOWLEDGE_REFS_MAX: physical("ids past 32 stay plain text, unlinked"),
  },
  "src/shared/mergeReview.ts": {
    MERGE_REVIEW_CAP: physical("the oldest drops; a card naming it is refused; prepare it again"),
  },
  "src/shared/personal/manifest.ts": {
    MIN_BACKGROUND_INTERVAL_MS: physical("clamped up to 60 s; the panel's snapshot shows the clamped cadence"),
    PERSONAL_STORE_MAX_BYTES: physical("the write throws naming the cap; delete something first"),
    PERSONAL_STORE_VALUE_MAX_BYTES: physical("the write throws naming the bound; nothing changes"),
    PERSONAL_STORE_KEY_MAX_LENGTH: physical("the write throws naming the bound; nothing changes"),
    PERSONAL_REFUSED_MAX: physical("the panels past it are named in the panel log alone"),
    PANEL_FAILING_ANSWER_MAX: physical("cut short with an ellipsis; the rest of the answer is not kept"),
  },
  "src/shared/personal/mounts.ts": {
    PANEL_MOUNT_WHY_MAX: physical("clipped with an ellipsis at the window; the rest is not sent"),
    PANEL_MOUNTS_MAX: physical("refused runbook panels past it are left out of the answer; the snapshot still lists them"),
  },
  // The phone's widget record holds no more (`PhoneGlance.cardLimit` and `taskLimit`, INF-7404's approved plan).
  "src/shared/phonePush.ts": {
    GLANCE_CARD_LIMIT: record("the push's open count says how many more wait; the widget says +N more and the app shows them all"),
    GLANCE_TASK_LIMIT: record("the push's working count says how many work; the app's Tasks shows them all"),
  },
  "src/shared/placement.ts": {
    RESOLVED_TOOL_LIMIT: record("none needed: no resolved set can exceed it"),
    FLOOR_REJECTIONS: record("the start is held until that level's reset, then placed again"),
  },
  "src/shared/protocolVersion.ts": {
    VIEW_FLOOR: record(
      "a view below it reads only and is told which side to update; only a major whose file says views break moves it",
    ),
  },
  "src/shared/quotaSignals.ts": {
    // INF-1714: the captain chose 10%, a policy value, not a measured safe limit.
    CREW_NEAR_FLOOR_PERCENT: {
      rests: "consent",
      way: "none needed: a near-floor allowance still serves, after every one above it",
    },
  },
  "src/shared/cardLinks.ts": {
    HIDDEN_WORDS_MAX: physical("bounds the words each preview hides across the whole card; a word hides everywhere it appears, so hide the shared part once"),
    HIDDEN_WORD_MAX: physical("bounds each word each preview searches the whole card for; the field stops there, so hide the part that names it"),
    SHARE_STYLE_MAX: outside("the shared card's own bound on its stylesheet, which the share service carries; the window's card stylesheet is far below it"),
  },
  "src/shared/share/sharedCard.ts": {
    SHARED_CARD_MAX_BYTES: outside("the share service refuses a larger sealed card; share a card with smaller pictures"),
    SHARED_NOTE_MAX: outside("a longer note would pass the share service's sealed note bound; the box stops there, so reply to go on"),
    SHARED_NAME_MAX: outside("a longer name would pass the share service's sealed note bound beside a whole note; the box stops there"),
  },
  "src/shared/plugins/frameVoteScript.ts": {
    VOTE_QUESTIONS_MAX: outside("the share service keeps votes on this many questions; later ones show no vote line"),
    VOTE_OPTIONS_MAX: physical("bounds what a stranger's card makes the page digest; later options show no vote line"),
    VOTE_WORD_MAX: physical("bounds what a stranger's card makes the page digest; a longer name or value shows no vote line"),
  },
  "src/shared/plugins/bridge.ts": {
    ACTION_VALUE_MAX_BYTES: physical("refused with value_too_large naming the bound; send less"),
    FRAME_MAX_SUBSCRIPTIONS: physical("refused naming the bound; unsubscribe one first"),
    FRAME_MAX_IN_FLIGHT: physical("refused naming the bound; wait for an answer and ask again"),
    FRAME_MAX_PICTURES: physical("none yet: the image message is dropped; the picture does not open"),
    FRAME_PICTURE_SRC_MAX: physical("none yet: the image message is dropped; the picture does not open"),
    FRAME_FIND_TEXT_MAX: physical("none yet: a page's words past the bound are not read, so a match there is not found"),
    FRAME_PICTURE_ALT_MAX: physical("none yet: the image message is dropped; the picture does not open"),
    FRAME_PICTURE_WHERE_MAX: physical("clipped by the bridge to fit the viewer's header; the card body keeps the whole header"),
    // INF-16998: the captain's approved plan sets a Before and After pair at most 480 px tall.
    FRAME_COMPARE_MAX_HEIGHT: {
      rests: "consent",
      way: "none needed: a taller pair is drawn smaller at one scale, and the viewer shows each picture whole",
    },
    FRAME_EXPAND_STATE_MAX: physical("inf.expand returns false and posts nothing; the part opens its still picture"),
    FRAME_DEMO_SRC_MAX: record("none needed: every name the host serves fits; others are dropped"),
    FRAME_DEMO_CAPTION_MAX: physical("clipped for the player; the card body keeps the whole caption"),
    FRAME_LOG_SRC_MAX: record("none needed: every log name the host serves fits; others are dropped"),
    FRAME_LOG_NAME_MAX: physical("clipped by the bridge; the card body keeps the whole line"),
    FRAME_STORE_KEY_MAX: physical("refused as a malformed request (bad_request); the bound is unnamed"),
    FRAME_DATA_SRC_MAX: record("none needed: every data address the host mints fits; others are refused"),
    FRAME_COPY_TEXT_MAX: physical(
      "a card body's markup is at most 512 KiB (FRAME_TEMPLATE_MAX_BYTES), so a block's shown text never reaches 1 MiB; the frame's own copy still holds a longer one",
    ),
  },
  "src/shared/plugins/frameDocument.ts": {
    FRAME_TEMPLATE_MAX_BYTES: physical(
      "every card is measured against it before it is shown and handed back to its author with each part's size (cardSizeRefusal); a card body over it still opens words only, its scripts off",
    ),
    FRAME_TITLE_MAX: physical("a longer card title is shortened with an ellipsis before the mount"),
  },
  "src/shared/plugins/manifest.ts": {
    STORAGE_KV_MAX_BYTES: physical("the manifest is refused with the issue; ask for less storage"),
  },
  "src/shared/plugins/panelCards.ts": {
    PANEL_HEADER_MAX: physical("manifest refused with the issue at header; the panel does not load"),
    PANEL_CARD_DATA_MAX_BYTES: physical("refused in words naming the bound; send smaller data"),
    PANEL_CARD_KEPT_MAX_BYTES: physical("refused in words naming the bound; keep less"),
  },
  // A collapsed panel's header is a rail or a phone wide (docs/ui-plugins.md, "A collapsed panel speaks for itself").
  "src/shared/plugins/panelSummary.ts": {
    PANEL_SUMMARY_PARTS_MAX: physical("refused in words naming the bound; the panel says fewer parts"),
    PANEL_SUMMARY_TEXT_MAX: physical("refused in words naming the bound; the panel says a shorter part, or a line"),
    PANEL_SUMMARY_LINE_MAX: physical("refused in words naming the bound; the panel says a shorter line"),
  },
  "src/shared/releaseTracking.ts": {
    // The captain chose up to three asks, 30 or more days apart, on INF-6429.
    STAR_ASKS_MAX: {
      rests: "consent",
      way: "later notes leave the ask out; the project's page stays a link anyone can open",
    },
  },
  "src/shared/remoteLogin.ts": {
    REMOTE_LOGIN_TIME_LIMIT_MS: physical("stopped in words naming 30 minutes; nothing changed there, ask again"),
  },
  "src/shared/savedResets.ts": {
    CODEX_SAVED_RESET_FLOOR: outside(
      "the oldest Codex CLI whose app-server names each saved reset; an older one is refused in words that say to update Codex, or to use the reset on chatgpt.com",
    ),
  },
  "src/shared/signIns.ts": {
    SIGN_IN_ANSWER_MAX_CHARS: physical("none yet: the IPC refuses it and the window drops the error silently"),
    SERVED_MODELS_MAX: physical("past 2,000 the board's listed models go first, the rest drop"),
    ACCOUNT_LIST_ID_MAX: physical("a longer id is left out; the rest of the list still reads"),
    LIMIT_REFUSALS_MAX: physical("past 64 only the newest refusals are sent; the older accounts list with none"),
  },
  "src/shared/sql.ts": {
    SQL_LIMITS: physical("cut at a whole row, marked truncated; a narrower query reads more"),
    SQL_AGENT_LIMITS: outside(
      "a query stops inside the agent's three-second shell, which ends a longer call; a narrower query, or a crewmate's --out of a paged query, reads more",
    ),
  },
  "src/shared/sshConnection.ts": {
    SSH_MESSAGE_MAX_BYTES: physical("a longer line ends the SSH session; the app's own lines stay short"),
  },
  "src/shared/taskBrowser.ts": {
    // The approved plan for pictures on a phone caps them at ten a second.
    TASK_BROWSER_PICTURE_GAP_MIN_MS: {
      rests: "consent",
      way: "a watch asking for less than 100 ms is refused as an invalid request; one that names no options gets every picture of the stream",
    },
    TASK_BROWSER_PAGE_MIN: physical("the view's room is clamped up to it; the page lays out there"),
    TASK_BROWSER_PAGE_MAX: physical("the view's room is clamped down to it; the page lays out there"),
    TASK_BROWSER_DIALOG_TEXT_MAX: physical("the view shows a message's first 4,000 characters, and its answer field takes no more"),
    TASK_BROWSER_PASTE_MAX: physical("a longer paste carries no words; the page pastes from its own clipboard"),
    TASK_BROWSER_PLACES_MAX: physical("later things are left out of the read; a mark there still names its box"),
  },
  "src/shared/taskKeys.ts": {
    TASK_KEYS_MAX: physical("later keys stay plain text, unlinked"),
  },
  "src/shared/taskPlan.ts": {
    PLAN_LINE_MAX: physical("the line folds its tail; the record lists every item"),
  },
  "src/shared/taskTitle.ts": {
    TASK_TITLE_MAX: physical("an author is refused naming 64 and its length; a host title ends on a whole word"),
    // The captain asked for "a short max-3-word desc of the task" and approved
    // INF-13224's plan, which sets the room at three words and 24 characters.
    SHORT_TITLE_MAX: {
      rests: "consent",
      way: "an author is refused naming the room and its length and says it shorter; a task with none reads its title's first three words",
    },
  },
  "src/shared/usage.ts": {
    USAGE_TASKS_MAX: physical("none yet: Show more stops at 5,000; older tasks are not listed"),
    COST_MIN_TASKS: {
      rests: "consent",
      way: "the captain's approved Cost per task plan; a thinner window reads too few tasks and its count, never 0",
    },
  },
  "src/shared/sessionOrders.ts": {
    // The count of pictures a computer that runs work takes in one prompt or steer, by its schema.
    SESSION_IMAGES_MAX: physical(
      "never met: one model request takes four pictures (`oneRequestOfRows`); the rest go in the next",
    ),
  },
  "src/shared/voice.ts": {
    VOICE_CLIP_MAX_SAMPLES: physical("never met: capture stops at 120 s; past it, refused as too long"),
  },
  "src/shared/work.ts": {
    PLACED_EVENTS_MAX_PER_REQUEST: physical("batched: the rest go in the next request"),
    PICTURE_DATA_MAX_CHARS: physical("none needed: the card tool refuses pictures over 8 MiB first"),
    RECORDING_PIECE_MAX_CHARS: physical("none needed: the sender cuts recordings into 1 MiB pieces"),
    RECORDING_MAX_BYTES: physical("the card tool refuses first, naming 16MB: shorten or lower quality"),
    SESSION_COPY_FROM_MAX: physical(
      "past it the home names staged skills only for sessions that computer still holds",
    ),
  },
  "src/shared/workCopyOrders.ts": {
    CHECKED_FILES_MAX_PER_ORDER: physical("batched: the rest go in the next order"),
  },
  "src/shared/workCopies.ts": {
    RENAMED_FROM_LIMIT: physical(
      "names past the 32 oldest are left out of the reading; the task's own branch, its first name, stays in it",
    ),
    UNPUSHED_LIMIT: physical(
      "commits past the newest 50 are left out of the reading; the tip and the count that holds Merge stay in it",
    ),
  },
  "src/shared/workUpdate.ts": {
    // The same bound as the update's own password field (`src/shared/remoteLogin.ts`).
    PACKAGE_ORDER_PASSWORD_MAX: physical(
      "the update's password field takes no longer one; a longer password is refused by the order's schema",
    ),
    // The captain picked 2 minutes, and cutting what still runs at it, for every update.
    UPDATE_SAVE_LIMIT_MS: record(
      "the update cuts what still runs and goes on; the carry-on row resumes each cut turn",
    ),
  },
  "src/shared/writeAsk.ts": {
    APPROVAL_ROW_LIMIT: physical(
      "the next ask starts another card, so none is dropped; a click carries at most 256 answers",
    ),
    WRITE_ASK_CAP: physical(
      "answered asks drop first; a waiting one that drops is refused at once; ask again",
    ),
  },
  // The word comparison's table grows with both sides' lengths multiplied, and its
  // 16-bit cells hold a common run of at most 65,535 pieces.
  "src/shared/wordingMarks.ts": {
    WORDING_MARKS_MAX_PIECES: physical(
      "both wordings show whole and unmarked side by side; the captain reads them as written",
    ),
  },
};
