import type { LimitEntry } from "./limits.ts";
import { outside, physical, record } from "./limits-ledger.ts";

/** The part of LIMITS for `src/core`. */
export const CORE_LIMITS: Record<string, Record<string, LimitEntry>> = {
  // A task browser's guard opens each connection to a local server with one
  // line of a secret, a port and an address, under 100 bytes in all
  // (docs/task-browser.md, "Where a page may go").
  "src/core/browser/localDialProcess.ts": {
    ORDER_MAX_BYTES: physical(
      "the helper cuts a caller that sent 512 bytes without ending its line, so a stranger's connection cannot fill its memory; the guard's own line never reaches it",
    ),
  },
  // A folder read macOS holds for a person's answer on a Mac nobody sits at may
  // never answer (docs/macos-privacy.md, "A folder the first mate asks about").
  "src/core/workspace/heldReads.ts": {
    FOLDER_READ_LIMIT_MS: physical(
      "a folder still being read is left out and named in the answer, which says macOS is most likely asking on that Mac's screen; someone answers there, on Screen Sharing or with Full Disk Access, and the first mate asks again",
    ),
  },
  // Links that stay inside a project can lead to more folders than it holds,
  // so reads that each finish may still never end (docs/delivery-rigor.md,
  // "Why instruction first").
  "src/core/session/insideReads.ts": {
    INSIDE_READS_LIMIT_MS: physical(
      "the conversation opens with what was read, the crewmate is told to read the rest itself and the task's timeline names where the reads stopped; the next open reads them again",
    ),
  },
  // Windows' process service can hang, and a run that let the work folder go
  // waits for it (docs/helper/a-start-windows-holds-back.md).
  "src/core/helper/windowsCopy.ts": {
    OUTSIDE_TASK_LIMIT_MS: outside(
      "the launcher is ended and the caller goes on: a run that ends does end, and the task's repeat starts the work within a minute; a start Windows holds back reads held, with Try again",
    ),
  },
  // Test counts are read from both versions of each changed test file inside
  // the merge question's 20-second deadline (docs/decision-models.md, "merge").
  "src/core/workspace/changeFileStats.ts": {
    MAX_TEST_FILE_BYTES: physical(
      "a test file over 2 MiB in either version carries no test counts; the merge question reads its status and line counts as before",
    ),
    MAX_TEST_FILES: physical(
      "a change touching more than 100 test files carries no test counts for any of them; the merge question reads their status and line counts as before",
    ),
  },
  // One read or search answer is one tool result in the first mate's context
  // (docs/axi-commands.md, "The first mate's reads"); each answer says where it
  // stopped and how to narrow or read on.
  "src/core/workspace/projectReads.ts": {
    READ_MAX_LINES: physical(
      "the read stops there and its answer names the next line; the first mate reads on with from and to, or hands a long file to a crewmate",
    ),
    READ_MAX_CHARS: physical(
      "the read stops at the last whole line under 60,000 characters and names the next one; the first mate reads on with from",
    ),
    READ_LINE_MAX_CHARS: physical(
      "a longer line shows its first 2,000 characters and its whole length; a crewmate reads the whole line",
    ),
    SEARCH_MAX_ENTRIES: physical(
      "the search stops after 20,000 entries and says so; the first mate gives under or a names pattern to search less",
    ),
    SEARCH_MAX_RESULTS: physical(
      "the search lists the first 100 results and says more matched; the first mate narrows with under, names or a stricter expression",
    ),
    SEARCH_FILE_MAX_BYTES: physical(
      "a file over 1 MB is counted as skipped in the answer; the first mate reads it with the read verb or hands it to a crewmate",
    ),
    SEARCH_LINE_MAX_CHARS: physical(
      "a matching line shows its first 200 characters; the first mate reads the file for the whole line",
    ),
  },
  "src/core/hooks/hookRunner.ts": {
    OUTPUT_MAX: physical(
      "a hook's output past 64 KiB per stream is not read; its exit code still decides, and the hook writes its answer first",
    ),
  },
  // The yes at a computer (docs/managed-policy.md, "A yes on this computer"):
  // its door reads one small request at a time from this computer's own
  // window and commands.
  "src/core/policy/localYesDoor.ts": {
    BODY_MAX: physical(
      "a request over 4 KiB is refused unread; every request the window and work commands send is a few hundred bytes",
    ),
  },
  // A policy is a few kilobytes; the cap keeps a wrong address from filling the core's memory.
  "src/core/policy/policyAddress.ts": {
    POLICY_ANSWER_BYTES_MAX: physical(
      "an answer over 1 MiB is refused and the address is named unreadable, which fails closed; a longer block list splits across drop-in files on the computer",
    ),
  },
  // The captain's pick on INF-9366's audit card, finding 3: "Reads and changes accept a unique start of an id,
  // 8 characters or more", as agents shorten a long id; a short direction id is exactly this long.
  "src/core/knowledge/directions.ts": {
    DIRECTION_ID_START_MIN: {
      rests: "consent",
      way: "a shorter start is answered as no direction, with words to read the directions for the whole d: id; the whole id always names it",
    },
  },
  // INF-8383 part 1's text search: 16 words and 10 rows are the plan's; a search or a crewmate's start
  // waits for the index step the record process is on.
  "src/core/storage/taskSearchIndex.ts": {
    TASK_SEARCH_STEP_MAX_CHARS: physical("the next step goes on where this one stopped"),
  },
  "src/core/storage/taskSearchParts.ts": {
    TASK_SEARCH_PART_MAX_CHARS: physical("a by-key read serves the whole part; title and goal stay whole"),
  },
  "src/core/storage/taskSearchWords.ts": {
    TASK_SEARCH_MAX_WORDS: { rests: "consent", way: "other words find more; the title and goal match reads every word" },
  },
  "src/core/storage/taskSelection.ts": {
    TASK_SEARCH_MIN_ROWS: { rests: "consent", way: "next reads the later word matches" },
  },
  // INF-10079's approved plan, part 2: a Codex crewmate's web search answers "up to ten sources".
  "src/core/pi/codexSearch.ts": {
    WEB_SEARCH_MAX_SOURCES: {
      rests: "consent",
      way: "the pages the answer cited come first; the crewmate searches again with other words for more",
    },
  },
  // INF-12002's approved plan: xAI's answer is read through "the bounded quota transport with a picture-sized reply limit".
  "src/core/image/grokImage.ts": {
    MAX_REPLY_BYTES: {
      rests: "consent",
      way: "an answer past 16 MB is read as a failed request, which the crewmate reads in fixed words and may ask again",
    },
  },
  "src/core/video/grokVideo.ts": {
    MAX_REPLY_BYTES: {
      rests: "consent",
      way: "an answer past 256 KB, which holds only ids and states, reads as one that could not be read; the wait goes on, and the crewmate collects the video later",
    },
    MAX_CLIP_BYTES: {
      rests: "consent",
      way: "a file past 256 MB, several times the longest and finest video, is not kept; the crewmate reads that the video is still waiting under its request",
    },
  },
  // A live voice model list or session token from Google is a few kilobytes; the bound keeps a broken answer out of memory.
  "src/core/call/liveVoiceKeys.ts": {
    MAX_REPLY_BYTES: physical(
      "an answer past 2 MiB is read as a failed request, which Settings shows as Google not answering; the person checks again later",
    ),
  },
  // INF-11689's approved plan, part 1: a picture follows "up to 5 named reference pictures".
  "src/core/image/pictureFiles.ts": {
    MAX_REFERENCES: {
      rests: "consent",
      way: "refused before anything is sent, naming 5; the crewmate picks the references that matter most",
    },
    MAX_REFERENCE_MB: outside(
      "refused before anything is sent, naming 50 MB, OpenAI's bound on one request's input; the crewmate names fewer or smaller pictures",
    ),
  },
  // The captain's pick on INF-17701's plan card: 250,000 tokens of room, "never under 300,000 or over 500,000".
  "src/core/session/compaction.ts": {
    FIRSTMATE_SUMMARY_CEILING_TOKENS: {
      rests: "consent",
      way: "past it the first mate summarizes and carries on from the summary; the person picks another point, or each model's own limit, in Settings",
    },
  },
  // The captain's bound for a report's asks, "like 4000 chars", on INF-8592's audit card.
  "src/core/tasks/reportEntry.ts": {
    DELIVERED_ASK_LIMIT: {
      rests: "consent",
      way: "a longer ask is delivered cut with its counts and the read that returns it, and its report keeps it whole",
    },
  },
  "src/core/placed/diskBrakeWindow.ts": {
    DISK_BRAKE_FLOOR_BYTES: physical("the approved free disk space floor for pausing a sustained writer"),
  },
  "src/core/placed/lineDisk.ts": {
    LINE_DISK_MAX_AGE_MS: record(
      "an older disk reading holds no heavy run, as a computer whose disk cannot be read; the next fresh reading under the floor holds new runs again",
    ),
  },
  "src/core/placed/diskDiagnosis.ts": {
    DIAGNOSIS_LIMIT: physical("if a native reading stalls, tell the warning with the growth facts available so far"),
  },
  "src/core/placed/diskRates.ts": {
    MAX_GAP: record("a gap longer than ordinary fresh resource observations restarts the rate window; low space still qualifies"),
  },
  "src/core/placed/diskWarning.ts": {
    ONSET_DIAGNOSIS_LIMIT: record("tell the first warning even if a volume stops returning diagnosis"),
    MAX_SAMPLE_GAP: record("a gap longer than ordinary fresh resource observations restarts the confirmed quiet stretch"),
  },
  "src/core/placed/diskVolumes.ts": {
    VOLUME_PROVEN_LIMIT: physical("bound the threads blocked volumes can hold; one thread reads each volume"),
    DISCOVERY_TIME_LIMIT_MS: physical("stop waiting for a discovery that blocks; its answers so far count and the folder that blocked waits for the recheck"),
    DISCOVERY_STRANDED_LIMIT: physical("bound discovery probes stuck in a read past their kill; a new discovery waits for one to exit"),
    DISK_READ_BUDGET_MS: physical("leave disk availability unknown on a slow filesystem; other resource facts and placement do not wait for it"),
  },
  "src/core/claude/claudeCostReports.ts": {
    CLAUDE_COST_REPORT_BODY_MAX: physical("a local export over 1 MiB is refused; terminal usage accounting remains available"),
    CLAUDE_FORWARD_BODY_MAX: physical(
      "a batch over the collector's default 20 MiB request limit is refused; terminal usage accounting remains available",
    ),
  },
  // The whole public list is held in memory and kept on disk; it is one static file GitHub serves.
  "src/core/plugins/listingIndex.ts": {
    INDEX_BYTES_CAP: physical(
      "the read stops past 16 MiB, about forty thousand listings, and counts as out of reach; the last reading is kept, and a list that outgrows it moves to an index in parts",
    ),
  },
  "src/core/tailscale/tailscaleService.ts": {
    HEADER_MAX_BYTES: physical(
      "matches the 4 KiB LimitReader on the private loopback control channel; oversized headers close the local socket",
    ),
  },
  "src/core/pi/customApiToken.ts": {
    CUSTOM_TOKEN_RECENT_LIMIT: {
      rests: "consent",
      way: "captain chose a short bounded history; current and running-request tokens stay guarded independently",
    },
  },
  "src/core/antigravity/antigravityUsage.ts": {
    REPORT_OUTPUT_MAX_BYTES: physical("the read stops and counts as unreadable; the last reading is kept"),
  },
  // The Antigravity program's own customization_token_budget default, read from the 1.5.23 program.
  "src/core/antigravity/toolBudget.ts": {
    AGY_CUSTOMIZATION_BUDGET: outside(
      "a session whose tool list the program would cut refuses to open naming the tools, and a call of a cut tool stops the turn naming it; the app's tools are made smaller in a change",
    ),
  },
  // The approved plan for reading a run waiting in its CI's queue (outside request #422) ends every check
  // watch and run watch 24 hours after it began, however long its run waits behind another.
  "src/core/orchestrator/watchQueue.ts": {
    WATCH_LIMIT_MS: {
      rests: "consent",
      way: "the watch ends as timed out with a wake naming how long the run waited in its CI's queue; the crewmate reads the run again, which watches it anew, or reports the wait",
    },
  },
  // GitHub registers a pull request's workflow runs within seconds of it opening (outside issue #355).
  "src/core/batches/noChecks.ts": {
    BATCH_EMPTY_READING_MIN_MS: outside(
      "the batch reads again at the app's next look and any check that registered holds it until it passes; a check that runs ends the project's no-checks record",
    ),
  },
  "src/core/axi/appToolAnswers.ts": {
    SHELL_WHOLE_MAX_CHARACTERS: physical(
      "a task key overview past it names its longest fields in omitted with their character size, each read whole via tasks --key <KEY> --field <name>",
    ),
    RATE_LIMIT_LOW_WATERMARK: physical(
      "only hides plentiful rateLimit metadata on command output; remaining below it is always shown and direct tools keep the full header",
    ),
    WORKFLOW_INLINE_STEPS_LIMIT: physical(
      "summarizes passing steps by state and always lists every non-success step; full steps remain on the direct read_workflow tool",
    ),
  },
  "src/core/axi/appToolCommands.ts": {
    // The 64 characters are the approved plan's (INF-13677, part commands-words-less-output).
    TEMPLATE_PLACEHOLDER_MAX: record(
      "a longer description, or a longer list of allowed values, shows the field's name in the call template; <command> <verb> --help --full reads the description and the values whole",
    ),
    // The approved plan's "small object field" (INF-9709, part command-templates); check_back, the
    // object the alpha day's refusals named, has two fields.
    FLAT_OBJECT_MAX_FIELDS: record(
      "a bigger object takes its JSON, inline, from @file or --<flag>-file, as every object does",
    ),
    // The approved plan's templates (INF-9709, part command-templates): a shape past it is help's.
    TEMPLATE_SHAPE_MAX: record(
      "a longer shape shows as <json|@file> in the call template, or only the fields its verb names with ...; <command> <verb> --help gives it whole",
    ),
  },
  "src/core/axi/cli.ts": {
    // axi.md's truncation principle, in the plan the captain approved and docs/axi-commands.md records.
    REFUSAL_QUOTE_MAX_CHARACTERS: record(
      "only shortens what a refusal echoes back; the caller already holds its whole argument, and the refusal names its length",
    ),
  },
  "src/core/axi/commandDoor.ts": {
    WATCH_WAIT_CEILING_MS: physical(
      "watch answers what it has with its cursor; the next watch --after reads on",
    ),
  },
  // The app's git endpoint (docs/forge.md, "Crew git through the app")
  // holds what it must read whole in memory, and git's own packet size.
  "src/core/forge/gitEndpoint/gitEndpoint.ts": {
    READ_WHOLE_MAX: physical(
      "a host's advertisement or Git LFS reply over 64 MiB is refused with a 502 git shows, and its health line; the person reaches that repository over SSH",
    ),
    PUSH_OPENING_MAX: physical(
      "a push naming more than 8 MiB of ref commands is refused in git's own words; the crewmate pushes its refs in smaller pushes",
    ),
    REPORT_COPY_MAX: physical(
      "a push whose reply passes 4 MiB still goes through, but the branches it created are not recorded as the task's; the crewmate opens its change from that branch through the app, which declares it",
    ),
  },
  "src/core/forge/gitEndpoint/pktLine.ts": {
    PKT_MAX: outside(
      "git's protocol caps a packet line at 65520 bytes; a longer one is git's or the host's fault and is refused in words",
    ),
  },
  "src/core/axi/channel.ts": {
    CAP_MARGIN_MS: physical("the op keeps running; the shell's next command gets its kept answer"),
    REQUEST_MAX: physical("refused in words: arguments too long; the 1 MiB bound is not named"),
    FEEDBACK_BODY_FILE_MAX: outside(
      "four of GitHub's issue bodies; refused in words: the body file is too long to read",
    ),
  },
  "src/core/secrets/bringReaders.ts": {
    BRING_VALUE_MAX_BYTES: outside(
      "Automic Vault holds at most 1 MiB per secret; a larger value arrives unticked as too large and stays where it is",
    ),
  },
  "src/core/secrets/keyPlaces.ts": {
    SETTING_MAX: physical(
      "a longer name, field or setting is refused as not valid; no service's address or client ID comes near it",
    ),
  },
  "src/core/secrets/bringJson.ts": {
    JSON_DEPTH_MAX: physical("invalid source; ask the tool for a flat object with the names to keep"),
  },
  "src/core/secrets/bringOutput.ts": {
    BRING_OUTPUT_MAX_BYTES: physical(
      "the source is stopped and nothing is kept; the crewmate asks again for fewer secrets at a time",
    ),
  },
  "src/core/browser/browserLimit.ts": {
    TASK_BROWSERS_FLOOR: record("every computer runs one task browser, however little memory it reads"),
    TASK_BROWSERS_CEILING: record(
      "the most one computer runs at once; the next open is refused in words, and its crewmate is woken once one closes",
    ),
  },
  "src/core/browser/crewmateCommands.ts": {
    DID_NAME_MAX: physical("clipped with an ellipsis on the line; the action itself is unchanged"),
  },
  "src/core/browser/diagnostics.ts": {
    TEXT_MAX: physical("clipped; the rest of the console line or address is not kept"),
  },
  "src/core/browser/outline.ts": {
    FULL_TEXT_MAX: physical("clipped; the answer counts the characters left unread, no way on"),
    NAME_MAX: physical("cut short and marked so; snapshot @ref reads the passage in full"),
  },
  "src/core/browser/pageNotices.ts": {
    NOTICE_MAX: physical("clipped with an ellipsis; the rest of the notice is not kept"),
  },
  "src/core/browser/siteAsks.ts": {
    REACH_QUEUE_MAX: physical(
      "a page's call past it is not tried; the page's next call to that port is tried",
    ),
  },
  "src/core/browser/window.ts": {
    FOLD_MIN: physical("a repeat folds to a pointer naming the line of its first copy"),
    CONTEXT_MAX: physical("three lines show above instead; a window from a line reads more"),
  },
  "src/core/claude/claudeRenewalRecord.ts": {
    RENEWAL_RECORD_MAX: physical(
      "the oldest renewals drop so the local file stays small; the newest 200 are kept",
    ),
    RENEWAL_LINES_MAX: physical(
      "a renewal keeps the client's newest refresh lines; the earlier ones of that run drop",
    ),
  },
  "src/core/update/macUpdateFailures.ts": {
    UPDATE_FAILURE_RECORD_MAX: physical(
      "the oldest failed update tries drop so the local file stays small; the newest 200 are kept",
    ),
  },
  "src/core/claude/claudeSessionOptions.ts": {
    CLAUDE_THINKING_FLOOR_TOKENS: outside("thinking turns off when the output cap is at or under it"),
    // The captain chose 3 days (2026-11-04), a policy value, not a measured need.
    CLAUDE_COMMAND_TIME_CEILING_MS: {
      rests: "consent",
      way: "the client stops the command; the crewmate starts it again with a fresh limit",
    },
  },
  "src/core/claude/claudeRollingSession.ts": {
    DISPOSE_LIMIT_MS: physical(
      "a client that has not gone by then is stopped outright, so a quit goes on; a background task whose end it never said is told as one the app does not know the end of, with where its output is",
    ),
  },
  // Each file is read whole beside its clean twin and again before it is let go, for the blocks it gives back.
  "src/core/workspace/sharedFiles.ts": {
    MIN_BYTES: physical(
      "a smaller file keeps blocks of its own while its task rests; it goes with the working copy when the task closes",
    ),
  },
  "src/core/connection/stagedText.ts": {
    STAGED_TEXT_MIN_BYTES: physical(
      "a shorter string rides in the request's own frame; a longer one goes ahead in its own",
    ),
    STAGED_MAX_BYTES: physical(
      "a string past it is dropped and its request refused, so nothing is sent; the view says to send it again",
    ),
    STAGED_MAX: physical(
      "a string past it is dropped and its request refused, so nothing is sent; the view says to send it again",
    ),
  },
  "src/core/connection/heldAnswers.ts": {
    // A digest and a held frame cross in about 100 bytes, so a shorter answer saves nothing kept.
    HELD_MIN_BYTES: physical("an answer under it is not kept and crosses whole each time, as before"),
    // What one view's link keeps in memory of the answers it may name.
    HELD_LIMITS: physical(
      "the least recently asked answer drops, and its next read crosses whole once before it is held again",
    ),
  },
  "src/core/connection/journal.ts": {
    DEFAULT_JOURNAL_LIMITS: physical("the oldest pushes drop; a device behind them is told to reload"),
  },
  // The browser door keeps its open sign-in challenges in memory; a flood of
  // asks cannot grow them past this.
  "src/core/connection/browserAdmission.ts": {
    CHALLENGES_MAX: physical(
      "the oldest open challenge drops; a browser that asked it asks again, which its page does on its next connect",
    ),
  },
  // Every paired browser's key is read on each connect and kept in one file.
  "src/core/browsers/browserPairing.ts": {
    BROWSERS_MAX: physical(
      "no new browser link is made, and the panel says it could not make one; the person removes a browser they no longer use from the list in Settings, Devices",
    ),
  },
  "src/core/connection/outbox.ts": {
    // Holds the longest order PACKAGE_ORDER_PASSWORD_MAX allows, each character written as six bytes.
    SECRET_ORDER_MAX_BYTES: physical(
      "a longer credential order is refused before it is written, and the update says it could not update",
    ),
  },
  "src/core/claude/claudeActionGate.ts": {
    KEPT_VERDICTS_MAX: physical(
      "the oldest call's verdict drops; if the client still asks about that call, the gate decides it again",
    ),
  },
  "src/core/decisions/actionReview.ts": {
    ACTION_REVIEW_LIMITS: physical(
      "each fact is cut to fit one decision question, the transcript from its oldest end; the reviewer reads what is left",
    ),
  },
  "src/core/decisions/correctionSources.ts": {
    // The captain chose today's sizes on INF-4527: "at most about 1,800 words, up to 600 of them from the card".
    CORRECTION_EXCERPT_BYTE_LIMIT: {
      rests: "consent",
      way: "an oversized exact reply is not checked; the person can still keep the instruction by asking",
    },
    CORRECTION_CARD_BYTE_LIMIT: {
      rests: "consent",
      way: "the card excerpt says content was left out; the reply itself is always sent whole",
    },
  },
  "src/core/decisions/gemini/geminiClient.ts": {
    MAX_OPTIONS: outside(
      "Google's Decisions API refuses more than 255 options; reason too-many-options recorded and the adapter answers",
    ),
    MAX_OPTION_CHARS: outside(
      "Google's Decisions API refuses an option id past 128 characters; reason invalid-question recorded and the adapter answers",
    ),
  },
  "src/core/decisions/jev/jevClient.ts": {
    JEV_MAX_OPTIONS: outside("the question answers its abstention, reason too-many-options recorded"),
  },
  "src/core/devices/dial.ts": {
    ANSWER_MAX_BYTES: physical("pairing fails in words: the home's answer is too long"),
  },
  "src/core/devices/findHome.ts": {
    ANNOUNCED_HOMES_MAX: physical(
      "each name and address is a process; the rest go unheard this look, and the next try looks again",
    ),
  },
  "src/core/devices/publishedBuilds.ts": {
    MAX_BYTES: physical("file deleted; said as a download that stopped, bound not named"),
  },
  "src/core/devices/relay.ts": {
    SAID_MAX: physical("clipped to 1 KiB; the rest of nc's stderr is not kept"),
  },
  "src/core/devices/ssh.ts": {
    SOCKET_PATH_LIMIT: outside("refused in words: folder too deep for a socket; it lives under /tmp"),
  },
  "src/core/freeze/freezeRecorder.ts": {
    RECORD_MAX_LINES: physical(
      "the oldest lines drop so the file on disk stays small; the newest stalls are kept",
    ),
    PASS_RECORD_MAX_LINES: physical(
      "the oldest passes drop once the file is a tenth over, so it stays small; the newest day is kept",
    ),
  },
  "src/core/freeze/freezeTally.ts": {
    SUMMARY_LOCATIONS_MAX: physical(
      "the locations with the least time drop from the summary so its saved text stays small; those with the most are kept, and it gives how many dropped with their stalls and time",
    ),
    SAMPLED_STALLS_MAX: physical(
      "the shortest sampled stalls drop so the tally on disk stays small; the unfinished and longest are kept, and the record keeps each one's line",
    ),
  },
  "src/core/freeze/memoryRecorder.ts": {
    MEMORY_RECORD_MAX_LINES: physical(
      "the oldest readings drop so the file on disk stays small; the newest week is kept",
    ),
  },
  // GitHub's rate-limit page asks a caller it refused without naming a time to wait at least a minute.
  "src/core/forge/forge.ts": {
    HOST_WAIT_FLOOR_MS: outside(
      "a refused timed read waits a minute or the time the host named, then reads again by itself; nothing to do",
    ),
  },
  "src/core/forge/api.ts": {
    API_REQUEST_MAX_BYTES: physical("refused in words naming 256 KiB; send a smaller body"),
    API_RESPONSE_MAX_BYTES: physical("refused in words naming 256 KiB; ask a smaller page with per_page"),
    API_PER_PAGE_MAX: outside("refused in words: per_page must be 1 to 100; follow nextPath"),
  },
  // The captain approved nine tenths for ordinary calls in INF-18500's plan
  // (docs/forge.md, "Sharing the calls that are left").
  "src/core/forge/hostCalls.ts": {
    CALLS_CEILING: record(
      "past nine tenths of the limit the host names, a task's call is refused in words saying when calls return; the start of the project's checks, merges and what the captain clicks still go",
    ),
    // The captain approved INF-18500's plan, whose pace aims no higher than the 5,000 an hour `gh` stops at
    // (docs/forge.md, "The pace of the watches").
    ROUND_LIMIT: record(
      "past four fifths of it on GitHub the run and check watches read every 5 minutes; they go on until the host's own limit is spent, then from its reset, and a crewmate's own read is never held by it",
    ),
  },
  "src/core/forge/storyMap.ts": {
    UNPACKED_MAX: physical(
      "a story's map that unpacks past 4 MiB is refused in words; preparation packs at most 1 MB of map data, so the crewmate prepares the story again with fewer map files",
    ),
  },
  "src/core/forge/providers/github/attachments.ts": {
    RESPONSE_LIMIT: physical("upload said uncertain; a deliberate retry after the orphan is checked"),
  },
  "src/core/forge/providers/github/conditionalGets.ts": {
    KEPT_ANSWER_MAX_BYTES: physical("not kept; that read is answered in full each time, nothing refused"),
    KEPT_ANSWERS_MAX_BYTES: physical("the oldest kept answer is forgotten; its next read is answered in full"),
  },
  "src/core/forge/jobLogs.ts": {
    KEPT_JOB_LOGS_MAX_BYTES: physical("the log read longest ago is forgotten; its next read downloads it again"),
  },
  "src/core/forge/providers/bitbucket/client.ts": {
    MAX_DOWNLOAD_REDIRECTS: physical("refused in words: redirected too many times; nothing further"),
  },
  "src/core/web/publicPage.ts": {
    PAGE_MAX_BYTES: physical("the page's text is cut there and the answer says so; read a smaller page"),
    MAX_REDIRECTS: physical("refused in words: redirected too many times; nothing read, call again with the last address"),
  },
  "src/core/forge/providers/bitbucket/contributions.ts": {
    MAX_PAGES: physical("refused in words, nothing made; adding the fork as a project contributes from it"),
  },
  "src/core/forge/providers/bitbucket/dataCenterContributions.ts": {
    MAX_PAGES: physical("refused in words, nothing made; adding the fork as a project contributes from it"),
  },
  "src/core/forge/providers/bitbucket/dataCenterProjects.ts": {
    MAX_REPOSITORY_PAGES: physical("listing says some were not read; a pasted link or KEY/slug is looked up"),
  },
  "src/core/forge/providers/bitbucket/projects.ts": {
    MAX_PAGES: physical("listing says some were not read; a pasted link or workspace/name is looked up"),
  },
  "src/core/forge/providers/github/githubForge.ts": {
    MAX_RULE_PAGES: physical("refused in words: more rules than the app reads; no way past it"),
    MAX_CHECK_PAGES: physical("one pending item stands for the rest; never reads green, no way past"),
    MAX_LISTED_PROJECTS: physical("listing says newest only; an exact owner/name is looked up directly"),
    MAX_PULL_FILE_PAGES: physical("GitHub lists no more; who the click asks reads unknown, never no one"),
  },
  "src/core/forge/providers/gitlab/attachments.ts": {
    RESPONSE_LIMIT: physical("upload said uncertain; a deliberate retry after the orphan is checked"),
  },
  "src/core/forge/providers/gitlab/client.ts": {
    GITLAB_READ_MAX_BYTES: physical("refused in words: GitLab's answer is too large to read; no paging"),
    MAX_DOWNLOAD_REDIRECTS: physical("refused in words: redirected too many times; nothing further"),
  },
  "src/core/forge/providers/gitlab/gitlabForge.ts": {
    MAX_JOB_PAGES: physical("a pending item says more jobs than the app reads; never reads green"),
    MAX_MERGE_COMMIT_READS: physical("none yet: later merged-result pipelines go uncounted, silently"),
  },
  "src/core/forge/providers/gitlab/oauth.ts": {
    MAX_BYTES: physical("sign-in fails in words: oversized sign-in answer; sign in again"),
  },
  "src/core/forge/providers/gitlab/projects.ts": {
    MAX_PAGES: physical("listing says newest only; an exact owner/name is looked up directly"),
  },
  "src/core/forge/releaseFile.ts": {
    RELEASE_UPLOAD_MAX_BYTES: outside("refused in words naming the 2 GB cap; send a smaller file"),
    PATH_MAX: physical("refused in words that do not name the bound; give a shorter path"),
  },
  "src/core/forge/signInStore.ts": {
    HEALTH_LOG_MAX_BYTES: physical("the oldest lines drop; the newest half is kept"),
  },
  "src/core/forge/workflows.ts": {
    WORKFLOW_LOG_MAX_BYTES: physical("refused in words naming 8 MiB; no way to read a longer log"),
    WORKFLOW_ARTIFACT_MAX_BYTES: physical("refused in words naming 64 MiB; list a larger one and save selected files"),
  },
  "src/core/forge/zipParts.ts": {
    ZIP_MAX_ENTRIES: outside("refused in words naming 65,534 files; save the selection in parts"),
  },
  "src/core/gifFormat.ts": {
    MAX_GIF_DEMO_LONG_SIDE: physical("refused in words naming 1280 by 720; scale it down"),
    MAX_GIF_DEMO_SHORT_SIDE: physical("refused in words naming 1280 by 720; scale it down"),
    MAX_GIF_DEMO_BYTES: physical("refused in words naming 8 MB; shorten it or make it smaller"),
    MAX_CODES: outside("none needed: the GIF format's own bound"),
  },
  "src/core/helper/unaskedStop.ts": {
    // The approved plan for unasked stops: "the third within an hour stays stopped".
    UNASKED_STOP_LIMIT: {
      rests: "consent",
      way: "the first mate's run stays stopped, and its window and `infinitary status` say why; opening Infinitary or Start it here starts it, and the count starts anew",
    },
  },
  "src/core/orchestrator/unaskedStopNotice.ts": {
    NAMED_MAX: physical(
      "the notice to the first mate says how many more turns or jobs it left out; each owner still hears of its own",
    ),
  },
  "src/core/helper/route.ts": {
    SOCKET_PATH_MAX_BYTES: outside("refused (no-socket); the folder is made under /tmp to fit"),
  },
  // A home built before plan-parts-uncapped reads at most 12 parts; this build declares no count of its own.
  "src/core/helper/toolCallbacks.ts": {
    OLDER_HOME_PLAN_PARTS_MAX: outside(
      "refused in words naming 12 and the older home: declare the rest on a later plan card, or update Infinitary on the home",
    ),
  },
  "src/core/hostEnv.ts": {
    SHELL_CAP_ENV: record("the operation goes on; the command prints running: and how to read it"),
  },
  // The approved enterprise controls plan's part "mcp-loopback-ports", applied only under an administrator's
  // restrictLoopbackMcp: an MCP address on this computer names a port from 1024 to 65535.
  "src/core/integrations/providers/mcp/guardedFetch.ts": {
    MCP_LOOPBACK_PORT_MIN: {
      rests: "consent",
      way: "the address is refused in words naming 1024 to 65535; serve it on a higher port, or the administrator lifts restrictLoopbackMcp",
    },
    MCP_LOOPBACK_PORT_MAX: physical("no port is higher; the refusal names 1024 to 65535"),
  },
  // A Discord attachment is held whole in the core's memory between Discord and the hand-over folder.
  "src/core/integrations/providers/discord/discordActions.ts": {
    ATTACHMENT_MAX: physical(
      "save_attachment refuses a larger file before fetching it, in words that ask the captain to download it from Discord",
    ),
  },
  "src/core/integrations/providers/mcp/ownAppPlace.ts": {
    CLIENT_ID_MAX: physical("the saved sign-in holds no longer client ID; the refusal asks for the app's own"),
  },
  "src/core/integrations/providers/mcp/store.ts": {
    SCOPE_MAX: outside(
      "an older build rejects a sign-ins file holding a longer scope; a longer granted scope is left out of the saved record, and the sign-in is kept and works",
    ),
  },
  // A watch's cursor (docs/automation.md, "Watches"): the approved plan for outside request #422 keeps
  // at most 500 lines of the last answer.
  "src/core/integrations/answerWatch.ts": {
    WATCH_LINES_MAX: {
      rests: "consent",
      way: "lines past the 500th are neither kept nor told, as the docs say; the person names fewer fields or a narrower read",
    },
  },
  "src/core/integrations/insideJob.ts": {
    JOB_REASON_MAX: physical("a yes with a longer reason is never screened against, so its call raises the ordinary card"),
  },
  "src/core/integrations/outsideDataFiles.ts": {
    KEPT_WRITES_MAX_BYTES: physical(
      "a due file past it is read and replaced again when the pass writes it, as it was before the pass kept any",
    ),
  },
  "src/core/integrations/providers/panelOffers.ts": {
    ID_MAX: physical("an integration's id holds no more; a longer panel's id is cut and ends in a mark of its own"),
  },
  "src/core/integrations/readerReach.ts": {
    READER_INTEGRATION_ANSWER_MAX: outside(
      "not served, in words naming the length and asking for fewer items, one item or a narrower query",
    ),
  },
  "src/core/integrations/store.ts": {
    OLDER_BUILD_OFF_MAX: outside("an older build reads the first ones; the whole list is in actions-off.json"),
  },
  "src/core/jobs/jobManager.ts": {
    SYNC_CAP_MS: record("the command goes on as a background job; its exit wakes the owner"),
    OUTPUT_CAP: physical("tail kept; the rest spills to a file the output names"),
  },
  "src/core/knowledge/access.ts": {
    KNOWLEDGE_LIMITS: physical("pages carry a cursor; a write past 16 KB is refused: split it"),
  },
  "src/core/knowledge/sources.ts": {
    SOURCE_TEXT_MAX_BYTES: physical("refused in words naming 32 KB; cite fewer lines"),
    SOURCE_FILE_MAX_BYTES: physical("refused in words naming 2 MB; a larger file cannot be cited"),
  },
  "src/core/models/piAccountLists.ts": {
    ACCOUNT_LIST_LIMIT_BYTES: physical("the read fails and is logged; the shipped catalog serves the account"),
  },
  "src/core/models/servedModels.ts": {
    CATALOG_READ_CEILING_MS: physical("the read fails as timeout and is logged; the shipped catalog serves"),
  },
  "src/core/notifications.ts": {
    NOTICE_BODY_LIMIT: outside("cut at a whole word with an ellipsis; the whole card stays in the app"),
  },
  "src/core/browsers/webPush.ts": {
    // RFC 8030, section 7.2: a push service need not take a body over 4,096 bytes.
    PUSH_PLAIN_LIMIT: outside(
      "the sender cuts the notification's body until it fits; the whole card opens on a press",
    ),
  },
  "src/core/phonePush.ts": {
    APPLE_PAYLOAD_LIMIT: outside(
      "a withdrawal names the pushes that fit, still-to-go ones first and the rest in the next; when Infinitary opens, the phone removes notifications for cards no longer on the stage or already seen; the widget's facts keep their counts and name the rows that fit, and the app's own record names the rest once it opens",
    ),
  },
  "src/core/observe/liveBuffer.ts": {
    LIVE_TEXT_MAX: physical("keeps the newest text; the session file has the turn once it ends"),
    LIVE_TOOLS_MAX: physical("keeps the newest 200 tools; the session file has the turn once it ends"),
  },
  "src/core/observe/transcript.ts": {
    TOOL_TEXT_LIMIT: physical("clipped with the omitted count; the session file keeps it whole"),
  },
  "src/core/orchestrator/changePresentations.ts": {
    GITHUB_STORY_BODY_LIMIT: outside("refused in words naming the limit; shorten the story or its text"),
  },
  "src/core/orchestrator/firstmateContext.ts": {
    RESOLVED_CONTEXT_LIMIT: record("the rest are counted; each task's record holds them (tasks by key)"),
    THREAD_CONTEXT_LIMIT: physical("older threads drop out uncounted; each card's thread stays on record"),
    CARD_EXCERPT_LIMIT: physical("clipped with an ellipsis; the card itself keeps the whole body"),
  },
  "src/core/orchestrator/githubGateway.ts": {
    READER_ANSWER_MAX: outside(
      "read again at the largest page that fits; refused in words naming per_page, one item or a narrower path",
    ),
  },
  // INF-6664's approved plan set 12 rows; the rows longest without a look come first, so the next beat carries the rest.
  "src/core/orchestrator/heartbeatHandoffs.ts": {
    STANDING_ROW_CAP: {
      rests: "consent",
      way: "the rest are counted as more, stay due and come on the next beat; each task's record holds them (tasks by key); raise the number in a change that says why",
    },
  },
  "src/core/orchestrator/scheduleTimes.ts": {
    MISSED_COUNT_CAP: physical("none in practice: a longer gap reads as 10,000 missed"),
  },
  "src/core/orchestrator/seat.ts": {
    FIRSTMATE_MAX_OUTPUT_TOKENS: record("the turn fails in words naming the 8192-token limit"),
    FIRSTMATE_MAX_MODEL_TURNS: physical("the turn ends saying it stopped after 40 model requests"),
    CLASSIFIER_MAX_OUTPUT_TOKENS: physical("a cut-short answer is still read for its option word"),
  },
  "src/core/orchestrator/seatOpening.ts": {
    OPENING_LIMIT_MS: outside(
      "a conversation takes seconds to open, and one that never answered held every later message; the opening ends, the message waits on the lane, and the failure card offers Retry",
    ),
  },
  "src/core/orchestrator/sharedAnswers.ts": {
    FILED_ANSWERS_MAX: physical("each past it is saved whole; the message names its file"),
    UNFILED_ANSWERS_MAX: physical("each past it is left out; the message names the read for it"),
  },
  "src/core/orchestrator/workflowEvidence.ts": {
    SHORT_READ_MAX_CHARS: physical("jobs past it are left out; the answer counts how many"),
  },
  "src/core/pi/settingsLines.ts": {
    LINE_VALUE_MAX: physical(
      "an area's line gives a longer value's length; the first mate reads it whole on the action's page",
    ),
    SAME_VALUE_MIN: physical(
      "nothing is lost: a shorter repeated value is said again, a longer one names the line that shows it",
    ),
  },
  "src/core/overflow.ts": {
    MESSAGE_EXCERPT_LIMIT: physical("spilled whole to a file; the excerpt carries a pointer to it"),
  },
  "src/core/panels/panelLog.ts": {
    PANEL_LOG_MAX_BYTES: physical(
      "the file moves aside to panels.old.log, replacing the one before; its lines are read there",
    ),
  },
  "src/core/panels/panelProtocol.ts": {
    PANEL_MESSAGE_MAX_BYTES: physical("refused in words naming the bound; the panel sends less"),
  },
  "src/core/personal/panelGraph.ts": {
    PANEL_FILE_CAP: physical("mount refused in words that do not name the bound"),
    PANEL_BYTES_CAP: physical("mount refused in words that do not name the bound"),
  },
  // The captain approved the plan that proposed 2 GB a panel (outside issue #623's plan, part 2).
  "src/core/personal/panelKeptFiles.ts": {
    PANEL_KEPT_FILES_MAX_BYTES: {
      rests: "consent",
      way: "the panel's oldest kept files go first, as context.files.keep's own words say; nothing is refused",
    },
    PANEL_KEPT_FILE_MAX_BYTES: physical(
      "matches HANDOVER_FILE_BYTES (1 GB); the keep is refused in words naming 1 GB, and the panel shows a smaller file",
    ),
    NAME_MAX: physical(
      "a card file's name holds at most 255 characters, as the Downloads a saved copy lands in do; refused in words naming the bound",
    ),
  },
  "src/core/personal/sequencesSkill.ts": {
    SEQUENCES_MAX_BYTES: physical("the built-in text serves; a feed line says the file is over 16 KB"),
  },
  "src/core/pi/cardBodyFile.ts": {
    MAX_CARD_BODY_LENGTH: physical("refused in words naming 64KB; emit a smaller card"),
    MAX_FILE_BYTES: physical("refused in words naming 64KB; emit a smaller card"),
  },
  "src/core/pi/validationEvidence.ts": {
    MAX_VALIDATION_TEXT_BYTES: physical(
      "refused in words naming the measured byte count and 1 MB limit; keep smaller excerpts or fewer text files",
    ),
  },
  "src/core/forge/authorStory.ts": {
    AUTHOR_STORY_MAX_CHARS: physical(
      "a longer description is read as holding no story, and the card stays as it is; its pull request page holds it whole",
    ),
  },
  "src/core/orchestrator/theirStory.ts": {
    MEDIA_MAX: physical(
      "a story's later pictures show as their words; its pull request page shows them all",
    ),
  },
  "src/core/pi/cardImages.ts": {
    MAX_PICTURE_BYTES: physical("refused in words naming 8MB; show a smaller picture"),
    MAX_DEMO_BYTES: physical("refused in words naming 16MB; shorten it or lower its quality"),
    MAX_SOUND_CLIP_BYTES: physical("refused in words naming 16MB; shorten it or lower its bitrate"),
    MAX_TYPEFACE_BYTES: physical("refused in words naming 8MB; name a smaller subset of the font"),
    MAX_DATA_FILE_BYTES: physical("refused in words naming 8MB; leave out what the card does not draw"),
  },
  "src/core/pi/cardLint.ts": {
    DECISION_ACTIONS_MIN: record("refused in words naming the count; add the other choice or send a note"),
    DECISION_ACTIONS_MAX: record("refused in words naming the count; keep the 2 or 3 that matter"),
    MIN_RENDERED_TYPE: record("refused in words; draw at most 750 units or use larger type"),
  },
  "src/core/pi/cardWidth.ts": {
    NARROW_COPY_LIMIT: record("none needed: it only picks width; a wide/full hint or setting widens"),
  },
  "src/core/pi/customApiCertificates.ts": {
    MAX_PEM_BYTES: physical("refused with a generic certificate sentence that names no bound"),
  },
  "src/core/pi/customApiFile.ts": {
    MAX_MODELS: record("the entry is shown as not read, as a malformed one is; a connection holds 100 models, as the form allows"),
  },
  "src/core/pi/customApiFileSource.ts": {
    MAX_FILE_BYTES: physical("the row says the file cannot be read and the last good reading stands; split or trim the file"),
  },
  "src/core/pi/customApiProtocol.ts": {
    CUSTOM_CALL_ID_MAX: physical("the check or turn fails in words; two ids this long fill a request's fixed 1 MiB, so choose another model or a proxy that shortens ids"),
    CUSTOM_TOOL_NAME_MAX: physical("the turn fails in words that name the limit; the model APIs refuse a longer tool name sent back, so the app stops after three such replies in a row"),
  },
  "src/core/pi/customApiTransport.ts": {
    MAX_BYTES: physical("a big request is refused as overflow so Pi compacts; big replies fail"),
    LIST_LIMITS: physical("fails in words (too slow, too large); models can be typed by hand"),
    CUSTOM_API_CHECK_LIMITS: physical("the check fails in words; Save paused without checking saves anyway"),
    CUSTOM_API_TURN_LIMITS: physical("the turn fails in words: stalled, timeout or oversized; no auto retry"),
  },
  "src/core/pi/ollamaProfile.ts": {
    OLLAMA_MIN_CONTEXT: physical("refused in words; choose a model with a larger context window"),
  },
  "src/core/pi/personalizeTool.ts": {
    SURFACES_CONTEXT_LIMIT: physical("the rest are a count; an unknown id is refused with every id"),
  },
  "src/core/placed/computerChoice.ts": {
    DIRECTIONS_BUDGET_CHARS: outside("whole directions past it are left out and counted on the question"),
  },
  "src/core/placed/loadJournal.ts": {
    JOURNAL_MAX_BYTES: physical(
      "the oldest lines drop so the file on disk stays small; the newest half is kept",
    ),
  },
  "src/core/placed/loadEnded.ts": {
    ENDED_KEPT_MAX: physical(
      "the oldest unkept runs drop so the saved file stays small while no home answers; their stretch reads Nothing recorded",
    ),
  },
  "src/core/placed/placedCopies.ts": {
    HAVE_MAX: physical("extra haves drop; the bundle then carries more history"),
  },
  "src/core/plugins/pluginSource.ts": {
    PLUGIN_FILE_CAP: physical("install refused in words naming both caps; ship a smaller panel"),
    PLUGIN_BYTES_CAP: physical("install refused in words naming both caps; ship a smaller panel"),
  },
  // A stop crosses in the load reading (`captureStopSchema`), and a held
  // program is frozen while its task is looked for (docs/macos-privacy.md).
  "src/core/privacy/captureWatch.ts": {
    CAPTURE_STOPS_MAX: physical(
      "one reading carries the newest 50 stops; an older one the home has not read yet goes untold, its program ended all the same",
    ),
    NAMING_LIMIT_MS: physical(
      "a program held paused for three seconds with no task found is stopped all the same, and its line goes to the general Activity",
    ),
    PROGRAM_NAME_MAX: physical(
      "a program's file name past 200 characters is cut on the task's line; the program is stopped the same way",
    ),
  },
  // A program held behind another's question is told by its stack alone (docs/macos-privacy.md).
  "src/core/privacy/heldInOpen.ts": {
    LOOKS_MIN: physical(
      "a stack read with under 10 looks says nothing, so a program not told yet stays untold and a told wait is looked at again",
    ),
    READ_LIMIT_MS: physical(
      "a stack read past a minute is given up and says nothing: a program not told yet stays untold and a told wait is looked at again",
    ),
  },
  "src/core/privacy/questionWatch.ts": {
    PRIVACY_WAITS_MAX: physical(
      "one reading carries 50 waits, those macOS still holds first; an ended one left out closes its line as no longer heard",
    ),
    PROGRAM_NAME_MAX: physical(
      "a program's file name past 200 characters is cut on the task's line; the program is held and stopped the same way",
    ),
    STILL_HELD_CHECK_MAX_MS: physical(
      "looks at a program held behind a question grow no further apart than two minutes, so its line closes within about that of its going on",
    ),
  },
  "src/core/program/programRunner.ts": {
    PROGRAM_PARTS_CAP: physical("a call past it waits until one of the program's open parts closes"),
  },
  "src/core/prompts/cardContract.ts": {
    CLAUDE_TOOL_DESCRIPTION_CAP: outside("none needed: the client's own cap; tests keep descriptions under it"),
  },
  "src/core/quota/grpcWeb.ts": {
    MAX_FIELD_NUMBER: outside("none needed: the format's own bound; a bad message reads as protocol"),
  },
  // What one reader's reading may carry onto an account's row.
  "src/core/quota/allowanceReader.ts": {
    MAX_WINDOWS: physical("more windows than a row has room for is no reading, and the row says so; the hub prints the ones it bounds"),
    MAX_ID: physical("a longer id is no reading, and the row says so; the hub prints a short id"),
    MAX_LABEL: physical("a longer label or plan is no reading, and the row says so; the hub prints a short one"),
  },
  "src/core/quota/fetchQuota.ts": {
    // INF-8652's approved plan: a Retry-After past 24 hours waits 24 hours, so a bad value cannot hold an account for days.
    CLAUDE_RATE_LIMIT_MAX_MS: {
      rests: "consent",
      way: "the account is asked again after a day; a person's Refresh asks at once",
    },
  },
  "src/core/quota/http.ts": {
    BODY_LIMIT_BYTES: physical("refused unread as oversized; the meter reads unavailable, reason named"),
  },
  "src/core/releaseNotes/catalog.ts": {
    MAX_HERO_WIDTH: physical("the release check lists it naming the cap; scale the picture down"),
    MAX_HERO_BYTES: physical("the release check lists it naming the cap; compress the picture"),
    MAX_HIGHLIGHTS: record("a stable takes exactly three picks; the captain chooses them"),
  },
  "src/core/routing/decisionKindClassifier.ts": {
    LIMITS: physical("clipped with ... for the classifier; the whole text stays on the task"),
  },
  "src/core/session/answerFiles.ts": {
    ANSWER_WHOLE_MAX_CHARACTERS: outside(
      "saved whole in the task's temporary folder; the crewmate reads the file it names",
    ),
  },
  "src/core/session/personalSet.ts": {
    PERSONAL_SET_BUDGET_BYTES: physical(
      "the set travels in one frame; a skill past it stays out whole and the home's log names it",
    ),
  },
  "src/core/sharing/sharingService.ts": {
    DIAGNOSTICS_PENDING_CAP: physical("none yet: a new event past it is silently dropped"),
    CONTRIBUTION_PREVIEW_LIMIT: physical("the viewer shows 20 in full and counts the rest"),
  },
  "src/core/storage/cardEvidenceStore.ts": {
    CONVERTED_TASKS_MAX: physical(
      "the least recently read task's card evidence is let go and checked again at its next read",
    ),
  },
  "src/core/storage/inboxStore.ts": {
    INBOX_BACKOFF_CEILING_MS: record("retried every 15 minutes, forever, until the provider answers"),
    // The captain's "after the third identical failure" (INF-3714, direction A).
    STUCK_REFUSAL_LIMIT: {
      rests: "consent",
      way: "the lane stops retrying and the first mate is told once: a steer, a fresh conversation or another model goes on",
    },
    // INF-9988 part 6: "a lane whose turn was running at two unexpected ends in a row" is held.
    CRASH_HOLD_LIMIT: {
      rests: "consent",
      way: "the lane stops replaying its turn and the first mate is told once: a steer, a fresh conversation or another model goes on",
    },
  },
  "src/core/storage/logFold.ts": {
    LOG_LIMIT_FRAMES: physical(
      "none needed: the save that finds the record's log this long folds it back itself, as SQLite does at 1,000",
    ),
  },
  "src/core/storage/scheduleStore.ts": {
    RUN_RETENTION_CAP: physical("the oldest settled runs are deleted for good"),
  },
  // A saved picture is read back from its session file; one read costs the same
  // however short it is (docs/architecture.md, "Pictures in an open conversation").
  "src/core/storage/savedPictures.ts": {
    LEFT_IN_FILE_MIN: physical(
      "a picture under 16 KB of base64 stays in memory whole, and every read of it answers the same",
    ),
  },
  "src/core/storage/sessionReader.ts": {
    OPENINGS_MAX: physical("the file remembered longest is let go and its first line read again at its next listing"),
  },
  "src/core/storage/sessionTurns.ts": {
    PLACES_MAX: physical("the least recently read file's place is let go and its turns read from its start again"),
  },
  "src/core/tasks/crewActions.ts": {
    ACTION_TEXT_MAX: physical("clipped with an ellipsis; the session file keeps the whole call"),
    FOLLOWED_MAX: physical("the least recently read file is let go and read again from the start"),
  },
  "src/core/tasks/captainPrompts.ts": {
    PROMPTS_KEPT_MAX: physical("the least recently read session's prompts are let go and read again from its file at its next read"),
  },
  "src/core/tasks/crewTranscript.ts": {
    CAPTAIN_SENT_MAX: physical("the least recently read task's captain's words are let go and read again from its transcript at its next read"),
    FOLLOWED_MAX: physical("the least recently read is let go and rebuilt at its next read"),
    LIVE_TEXT_MAX: physical("keeps the newest text; the session has it all after the next call"),
  },
  "src/core/tasks/crewTurnSpans.ts": {
    SPANS_KEPT_MAX: physical("the least recently read file's turns are let go and worked out again at its next read"),
  },
  "src/core/tasks/taskProtocol.ts": {
    SEARCH_LIMIT: physical("older matches drop out unnamed; type more words to narrow"),
  },
  "src/core/tasks/taskTimeline.ts": {
    WORDS_TASKS_MAX: physical("the least recently read task's card words are let go and read again at its next read"),
  },
  "src/core/tasks/taskGraph.ts": {
    MAX_HIERARCHY_WALK: physical("none yet: the ancestor walk stops silently at 64"),
  },
  "src/core/tasks/taskQuery.ts": {
    TASK_QUERY_DEFAULT_LIMIT: physical("the answer says N of total; pass a larger limit, up to 100"),
    TASK_QUERY_MAX_LIMIT: physical("the answer says N of total; narrow by project, status, text, parent"),
  },
  "src/core/tasks/timelineCompaction.ts": {
    TIMELINE_CAP: physical("the oldest fold into one counted head; their words are gone"),
  },
  "src/core/usageReport/sessionWords.ts": {
    WORDS_TEXT_MAX: physical(
      "the part keeps its first and last 4,000 characters or so with a mark between; the task's session records keep it whole",
    ),
    WORDS_ARGUMENTS_MAX: physical("the call's arguments go as their cut JSON text; the session records keep them whole"),
    CURSORS_MAX: physical("the least recently read file is let go and read back from its end at its next turn"),
  },
  // The captain's approved plan for the organization's collector (org-telemetry):
  // kept batches up to 7 days or 100 MB, an error's message cut at 1,000 characters.
  "src/core/usageReport/managedSpool.ts": {
    SPOOL_MAX_AGE_MS: {
      rests: "consent",
      way: "the oldest batches are dropped and the collector gets their count once a send gets through; raise the number in a change that says why",
    },
    SPOOL_MAX_BYTES: {
      rests: "consent",
      way: "the oldest batches are dropped and the collector gets their count once a send gets through; raise the number in a change that says why",
    },
  },
  "src/core/usageReport/orgTelemetry.ts": {
    ERROR_MESSAGE_MAX: {
      rests: "consent",
      way: "the message goes cut; the task's record and the app's log keep the whole error",
    },
  },
  // The approved plan's audit stream part (audit-browser-integrations): an
  // integration call's input cut at 2,000 characters, as the usage report cuts
  // a call's arguments. Its shell command part (audit-shell-commands) cuts a
  // command's text the same way.
  "src/core/usageReport/auditFormats.ts": {
    AUDIT_INPUT_MAX: {
      rests: "consent",
      way: "the input goes as its first 2,000 characters of JSON; the call itself runs with the whole input",
    },
    AUDIT_COMMAND_LEAVES_MAX: {
      rests: "consent",
      way: "the command goes as its first 2,000 characters, keys hidden; the command itself runs whole",
    },
  },
  "src/core/usageReport/usageReportFormats.ts": {
    WORDS_ATTRIBUTE_MAX: physical(
      "the prompts keep their first messages and the replies their last; the session records keep every message",
    ),
  },
  "src/core/videoFormat.ts": {
    MAX_DEMO_LONG_SIDE: physical("refused in words naming 1920 by 1080; scale it down"),
    MAX_DEMO_SHORT_SIDE: physical("refused in words naming 1920 by 1080; scale it down"),
  },
  "src/core/workspace/projectLocator.ts": {
    MAX_RESULTS: physical("the rest drop unnamed; a fuller name narrows the search"),
  },
  "src/core/workspace/savedWorkRefs.ts": {
    MAX_REFUSED: physical(
      "a project whose folder git cannot write, such as on a full disk, is tried again at the next launch",
    ),
  },
  "src/core/workspace/taskBranches.ts": {
    // The captain's approved branch-naming plan chose 48 for a title's slug.
    SLUG_MAX: {
      rests: "consent",
      way: "the slug is cut at a hyphen; the first mate writes the task's branch name instead",
    },
  },
  "src/core/workspace/worktreePool.ts": {
    MAX_IDLE_AGE_MS: physical("the idle slot is retired; the next task builds a fresh copy"),
  },
  "src/core/workspace/worktreeSeeds.ts": {
    MAX_IDLE_AGE_MS: physical(
      "the kept checkout is retired; the next new copy of that project checks it out again",
    ),
  },
  "src/core/listings/shareGitHub.ts": {
    PAGES_MAX: physical(
      "GitHub holds at most 2,500 comments on a pull request, and the only other list read is one listing branch's own pull requests; a list past 5,000 entries is read no further",
    ),
  },
  "src/core/homeMove/reach.ts": {
    OFFERED_MAX: outside(
      "as many as a link carries, since installed readers refuse more; the computer's own last addresses drop first and every Tailscale one stays",
    ),
  },
  // On Linux every task program shares one memory ceiling below the computer's
  // memory (docs/helper.md, "Task programs in groups of their own").
  "src/core/crewGroups.ts": {
    // The approved plan for #480 keeps at least 1.5 GiB back for the app and the desktop.
    RESERVE_FLOOR_BYTES: record(
      "task programs past the ceiling are slowed, and stopped one at a time only if slowing fails; their crewmate is told and runs less at once",
    ),
    MAX_LAUNCHED: physical(
      "the oldest program's name is forgotten; a hold or stop in its task is still told, as one of its programs",
    ),
    // Half of the limit already set around the session, so systemd-oomd judges the
    // crew's group while it still counts its memory as scanned: 25% where Ubuntu sets 50% (docs/helper/memory-guard.md).
    OOMD_LIMIT_SHARE: outside(
      "systemd stops one crew program instead of the app; its crewmate is told and can run it again",
    ),
    // systemd-oomd's own default, read only when a watched group names no limit of its own.
    OOMD_DEFAULT_LIMIT: outside(
      "a computer that sets its own limit is read from systemd, and the crew's limit follows it",
    ),
  },
  "src/core/placed/crewMemory.ts": {
    CREW_EVENTS_MAX: physical(
      "the oldest events leave the reading; each was already told to its crewmate once",
    ),
  },
  "src/core/placed/windowsProcesses.ts": {
    PORT_READS_MAX: physical(
      "messages past it wait on the crew job's port for the next look, five seconds later",
    ),
  },
  "src/core/silence/record.ts": {
    UNTOLD_MAX: physical(
      "the oldest wake or restart Activity was never told of leaves the file; guard.log keeps its line",
    ),
  },
  "src/core/cardLinks/linkPreview.ts": {
    POST_TITLE_MAX: outside("the share service refuses a longer title for a link's preview; a longer name is cut with an ellipsis, so share under a shorter one"),
    POST_DESCRIPTION_MAX: outside("the share service refuses a longer description for a link's preview; the app's own sentences are far below it"),
  },
};
