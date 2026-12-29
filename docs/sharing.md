# The two switches

Roadmap 1.4.
Diagnostics was turned on by default by the captain's decision of 2026-09-22 ("on from the first cask ... opt-out, disclosed in the notice") and, the same day, widened from one anonymous daily count to the event set below with a random install ID (captain: "i need accurate accounting for user funnel and retention").
This page is the one home for what may leave this machine for us, and the code that keeps the promise.
[Infinitary’s privacy policy](https://getinfinitary.com/privacy/) is the published policy for Diagnostics and phone notifications.
Settings → General → Sharing on the computer and Settings → This phone → About on the phone link it (`PRIVACY_POLICY_PAGE` in `src/shared/sitePages.ts`); the policy is published in English only.
It does not cover Contribution, which stays hidden and off until approved terms are published.
Until then this page and the alpha notice (`packaging/alpha-notice.txt`) are what describe the build.

## The promise, in code

Two switches on Settings → General → Sharing are the only switches that send anything to us, and no feature is gated on either:

| Switch | Default | What leaves | Where it goes today |
| --- | --- | --- | --- |
| Diagnostics | **On** - the switch is the opt-out | The allowlisted events below, each with the app version and a random install ID, and nothing else | The endpoint Infinitary Labs, Inc. operates, whose ids a release build carries; a source or dev build has none and sends nowhere |
| Contribution | Off | Redacted records of the first mate's own decisions: the R2 `decided` task events, in the shapes the corpus export packages, run through the same redaction | Nowhere yet. The switch is absent from every build until the terms are published (`DATA_TERMS.published`), and there is no sender - the seam is `contributionSender` on the service |

Whatever the switches say, the update check an installed copy already makes carries a yes/no active mark ("The update check's active mark" below), and the section says so in a line under them.
Two other things reach a service of ours.
One is a card notification for a paired phone that turned them on, sealed under that phone's key so we cannot read it, through the push relay (`docs/phone-push.md`, and the draft terms' section 2).
The other is a card the person shares as a link, which leaves only on their press of Create link or Update link, sealed under the link's own key so we cannot read it, to the share service, and ending the link deletes it (`docs/card-links.md`, "Sharing from the app").
With it goes the link's preview,
unless the person turns it off:
the picture and title they saw in the panel,
which name them and the kind of card,
and which the share service can open only while it answers a request for the link (`docs/card-links.md`,
"Preview in posts and chats").
Before that press, a card's menu asks the share service only whether it takes links, carrying nothing of the card, and only as the menu opens.
Those two are the services of ours a person's work passes through, and neither can open what it keeps or forwards, except that preview.
When built-in Tailscale is turned on in Settings → Devices (off by default), Tailscale's log upload stays off (`ts_omit_logtail`), while Tailscale's coordination server learns the device's name, addresses and online times.
A `/feedback` report is not a switch: the person reads it whole and publishes it themselves, as a public issue on Infinitary's own project (`docs/feedback.md`).
Sharing a panel or runbook is not a switch either: the person reads every file and the listing on a card and publishes them with their click, under their own GitHub account (`docs/listing-share.md`).
A phone's Report is not a switch either: the person sends one report of a model's words, as typed facts and never the words ("A report of a model's words" below).

### The policy: no personal data, no user content

`src/shared/diagnostics.ts` is its one code home.
Three rules:

1. **A closed, code-defined event set.**
   An event is a name in `DIAGNOSTIC_EVENTS` and nothing else.
2. **Allowlisted fields of three types.**
   An event's data is exactly the fields its entry declares, plus the app `version`.
   A field is an `enum` of code words, a `boolean` or a finite `number`; the version is checked as a version string.
   There is no free-form string type, so no text a person wrote or a machine names - a conversation, a prompt, code, a card, a task or repository title, a path, an account, an email, a host name - can ride any event.
   An error's message never leaves; only its kind.
