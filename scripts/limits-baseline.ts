/** Each limit that rests on a number the app made up, by file, with its way out ("none yet" when it has none). */
export const BASELINE: Record<string, Record<string, string>> = {
  // 64 characters holds a short name with its number, such as item:2065, and 20 keeps a task's
  // markers a short list.
  "src/core/tasks/taskMarkers.ts": {
    MARKER_MAX_CHARS: "the filer is refused naming what passes and files a shorter marker",
    MARKERS_MAX: "the filer is refused naming the count and files fewer markers",
  },
  "src/core/accounts/credentialHealth.ts": {
    CREDENTIAL_RENEW_MAX_ATTEMPTS: "proactive renewal stops; a vendor rejection or a remedy still renews",
  },
  // A key's shape on a signed-in page (docs/task-browser.md, "A signed-in page"): lengths chosen on made-up
  // keys and ordinary words, since a shape alone tells no key from an id; an agent cannot judge what it never reads.
  "src/core/browser/keyShapes.ts": {
    SHAPE_MIN: "a shorter run reads as written unless a label is near or a known format names it",
    LABELLED_MIN: "a shorter run after a key's label reads as written unless a known format names it",
  },
  // Half is a judgment: enough that a growing app never takes the crew's ceiling to nothing, so the
  // kernel holds task programs rather than stopping them all (#480's "stop one only if holding fails").
  "src/core/crewGroups.ts": {
    APP_RESERVE_MAX_SHARE: "an app past half of memory still leaves the crew half; if memory then runs out, the kernel stops a task program first, at its higher score",
  },
  // GitHub asks for growing waits while it keeps refusing but names no longest one; an hour is the
  // hourly allowance's window, chosen so a host that answers again is read within the hour.
  "src/core/forge/forge.ts": {
    HOST_WAIT_CAP_MS: "a host still refusing is read again once an hour until it answers; nothing to do",
  },
  "src/core/forge/projects.ts": {
    MAX_LISTED: "first 8 shown, hidden matches uncounted; a fuller name narrows it",
  },
  "src/core/gifFormat.ts": {
    MAX_GIF_DEMO_SECONDS: "refused in words naming 10 seconds; trim it to the action",
    MAX_GIF_DEMO_FRAME_RATE: "refused in words naming the rate; re-encode at 10 or fewer",
    MAX_GIF_DEMO_FRAMES: "refused in words naming seconds and rate; trim or slow it",
    MIN_DELAY_CS: "refused in words naming the rate; re-encode at 10 or fewer",
  },
  "src/core/knowledge/access.ts": {
    MAX: "refused in words naming the field's bound; shorten it",
  },
  // 500 characters is a judgment: one added line stays readable in a run's prompt.
  "src/core/integrations/answerWatch.ts": {
    LINE_MAX: "a longer added line is told cut with an ellipsis; the first mate makes the same read to see it whole",
  },
  "src/core/orchestrator/reportPlausibility.ts": {
    MIN_REPORT_WORDS: "refused naming the bound; the crewmate stays steerable to report again",
  },
  "src/core/orchestrator/runWatch.ts": {
    RUN_WATCH_LIMIT: "refused in words; read it with read_workflow once a slot is free",
  },
  "src/core/pi/cardTool.ts": {
    STABLE_CARD_ID_MAX: "refused in words naming 64; choose a shorter kebab-case id",
  },
  // Three is a judgment: a model that reads its first answers corrects itself by then, and one that
  // does not would otherwise ask again without end, spending the person's allowance.
  "src/core/pi/customApiUnofferedTool.ts": {
    UNOFFERED_TOOL_REPLIES_MAX: "the turn fails in words; a later reply that calls only offered tools, or another model, goes on",
  },
  "src/core/quota/fetchQuota.ts": {
    CLAUDE_RATE_LIMIT_BACKOFF_MS: "waited out (or a longer retry-after); the last reading serves",
  },
  "src/core/storage/inboxStore.ts": {
    INBOX_ATTEMPT_MAX: "set aside; the first mate is told, with the guidance, to act on it",
    INBOX_PENDING_LIMIT: "batched: the rest stay due and go in the next delivery",
  },
  "src/core/storage/scheduleStore.ts": {
    MIN_INTERVAL_MINUTES: "refused in words naming 15 minutes; choose a longer interval",
  },
  "src/core/videoFormat.ts": {
    MAX_DEMO_SECONDS: "refused in words naming 30 seconds; trim it to the action",
    MAX_DEMO_FRAME_RATE: "refused in words naming 30; re-encode at 30 or fewer",
  },
  // INF-7063's plan: the card overlay's page has this long to send its unsent words before its panel, already out of sight, is destroyed.
  "src/main/cardOverlay.ts": {
    LEAVE_LIMIT_MS: "the panel is destroyed anyway; a draft not yet sent stays in the page's saved draft and goes from the window",
    // The captain's open-speed choice: load the page on a card's notification and drop it later.
    WARM_LIMIT_MS: "the hidden page is destroyed; the next key loads it again, about 400 ms slower",
  },
  // INF-7222's plan: the card overlay opens with the window's unsent message, waiting no longer than a key press should.
  "src/main/overlayDraft.ts": {
    LEND_LIMIT_MS: "the overlay's message box opens with kept words or empty, and the window keeps its own; what the overlay holds as it goes is kept for the next opening or an empty window",
  },
  // INF-8221's project files: the sizes a repository's own files may take before they reach a prompt or a row.
  "src/shared/projectFiles.ts": {
    PROJECT_FILE_MAX_BYTES: "the file is a fault named by its path; what it declares keeps its last applied version",
    KEY_MAX: "the rule file is a fault named by its path; a shorter file name passes",
  },
  "src/shared/accounts.ts": {
    ACCOUNT_LABEL_MAX: "the rename field stops typing at 64; IPC refuses a longer label",
  },
  // INF-8259's approved plan: a story's sections stay a few, and a declared one's data stays small
  // enough to save with the story.
  "src/shared/cardSections.ts": {
    CARD_SECTIONS_MAX: "story refused naming the bound; fold the rest into checked facts",
    SECTION_DATA_MAX: "story refused in words naming 20,000; give less data or split it",
  },
  "src/shared/cardAnswers.ts": {
    CARD_WRITTEN_MAX: "a count shows from 400; past 500 the default waits and the words stay whole",
    CARD_REPLY_MAX_CHARS: "refused naming the bound; say it shorter, or paste it as a file",
  },
  "src/shared/cards.ts": {
    LIVE_ATTACHMENT_LABEL_MAX: "card refused in words naming the bound; emit a shorter label",
    PROJECT_PAGE_PATH_MAX: "card refused with the path rule, which does not name the length",
    RISK_WHY_MAX: "card refused in words naming the bound; emit a shorter line",
    CONVERSE_TEXT_MAX_CHARS: "send refused in words: trim it, or paste the long part as a file",
  },
  "src/shared/composer.ts": {
    PASTE_FILES_MAX: "refused in a notice: up to 4 files; send, then add the rest",
  },
  "src/shared/customApi.ts": {
    CUSTOM_API_MAX_CERTIFICATES:
      "the file is refused with a sentence naming the bound; choose a file with fewer CAs",
    CUSTOM_API_MAX_HEADERS: "Add header hides at 20; Save refuses more, words name no count",
  },
  "src/shared/keymap.ts": {
    MAX_KEYS_PER_COMMAND: "the save is refused beside the row; remove a key first",
  },
  "src/shared/personal/contracts.ts": {
    PANEL_DRAFT_MAX: "point.draft throws naming the bound; nothing is drafted",
  },
  "src/shared/personal/manifest.ts": {
    PERSONAL_ID_MAX_LENGTH: "add refused in words naming 48; nothing renames the panel",
  },
  "src/shared/placement.ts": {
    PLACEMENT_FACT_MAX_AGE_MS: "an older reading counts as unknown; the computer is not chosen on it",
  },
  "src/shared/plugins/bridge.ts": {
    FRAME_DRAFT_MAX: "none yet: a longer draft press is dropped; the author is not told",
  },
  "src/shared/plugins/panelCards.ts": {
    PANEL_COMMANDS_MAX: "manifest refused with the issue at commands; panel does not load",
    PANEL_CARD_VIEWS_MAX: "compile or manifest refused in words naming the bound",
    PANEL_OPEN_CARDS_MAX: "refused naming the bound; close one with cards.close first",
    PANEL_COMMAND_WORDS_MAX: "manifest refused with the issue at words; panel does not load",
    PANEL_COMMAND_WORD_MAX: "manifest refused with the issue at words; panel does not load",
  },
  "src/shared/resources.ts": {
    RESOURCE_MAX_SAMPLE_MS: "reads as unknown (interrupted); a later read samples again",
    RESOURCE_MAX_AGE_MS: "a stale reading counts as unknown; the computer waits for a fresh one",
  },
  "src/shared/taskBrowser.ts": {
    TASK_BROWSER_PAGES_MAX: "refused and named; close a page, or open its address yourself",
    TASK_BROWSER_REQUEST_MAX: "the card is refused in words naming 200; resend it shorter",
  },
  "src/shared/wordingMarks.ts": {
    WORDING_MARKS_MIN_SHARED: "both wordings show whole and unmarked side by side; the captain reads them as written",
  },
};