3. **One identifier: the random install ID.**
   It is called random, not anonymous: it names no person, but it does tell one install's events apart; the published words should say random too.
   A random (version 4) UUID from `crypto.randomUUID`, minted at boot the first time Diagnostics is on, derived from nothing about the person or the machine.
   Turning Diagnostics off drops it (and everything waiting); turning it back on mints a new, unrelated one.
   It is what lets daily and weekly actives, the first-run funnel and retention count per install.
   The update check reads the release feed whatever the switches say, and carries no identifier: the Mac updater library's own per-install ID is neither sent nor kept (`docs/alpha.md`, "Update channels"), and its active mark (below) is a yes/no, not an ID.

The check is `diagnosticDataViolation`; `buildDiagnosticBody` refuses to build anything that fails it, and the wire client re-checks every body it is handed against the whole shape (`diagnosticBodyViolation` in `src/core/telemetry.ts`), so nothing outside the policy leaves even through a caller that builds its own.
Widening what leaves is an edit to the allowlist, reviewed, and moves `diagnostics.test.ts`'s expectation, the alpha notice and this page together.

### The update check's active mark

The first answered read of the release feed each Pacific day carries one header, `Infinitary-Active: day`, and the first of each Pacific month `Infinitary-Active: day, month`, whatever the Diagnostics switch says.
It lets Infinitary Labs count the copies in use when Diagnostics is off: the download server passes each mark on as one count with no address, ID or version, stores nothing, and counts nothing for a request without a mark.
Days and months are Pacific, the stats page's own day, so a copy counts at most once a day there.

- `src/core/update/activeMark.ts` owns it: `createActiveMarks(dataRoot)` answers the mark the next read carries, or none once the day is marked.
  The copy keeps only the last day and month it marked, in `active-mark.json` in the data root, written once the server answered; a failed or offline read, or a missing feed, leaves the mark for the next read.
  There is no counter, no ID and no time of day.
- Only an installed copy sends it, and only to the download server: a direct Mac copy's feed read (`src/main/host/macUpdates.ts` sets it on the update library's request headers for the check alone, so a download never carries it), and a Linux package's or an installed Windows copy's read of the builds file, never its fallback to the tap.
  The server counts a mark by the path read, so a Windows copy reads the builds file as `infinitary-builds.json?system=windows`, the same file, and is counted apart from Linux, which reads it with no query.
  A Homebrew copy reads its tap on GitHub, and a development, source or test run marks nothing.
  The project's own checks that open a packaged copy with a fresh data folder (`scripts/check-app-launch.sh`, `scripts/check-user-data-dir.sh`, the Linux package checks' and the Windows journeys' `tests/installed/installedApp.ts`, and `windows.yml`'s check job, which runs `node tests/helpers/activeMark.ts` on the person's own data folder before its install opens the app) write today's `active-mark.json` there first, so they are never counted.
  The Windows update journeys read the clean machine's own feed, so their marks reach no count.
  So does a journey's emulated installed build (`launchApp`'s `packaged` launch in `tests/e2e/launch.ts`, through `tests/helpers/activeMark.ts`), which reads the real builds file as a Linux copy on any computer.
- `src/core/update/activeMark.test.ts`, `src/core/update/updateChecker.test.ts` and `src/main/host/macUpdateFeed.test.ts` hold the days, the months, the read it rides and the reads it never rides.

Settings → General → Sharing says it in a line under the switches, and the alpha notice and the privacy policy say it too.

### An update from GitHub's copy

A direct Mac copy,
a .deb,
.rpm or AppImage copy and a Windows copy fetch an update's file from GitHub when our download host crawls,
breaks off or cannot be reached (`docs/alpha.md`,
"An update that crawls").
GitHub then sees the network address the request comes from, as our download host otherwise does, and the file asked for, which names the version and the kind of computer.
It happens only inside an update the person started, or one that follows the version of the computer they control, and it covers the test of GitHub's speed, which reads the start of the file.
The request carries no ID, no active mark and no content; no switch covers it, since it is part of the update.

### The events

Every event also carries `version` (the app version) and the install ID.

| Event | Fields | When |
| --- | --- | --- |
| `app_launch` | - | Every launch |
| `main_agent_turn_end` | `trigger`: `captain` \| `operation` | A first mate turn ended without an error - the daily-active signal (`captain` = the person asked; `operation` = the app's own work woke it) |
| `main_agent_turn_failed` | `trigger`: `captain` \| `operation`; `reason`: `sign_in` \| `time_limit` \| `provider` \| `no_session` \| `error` | A first mate turn failed; the kind of failure only |
| `ftue_first_launch` | - | The first launch |
| `ftue_gate_shown` | - | The first-run gate asked to connect a subscription |
| `ftue_signed_in` | - | The first subscription that can answer closed the gate |
| `ftue_first_turn` | - | The person's first message to the first mate |
| `ftue_first_spawn_started` | - | The first crewmate started work |
| `ftue_first_spawn_succeeded` | - | The first crewmate reported back |
| `ftue_first_disposal` | `outcome`: `landed` \| `merged` \| `released` \| `answered` \| `settled` \| `finished` \| `cancelled` \| `discarded` \| `failed` \| `superseded` | The first crewmate's task closed |
| `card_link_created` | - | Create link made a link, whichever window or phone pressed it; nothing of the card or the link ("Cards shared as links" in `docs/card-links.md`, "What is counted") |
| `ios_launch` | `device`: `iphone` \| `ipad` \| `android_phone` \| `android_tablet` | The phone app started |
| `ios_opened` | `device` | The phone app came to the front |
| `ios_ftue_joined` | `device` | The phone joined its computer |
| `ios_ftue_first_message` | `device` | The phone's first message to the first mate (the computer derives it from the first `ios_message_sent`) |
| `ios_message_sent` | `device` | The phone sent the first mate a message |
| `ios_card_answered` | `device` | The phone chose an action on a card |
| `ios_scene_level` | `device`; `level`: `full` \| `light` \| `lean` | An Android phone's crew scene settled at a quality level |
| `output_reported` | `device`; `reason`: `offensive` \| `sexual` \| `violent` \| `other`; `place`: `card` \| `reply`; `writer`: `firstmate` \| `crewmate`; `provider`: a catalog provider id as a code word \| `custom` \| `unknown` | A person sent a report of a model's words from a phone's Report sheet; it goes whatever the switch says ("A report of a model's words") |

The `ftue_*` events are the first-run funnel: each goes at most once per install, the first time it happens.
The milestone is kept on the row even while Diagnostics is off - a local fact - so turning it on later never reports an old step as new.

### A phone's events

The captain's choice on INF-2631: the phone app (Infinitary on iPhone and iPad, `docs/ios.md`, or on an Android phone) sends nothing to the endpoint itself; it hands its `ios_*` events to the computer it is paired with, and the computer sends them under the computer's own Diagnostics switch and notice.
Nothing about this shows on the phone.

- The phone keeps a short queue of what happened (`PhoneDiagnosticsQueue`) and hands it over the connection on `inf:settings:sharing:phone` only when the computer runs major 14 or later, or its welcome names the older `phone-diagnostics` change, and its access is full (`PHONE_DIAGNOSTICS_SINCE`); an older computer, or a read-only one, gets nothing and the queue is dropped.
- The connection names the asking phone (`view` on the captain actor), and only a paired phone may hand one; `SharingService.recordPhone` keeps it only while Diagnostics is on, the notice was answered and the build has a destination - otherwise it is dropped, never held for later.
- Each phone gets its own random install ID on its first event, kept on the row under `phones` by device; turning Diagnostics off drops every phone's ID, and removing a phone, or a phone leaving, drops its ID and what of it waits.
- The phone's events are members of the event set named `ios_*` in `src/shared/diagnostics.ts`: `ios_launch` (the app started), `ios_opened` (it came to the front), `ios_ftue_joined`, `ios_ftue_first_message`, `ios_message_sent` and `ios_card_answered`; each carries only the device kind (`device`) and the app version, never the message, card or task.
- An Android phone's events are named `ios_*` as well, with the kind `android_phone` or `android_tablet` (`PHONE_DEVICES`), and go only to a computer that lists `android-system` (`src/shared/contract-changes/android-system.md`); the kind is all that tells the two phone apps apart.
- So far the Android app hands one event, `ios_scene_level`: the quality level its crew scene settled at (`level`: `full`, `light` or `lean`, `PHONE_SCENE_LEVELS`), once the level has held for twenty seconds, and only to a computer that also lists `phone-scene-level` (`src/shared/contract-changes/phone-scene-level.md`).
  It is the one phone event with a field besides the kind; it carries nothing about the crew, the cards or the work.
- A phone event goes out with hostname `ios`, title `Infinitary`, the url `app://infinitary-ios/<event>`, the phone app's version and the phone's install ID; the `ios_ftue_*` steps go once per phone ID.

### A report of a model's words

The captain's choice on INF-14415 ("Privately to Infinitary Labs, typed facts only, no words"): Google Play asks an app whose AI writes content to let a person report offensive output without leaving the app, so the phone apps offer Report, and a report reaches Infinitary Labs as a few typed facts.

- On Android, iPhone and iPad, Report sits in a card's top bar, on a card the first mate or a crewmate wrote, and in the long-press menu of the first mate's reply on the home screen; the app's own cards have none.
  The desktop app has no Report and keeps `/feedback`.
- The sheet asks why (Offensive or hateful, Sexual, Violent or dangerous, Something else) and lists, before Send, exactly what goes and what never does; Send waits, saying why, while the computer is out of reach, needs an update, or cannot send.
- The phone asks its computer for the preview on `inf:settings:sharing:report-preview` and sends on `inf:settings:sharing:report`; only a paired phone may ask either (`src/core/phoneAsks.ts`), and only of a computer that lists `output-report` (`src/shared/contract-changes/output-report.md`).
- The computer adds who wrote the words and the kind of model connection (`src/core/sharing/outputReport.ts`): `firstmate` for a reply or a first mate card, with the first mate's model now; `crewmate` for a crewmate's card, with its task's newest session; the provider as its catalog id in code words, `custom` for a custom connection, whose own name never goes, or `unknown`.
- `SharingService.sendReport` sends one `output_reported` event at once: the device kind, the reason, the place (`card` or `reply`), the writer, the provider and the app version, under a random ID made for that report alone, never an install ID, so it ties to no other event.
  It goes whatever the Diagnostics switch says, since the person read it and pressed Send; `disableDiagnostics` stops it ("The administrator's policy"), and a build with no destination sends nowhere; the sheet says which.
- A report the endpoint refuses is never kept to go later: the sheet says it did not go through, and Send works again.
  A sent report joins the computer's viewer under "sent".
- The words, the card, its task, the person's work and names, and every install ID never go.
- The sent sheet points to `/feedback` for anyone who wants to say more, which they write and publish themselves.
- The sample shows Report as well, and its Send says the sample sends nothing.
- Reports land on the same endpoint as Diagnostics, where Infinitary Labs reads them by reason, writer and kind of model.

### The administrator's policy

An organization's administrator can turn Diagnostics off on a computer it manages with `disableDiagnostics` (`docs/managed-policy.md`), read from that computer's own policy, since Diagnostics leave only from the computer that keeps the first mate.
While it holds, `SharingService` drops the install ID, every phone's ID and everything waiting, keeps and sends nothing, a phone's report included, and refuses turning the switch on with a reason naming the organization (`PolicyLocked`), while turning it off is taken and holds after the policy lets go; first-run milestones are still kept, as local facts.
The view says Diagnostics is off with no ID (`diagnosticsLocked`), so the first-launch notice does not show, and Settings > General's row shows Off with the policy's source in place of the switch.
The switch keeps the person's own choice: once the policy lets go, a switch they left on sends again under a new install ID, unrelated to the old one.

### What the app reads and never sends

Infinitary Labs never receives anything the app reads from another tool's sign-in; Diagnostics' fields are enums, booleans and numbers only and the wire client re-checks every body, so no such value can ride an event.
For the Claude subscription the app reads Claude Code's saved sign-in on the person's own computer, the Keychain item `Claude Code-credentials` or `~/.claude/.credentials.json`, and `~/.claude.json` (the account's email, account ID and organization ID), only to ask Anthropic for the allowance and to label the account in the app (`src/core/claude/claudeQuota.ts`, `docs/quota.md`).
The token goes only to Anthropic's own allowance request; a SHA-256 of it exists only in memory to tell one sign-in from another, and the email and IDs stay on the computer, shown in the app.
Each Claude sign-in renewal leaves one line in `logs/claude-renewals.jsonl` in the app's data folder on the computer that ran it, newest 200 kept and never sent: typed outcomes, the account's internal id, the client's version and the client's own refresh lines with tokens and email addresses removed (`docs/claude-renew-probe.md`, "The record").
Each failed try at a direct Mac copy's update leaves one line in `logs/update-failures.jsonl` in the app's data folder on that computer, newest 200 kept and never sent: typed facts, both versions and the error's own words with the updater's loopback address, any address's sign-in and query, the home folder, secrets and email addresses removed; a followed version's report to its home carries only the typed words (`docs/mac-installation.md`, "When an update does not go through").
The voice log,
`logs/voice.log` in the app's data folder on the computer that dictates,
keeps where speech runs and the adapters, speech library providers and graphics card check that decided it,
and each failure of the speech library,
the voice helper's move to another graphics card,
the voice helper or a transcription with its error's own words,
never audio or words heard,
and is never sent;
past 1 MB it moves aside to `voice.old.log` (`docs/architecture.md` section 8,
"Where speech runs").
Each change of an administrator policy source leaves one line in `logs/policy-changes.jsonl` in the app's data folder on that computer, newest 1,000 kept and never sent: typed states and reasons, the source's location and kind, the first key at fault, and each program the read started with its outcome and milliseconds, never a policy value (`docs/managed-policy.md`, "Reading each source").
Other providers' sign-ins live in the app's own folder, never in another tool's.
The published privacy policy should say this in the person's words (a gap those words still owe); a change that reads another tool's files, or sends one of these values anywhere, moves this section, the policy and the notice together.

### The shared list

The public list of shared panels and runbooks is one static file GitHub serves from this project's `registry` branch (`docs/public-ci.md`, "The registry").
The first mate's computer asks for it once a day, and when a person opens it in Settings, Community, looks at an item there or adds from it (`docs/personal-panels.md`, "Adding a listed one").
The request is a plain GET: no account, no sign-in, no identifier, no count and nothing of the search, whose words are matched on this computer.
Its headers of the app's own are `User-Agent: infinitary` and, once a list was read, `If-None-Match` with the version GitHub gave that list, so an unchanged list is not sent again.
That version is of the file, the same for every install that read it.
GitHub sees the address it comes from; nothing reaches a service of ours, and no switch covers it.
`src/core/plugins/listingIndex.test.ts` holds the request to that.

### The body, exactly

Each event is one POST to the endpoint's `/api/send`, Umami's event shape, with this body and nothing more (`buildDiagnosticBody`):

```json
{
  "type": "event",
  "payload": {
    "website": "<the endpoint's site key>",
    "hostname": "app",
    "title": "Firstmate 3000",
    "url": "app://firstmate-3000/<event>",
    "name": "<event>",
    "data": { "<field>": "<allowlisted value>", "version": "<the app version>" },
    "timestamp": <when it happened, whole seconds>,
    "id": "<the random install ID>"
  }
}
```

The request's `User-Agent` is `firstmate-3000/<version> telemetry` (it passes Umami's bot check) and it carries no cookie.
The site key is the endpoint's routing key, the same in every copy of a build.
The timestamp is the event's own time, so an event that waited (for the notice, or offline) lands on the day it happened; the endpoint sees the arrival time anyway.

`id` is how the install ID becomes Umami's session.
The endpoint runs Umami 3.1.0 (its tracker and its bundles say so), whose `/api/send` sets `sessionId = uuid(website, id)` when `id` is present and stores `id` as the session's `distinctId` - so one install is one session for as long as Diagnostics stays on, whatever its network.
(Umami 3.4 folds the address, user agent and a monthly salt into the session as well, so after an upgrade per-install counting would read `distinctId`, which every event still carries.)
The address a request comes from is the endpoint's configuration to drop, not the app's.

### Four rules the code keeps, each with its test

1. **Nothing sends before the person has been told.**
   On the first launch a notice under the input (`src/renderer/src/app/DiagnosticsNotice.tsx`) says what goes and offers "Turn off" beside "OK".
   It shows while the switch is on, the build has a destination and the person was never shown what Diagnostics sends (`viewedAt`), launch after launch, until it is answered.
   Events recorded before then wait on the row; "OK" stamps `viewedAt` and they go, oldest first.
   "Turn off" is the opt-out, and nothing is ever sent.
   Both choices keep the notice open and hold competing actions until the save answers.
   A refused save keeps its reason beside the last saved Diagnostics state, re-read through the shared `SettingSave` writer, even if a partial write has made the notice no longer due.
   If that re-read fails too, the notice says so and offers another attempt here; it never presents the last confirmed state as newly verified.
   A successful retry dismisses the notice, and saved sharing pushes still update whether it is owed.
   Opening the payload viewer in Settings stamps it too.
   The cask's caveats and every public release's notes carry the same disclosure before the first launch (`packaging/alpha-notice.txt`).
2. **Only what was shown, in order, until accepted.**
   `record` puts an event on the row's `pending` list; one send is on the wire at a time, and an event leaves the list only once the endpoint accepted it.
   A refusal (offline, the endpoint down) stops the run until the next event or the hourly retry (`DIAGNOSTICS_RETRY_MS`), across relaunches.
   At most `DIAGNOSTICS_PENDING_CAP` events wait; past it a new one is dropped, so the funnel's beginning is what stays.
   The viewer's "waiting to send" is those events built by the same function, so it is byte for byte what the wire carries; the most recent sent ones stay listed under "sent".
3. **The opt-out stops everything.**
   Off, `record` builds and keeps nothing, the install ID is gone and what waited is dropped.
   A row someone wrote "off" stays off across upgrades and relaunches, and a `sharing` row that exists but cannot be read counts as off, never as the default (`SettingsStore.getSharing`).
   Setting `INFINITARY_TELEMETRY` to `0`, `false` or `off` in the app's environment (`resolveTelemetryConfig` in `src/core/telemetry.ts`) also empties the destination, so nothing is built or sent whatever the switch says; this is the opt-out for a person who wants it fixed before the first launch, and a build with no destination keeps nothing either.
   It does not stop the update check's active mark, which has no switch ("The update check's active mark"), or a report a person sends from a phone, which is not Diagnostics ("A report of a model's words"); the environment opt-out stops a report too, since it empties the destination.
4. **The switch is the core's.**
   The `sharing` settings row is written only by `SharingService` (`src/core/sharing/sharingService.ts`) and pushed whole as `inf:sharing` on every write, the way the captain's preferences travel.
   A relaunch reads the row; a fresh window profile cannot forget it.

## How it is built

- `src/shared/diagnostics.ts` is the allowlist and the policy check.
- `src/shared/sharing.ts` is the shape: `DATA_TERMS` (`published`, `file`, `version`), the row (`enabled`/`viewedAt`/`sentAt` per channel, Diagnostics' `installId`, `milestones` and `pending`, which default so a row from before them parses, plus the one-time ask), `DEFAULT_SHARING` (Diagnostics on, Contribution off), the view the window renders, the preview (`PROTOCOL_VERSION` 1.22.0).
- `src/core/telemetry.ts` is the wire: `buildDiagnosticBody`, `diagnosticBodyViolation` and a client whose one verb is `send(body)`, refusing any body outside the policy and resolving whether the endpoint accepted it.
- `SharingService` is the one writer and the one caller of the wire: `start()` (once at boot, from `startHomeSharing` in `src/core/sharing/homeSharing.ts`, which also follows the administrator's policy) mints the install ID on a first launch, records `app_launch` and sends what an earlier run left; `record(event)` is the one way in; `close()` stops the retry and drains the wire on quit.
  The last `DIAGNOSTICS_SENT_KEEP` sent events stay inspectable for the session.
- The events come from four seams, each passing no content: the first mate's `onTurnSettled` (who the turn answered and, failed, only `turnFailureReason`'s kind, classified from the raw message in `firstmateTurn.ts`); `FirstRunService`'s `onStep` (gate shown, first sign-in, first turn); `crewMilestoneFor` on the `broadcastEvent` seam (a crewmate's `task_started`, its first `task_report`, its work task closing); and `CardLinksDeps.created` (a link Create link made, `docs/card-links.md`, "What is counted").
  The contribution backlog is `TaskService.decisionBacklog` (the `decided` events newer than the last send), redacted with `redactDeep` on the way to the viewer and the sender alike.
- The channels are `inf:settings:sharing:get|set|viewed|preview|ask|phone|report-preview|report` on the core surface (`phone`, `report-preview` and `report` are reached only by a paired phone); the push is `inf:sharing`.
- The window is `src/renderer/src/settings/SharingSection.tsx`: the rows, the "What would leave this computer" viewer (the install ID, what waits, what went, and every event and field the allowlist has, read from the allowlist itself), "The terms" (the file this build ships, bundled with `?raw`, shown only once `DATA_TERMS.published` is true - the draft is not in force, so an alpha build shows no terms and the row, the viewer and the alpha notice describe it), and the ask panel `SharingAsk` at the top of Settings while an ask is pending.
  The first-launch notice is `DiagnosticsNotice`, in the design skill's strip under the input (`components/voice/VoiceInput.prompt.md`, "Under the pill").
- The ask (terms §6) is `SharingService.noteLocalModelEnabled()`: the seam the local model's own enablement calls, once, under published terms.
  No local model option exists yet, so nothing calls it today; when one lands, its enablement is the one caller.
  "Not now" is a full answer and the app never asks again on its own.

## Evidence

- `src/shared/diagnostics.test.ts`: the policy over the allowlist - only enum/boolean/number fields, code words for every name and value, the exact event set field by field, and refusals of free text, unknown fields and events, and an odd version.
- `src/core/telemetry.test.ts`: every body the allowlist can produce (every event, every value) checked key by key; the builder's refusals; the wire refusing a widened body unsent.
- `src/core/core.connection.phonePush.test.ts`: a paired phone's event reaching a stand-in endpoint under its own ID, nothing while off, a new ID after, the window refused, and removal dropping the ID.
- `src/core/core.connection.outputReport.test.ts`: a paired phone previewing and sending a crewmate card's report, which reaches a stand-in endpoint as typed facts with Diagnostics off; the app's own card, a card never kept, a request carrying words and the window refused.
- `src/core/sharing/outputReport.bounded.test.ts`: every order of up to four of a report, the switch, the notice, other events, the policy and the endpoint's answer, with an address and without, sends a report once, as typed facts, under an ID never carried before, unless the policy stops it, and keeps nothing for later.
- `src/core/sharing/outputReport.test.ts`: the writer and kind of model a report names, a custom connection named only as custom, and the app's own card refused.
- `src/core/sharing/sharingService.test.ts`: on by default and silent until told, the launch minting the ID, sends in order and only once accepted, a refused send surviving a relaunch, each first-run step once even across an off stretch, the opt-out dropping the ID and a new one on return, a policy-refused entry dropped unsent, an older row parsing, the destination rule, the cap, the retry timer, the crew milestones, the unpublished refusal, the ask.
- `src/core/firstRun.test.ts` and `src/core/orchestrator/firstmateAgent.flagship.test.ts`: the first-run steps, and each turn's trigger and failure kind (never its message).
- `src/renderer/src/settings/SharingSection.test.tsx` and `src/renderer/src/app/DiagnosticsNotice.test.tsx`: the rows, the viewer with the install ID and the whole catalog, the notice's words and when it is owed, the words that reach no surface.
- `tests/e2e/sharing.spec.ts`: Turn off and OK refusals, pending choices, failed re-reads, partial saves, keyboard retries and their saved state across relaunch; the real wire client against a local stub endpoint - silent while the notice is unanswered; after "OK" a fresh gated install walks the funnel through the window (gate, key sign-in, welcome, first turn, a failed turn) and a second install the crew half (a crewmate started, reported and landed), every body checked key by key against the allowlist and none carrying a word typed; the viewer shows the ID and the catalog; a relaunch keeps the ID and repeats no first-run step; two installs have different IDs; and an install turned off on the notice sends nothing across a relaunch until it is turned back on, under a new ID.

## Words

"Diagnostics", "Contribution", "Sharing", "What would leave this computer", "The terms", "anonymous usage events", "a random install ID".
The words telemetry, analytics and the vendor's name reach no user surface; the e2e and the renderer tests check.

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- The two switches (roadmap 1.4, captain lock F4c; Diagnostics on by default and set to the event set with a random install ID by the captain on 2026-09-22; `docs/sharing.md` is the one home): what may leave this machine FOR US is Settings → General → Sharing, no feature gated on either, beside the update check's yes/no active mark ("The update check's active mark" above).
  Diagnostics sends ONLY the events `src/shared/diagnostics.ts` declares (`app_launch`, `main_agent_turn_end`/`_failed`, the `ftue_*` first-run funnel, each first-run step once per install), each with allowlisted enum/boolean/number fields, the app version and the random install ID (a random UUID, dropped when the switch goes off and minted anew when it comes back; Umami 3.1 makes it the session).
  THE POLICY is no personal data and no user content: there is no free-form field type, an error leaves only as its kind, `buildDiagnosticBody` (`src/core/telemetry.ts`) refuses anything else and the wire client re-checks every body (`diagnosticBodyViolation`); widening what leaves is an edit to the allowlist that moves `diagnostics.test.ts`, the alpha notice and `docs/sharing.md` together.
  `SharingService` (`src/core/sharing/sharingService.ts`) is the ONE writer of the `sharing` row and the one caller of the wire: `record(event)` is the one way in (off, nothing is built or kept; the events come from the first mate's `onTurnSettled`, `FirstRunService.onStep` and `crewMilestoneFor` on the `broadcastEvent` seam, and Create link's `CardLinksDeps.created` (`docs/card-links.md`, "What is counted"), none carrying content), events wait on the row until the endpoint accepts them, and nothing goes until the build has a destination (a dev build has none) and the person has been TOLD (`viewedAt`, stamped by the first-launch notice's "OK" - `src/renderer/src/app/DiagnosticsNotice.tsx` - or the Settings viewer painting); a row written off stays off and an unreadable row reads as off.
  The viewer shows the install ID, what waits and went (built by the same function) and the whole allowlist.
  Contribution is the redacted `decided` backlog (`TaskService.decisionBacklog`, `redactDeep`), off, absent while `DATA_TERMS.published` is false, refused on if asked, and without a sender (`contributionSender` is the seam).
  The one-time ask (terms §6) is `noteLocalModelEnabled()`; nothing calls it today.
  Every write pushes the whole view as `inf:sharing`; the words telemetry/analytics/Umami reach no user surface.
  `tests/e2e/sharing.spec.ts` runs the real wire client against a local stub through the whole first-run funnel and is the binding test.
