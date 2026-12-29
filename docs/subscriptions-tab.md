# The Subscriptions tab

The Instruments direction of Settings → Intelligence → Subscriptions and the honesty rules its rows keep.

## Action failures

Settings requests whose rejections are shown directly (allowance refresh, its model-list reload, account connection/sign-in and task-data purge) use the same preload presentation boundary as card actions/replies: `src/preload/readableRequest.ts`.
It removes Electron's matching remote-method wrapper and error-class prefix, preserves a useful reason, and names the failed Settings operation.
Empty, malformed transport and response-validation failures use an operation-specific retry message instead of diagnostic text.
Successful responses and IPC schemas are unchanged; the renderer does not parse transport messages.
Refresh and purge retain their in-flight guards, and a refused purge resets the confirmation so retry requires confirming again.

`src/preload/readableRequest.test.ts` owns exact error composition and fallbacks.
`tests/browser/card-action-feedback-refresh.test.tsx` and `tests/browser/card-action-feedback-accounts.test.tsx` exercise rejected calls, as Electron hands them to the window, for refresh, its model-list reload, purge, account connection and sign-in, including clean fallbacks and retry controls; `tests/e2e/card-action-feedback.spec.ts` keeps the card refusals the core itself makes.
Card wording and behavior remain unchanged.

Routing (including pins), notifications, presence, model-slot membership/reset and decision-model/key writes also use that boundary.
Each saved view has one ordered writer (`settings/settingSave.ts`): controls show the confirmed value until receipt, and a refusal re-reads the saved view, including partial writes.
If recovery cannot read it, the feedback says so rather than claiming the previous value is still saved.
Older polls cannot overwrite a save or its recovery; feedback remains until the next attempt and is brought into view without moving focus.
General switches and the model board are disabled during their writes.
A refused decision-key save stops the dependent model-selection write, and the write-only key draft still clears at submission.

The look (size, theme, wash, crew labels and the usage unit), Your panels, the first mate model, the sharing switches and the one-time ask, and account edits (prefer, rename, pause or resume, disconnect) use that boundary and a writer of their own too.
A value the core pushes is saved state as well (`SettingSave.apply`), and like a poll it never replaces a save or its recovery.
The look's writer lives in the shell store, because the usage-unit command writes it from anywhere.
Its controls show a choice at once, each write sends the whole saved look with only that choice changed, and the window takes the saved look again once every write is answered; a refusal is told beside the control that made it, the usage unit's in Usage.
Opening Appearance or Usage reads the saved look again, so the advice to reopen Settings after a failed recovery holds there too.
An account's refused edit is told under its row while the list shows what is saved; when that row is gone, as after a disconnect that went through before failing, it is told under the list.

`settings/settingSave.test.ts` covers receipt, partial-write recovery, failed recovery, ordering, stale polls and pushes; `app/appearance.test.ts` covers the look's writer.
`tests/e2e/settings-save-recovery.spec.ts` drives the notification, presence, routing, slot, decision and appearance controls through rejected Electron requests, retries real writes and checks their saved state after reopening Settings.
`tests/browser/settings-save-recovery.test.tsx` does the same for the panels, sharing, Firstmate model and account controls, against the core's answers written in the test.
The login-item interface is boxed because login items are shared OS state; all other data is disposable.

## Notes

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- The Subscriptions tab is the Instruments direction (captain's pick from the three-way prototype review, 2026-09-05; spec and evidence in the mini's `fm3000-subscriptions-ux-proto-s1/report.md`, handoff section): ONE flat list of accounts in catalog order then age - status dot, provider, label + plan/identity, every window as a `QuotaMicroMeter` with the row's one verdict, actions behind a `RowMenu` kebab - providers with no account are chips in the "Add account" foot, and Models is a disclosure expanded by default.
  Claude's row follows the current identity from the shared store reader, including when that reading arrives with its allowance, and has no Rename action; other providers retain their account labels and Rename.
  A row's second line names the identity only when it differs from the row's name (`readRow` in `src/renderer/src/settings/accountRows.ts`), so a Claude row says its email once and stays two lines tall, while a renamed account keeps its email there; the phone's Intelligence page reads the same line.
  On the first mate's computer its second line ends "signed in for Infinitary only" for an account with a Claude Code folder of its own, or "the Claude sign-in your terminal uses" for one from before those folders (`claudeLogin`, `docs/claude-client.md`); a signed-out row names no login, and the foot's Claude chip stays a live way to add another account.
  On a computer that runs work whose Claude rows name their login (`claudeLogin`, sent on every Claude subscription row there, signed in or not), an account in a folder of its own ends "signed in for Infinitary only" as here, and the chip there stays a live way to add another account.
  One still on that computer's terminal login, or any on an older computer, ends "Claude sign-in on" that computer, since its terminal shares that one sign-in and switching it switches the row (`docs/quota.md`, "A changed login"); on an older computer the chip there is off with a mono "one sign-in per computer" note, and its reason on rest names the account and says to sign in to another in a terminal there; neither names the client, which the hide-the-machinery check in `tests/e2e/phase5-quota.spec.ts` holds.
  The row's state is one function (`rowView` in `src/renderer/src/settings/accountRows.ts`, which the phone's Intelligence page reads too, `docs/ios.md` "Settings pages in the computer's words") and its honesty rules must not regress: the verdict comes from `providerScopes().allModels` where a combined bound exists, a stale row dims its raw numbers and says `as of 3h ago` where the verdict goes, only `auth_required` (and an empty store) says "sign in again" and keeps the ONE inline action - `accounts.signIn` re-runs the provider's login into the account's EXISTING store (`AccountVault.signIn`), never a new account - `not_measured` renders the sensor's `detail` verbatim, an unread window is "–", and the internal account id never renders.
  A Claude row on access set up for Claude Code (`access`, `docs/claude-client.md` "Access a company set up") is named "Claude Code access" and names where the access comes from in place of a plan and email, a subscription whose requests go to an address in Claude Code's settings (`gateway`) says so after its email, and its sign-out hold asks for the access to be renewed and offers Try again, which opens no browser.
  The three components are design-skill rules first (`components/core/StatusDot`, `RowMenu`, `components/quota/QuotaMicroMeter`); layout that inline styles cannot express (row grid, hover, the 640px container query, reduced motion via the shared zeroed duration tokens in `design/tokens/effects.css`) is `settings/subscriptions.css`.
  `tests/e2e/subscriptions-instruments.spec.ts` runs the review's eleven-account every-state dataset; how the rows fit is judged by eye and by pictures (`docs/testing.md`, "The e2e assertion contract").
  A hairline separates one account from the next (`.fm-subs-account`, each account's row with what opens under it).
  While a panel is open under a row (Use on, Reset model slots, the allowance reader, the spending budget, or a sign-in step or refusal; `.fm-subs-panel`), the row and panel read as one block: a `--bg-2` tint and a 2px accent edge on the leading side, mirrored right to left, run from the row through the panel's buttons, and the panel starts where the row's name does, past a one-at-a-time group's stop, with the group's rail running through it.
  A `RowMenu` swallows its own Escape so the shell's Escape-closes-Settings listener does not fire.
  An account row's menu (`accountMenu`) lists its on/off settings first as switches that keep one name and leave the menu open when picked (Prefer for crew work,
  Keep going on credits,
  Use saved resets on their own,
  Paused;
  design skill `RowMenu`,
  "Settings"),
  then a line and its actions (Use a saved reset,
  Rename,
  Check for new models,
  Model slots,
  Reset model slots),
  then a line and Disconnect;
  a computer that runs work's account keeps the same order,
  its Check for new models dim with a line to update Infinitary there while that computer is in reach and cannot take the check;
  a computer out of reach offers it,
  and its check answers failed (`docs/model-lists.md`,
  "Checking one account now").

## One computer at a time

With a computer that runs work, AI subscriptions is one list box whose top edge is a tab strip, one tab per computer: the first mate's computer first, then each computer that runs work in Devices order, each named by its place label (`ComputerAccountGroups` in `src/renderer/src/settings/DeviceSignIns.tsx`).
With none there is no strip, and the first mate's computer's list and its Custom API connections draw as they always did.
The strip is the shared `TabStrip` (design skill `components/core/TabStrip`); the as-of time and Refresh stay above the box and still read every computer.
A tab's panel is that computer's `AccountGroup` as it draws alone, inside the box: another computer's opens with "Its own sign-ins.
A task that runs on … uses only these." and its away or waiting note, then its rows, custom connections and Add account foot; the first mate's computer's own Custom API connections sit under its rows.
Every panel stays mounted and the others are hidden, so a sign-in step, a rename or a refusal open in one survives a switch.
A computer out of reach keeps its rows' items as the version it last came into reach with takes them (`DeviceSignIns.view`).
The home drops a computer's version when its last connection closes, so it keeps that one in memory, as it keeps the rows.
Each order checks reach first: an item pressed while the computer is away sends nothing and says it is out of reach, or for Check for new models that the check failed.
The note to update Infinitary there shows only when that version lacks the item's change.
A tab carries a `--warn` dot while a row there needs a sign-in, or its computer is out of reach, connecting or updating; its accessible name adds why, in the words the phone's Intelligence row uses ("1 account · 1 needs a sign-in", `accountsSummary`) or the away note (`computerTabWhy`, which reads each row as its group draws it, `groupRowView`).
Settings opens on the first mate's computer's tab and keeps the pick while it stays open (`subscriptionsComputer` in the shell store).
A card's landing on a row or Add account foot (`accountArrival`), a saved reset's use, a run-out card's saved resets, an account's allowance reader sheet and a host card naming `computer:<device id>` as its item, as a computer's setup card's Add a subscription does, show that computer's tab first, in the same render, so the group's own landing finds its row drawn.
The phone's Intelligence page picks one computer at a time the same way, read only, with the same order, mark and words (`docs/ios.md`, "Settings pages in the computer's words").
`tests/browser/subscriptions-computer-tabs.test.tsx` holds the order, the marks, the hidden panels, the keys and a landing; journeys that reach another computer's group pick its tab first (`showComputerAccounts` in `tests/e2e/deviceFixtures.ts`).

## Allowance forecasts

The row's verdict reads only the shared `providerScopes` projection, never a single window's exhaustion timestamp.
An account-wide scope stays authoritative even when its headroom or runway is unknown; a readable window cannot bypass an unread bounding window.
When only narrower scopes exist, the row uses the lowest-headroom scope, giving unknown headroom precedence, and never adds the all-models check mark.
Each scope includes all its own bounds, excludes extra usage, and warns of projected exhaustion only before the limiting window's reset.
A reading that says what the provider does past the allowance adds one line under the meters, such as "Extra usage on · 12% of your monthly limit used · change it on claude.ai" or "Credits: 15 left · change it on chatgpt.com" (`creditsLine`, `docs/quota.md` "Credits past the allowance").
An unknown fact, a row that is not a reading and a provider Infinitary reads no credits for say nothing.
A Codex reading that says the account holds saved resets adds one more line under the meters, such as "1 saved reset · use it on chatgpt.com" (`savedResetsLine`, `docs/quota.md` "Saved resets"); none held, or an unknown count, says nothing.
A Claude,
Codex or OpenCode Go row's menu holds "Keep going on credits",
the account's switch (`docs/quota.md`,
"Keep going on credits"),
with "Only after every included allowance" under it;
while the provider says its credits are off the item is dim and says so,
such as "Extra usage is off on claude.ai".
An OpenCode Go row's item stays pressable after a refusal,
since OpenCode's answer is the only word on its balance;
its line under the meters says "Use balance not known yet" while the switch is on and nothing has answered,
and after a refusal what OpenCode said and where to change it,
then to press Refresh while the switch is on, since only that press tries the account again.
Its switch shows whether it is on, and while it is on the credits line ends "keeps going on credits" in place of where to change it, so the line stays one line.
The item is reached like every menu item, by Tab to the row's menu and the arrows inside it; it is a setting chosen now and then, so it adds no command.
While a saved reset applies now, a Codex row's menu also holds "Use a saved reset", with "Codex signs in and uses the one that expires first" under it (`savedResetItem`, `docs/codex-client.md`).
Choosing it runs the use on the row: Codex's sign-in, when it needs one, shows its link and asks for the address the browser ended on under the row as a sign-in does; a refusal stays under the row, and the feed says what the use came to.
On a computer that runs work's own account the item is dim, with a note to update Infinitary there first, until that computer lists the `use-saved-reset` change.
It is reached the same way and is chosen rarely, so it adds no command either; a card's Use a saved reset opens this tab and starts it on the account's row.
Every Codex row's menu also holds "Use saved resets on their own", the account's switch (`autoResetsItem`, `docs/quota.md` "Saved resets on their own"), with "Only when work waits and no account has room" under it.
Turning it on while Codex is not signed in to the account shows Codex's sign-in under the row first, as Use a saved reset does, and uses nothing.
On a computer that runs work's own account the item is dim, with a note to update Infinitary there first, until that computer lists the `auto-saved-resets` change; it is a setting chosen now and then, so it adds no command.
An unknown runway has no verdict, while an already empty scope still reports empty now.
`SubscriptionsTab.test.ts` owns verdict wording and boundaries; `tests/e2e/subscriptions-instruments.spec.ts` checks that the tab renders the scope projection from an isolated allowance snapshot.

## The first mate's account and crew work's preferred account

Two account choices sit on this tab, and each names whose work it steers.
An account row's menu holds "Prefer for crew work",
the provider's account pin (`AccountVault.setPin`) that account selection for crewmates and decisions reads (crew work passes over it at 10% or less left when another crew account has more:
`docs/quota.md`,
"Which account serves");
its row carries a ✱ that says "Crew work prefers this account" on rest and in its accessible name,
a Tab stop hooked as `data-crew-preferred` (`docs/keyboard.md`,
"Facts shown on rest").
For a one-active provider (`accountMode: "one_active"` in `src/shared/providers.ts`, enabled for Antigravity), that pin is the provider's one active account, and each computer's group holds its own.
Its account in use carries no tag and no ✱: once a computer's group lists two or more of the provider's accounts, they read as one group in the flat list (`oneActiveSeats` in `src/renderer/src/settings/oneActiveGroup.ts`; design skill `components/core/OneAtATime.prompt.md`).
The first row names the provider with "one at a time" under it ("one at a time · none active" while none is), each later row names it in `--fg-3`, and a rail joins one stop per account before its name: lit for the account in use, hollow for the others.
A row not in use is dimmed and reads "not active" where its verdict goes, unless it is paused or needs a sign-in, whose own line comes first.
A lone account is drawn like any other provider's row.
A provider whose view says `oneAccount` (Antigravity on agy's own sign-in, docs/antigravity-client.md, "One account on agy's own sign-in") lists one account per computer, so this group never forms: its row offers no `Make active` and no "Sign in with another Google account", and its chip, once the row is there, is off with words naming the program's sign-in.
Every row not in use has `Make active` in its menu in place of the "Prefer for crew work" switch, with the detail "Replaces {active} for {provider} work" ("No {provider} account is active" while none is), and the first mate's account picker lists only the active account.
A press on a hollow stop, or `Make active`, switches nothing yet: it arms one question under the provider's last row, "Make {to} the active {provider} account?" with "Tasks on {from} move to {to} and start a new conversation."
("No {provider} account is active." while none is), and only its `Make {to} active` switches; Cancel or Escape leaves everything as it was.
A paused account's stop is not a control, and neither is one whose computer cannot take the setting yet.
The phone's Intelligence page draws the same group, its caption, rail and stops, read only (`group` on each row from `phonePages.ts`).
Making an account active sets the pin, moves the first mate's seat at its next idle boundary when on that provider, and moves started tasks on the old account via `TaskMoves.switchAccount` into a new conversation (idle now, mid-turn after their turn, re-routing at their level when the new account lacks their model).
The first mate's own account is the persisted `firstmate-account` setting (`docs/architecture.md` §16, "The flagship"); the row it names carries the `firstmate` tag.
The first mate model row carries a second dropdown, first mate account (`FirstmateAccountSelect`), beside the model's, when two or more accounts here of the provider of the first mate's model can answer (the captain, FI3-215); the row is then titled "First mate model and account" and its description names the provider (`firstmateSeatDescription`).
With fewer there is no choice, the row is the model's alone, and the tag alone shows the first mate's account.
The picker lists that provider's accounts by label in the list's order, and an account its row shows as paused, needing a sign-in or not ready stays listed with that word and cannot be picked (`firstmateAccountChoices`).
A pick goes through the `firstmate-account` catalog line, so it leaves one feed line naming the account, moves the first mate at once when it is idle and otherwise at its next idle moment, and pushes `inf:models:changed` so an open tab shows it whoever made it.
The setter refuses an ineligible account with the seat's own reason, and an account of another provider in words that point at the first mate model; the picker shows a refusal through the readable request boundary.
From the keyboard, Tab from the model's dropdown reaches the account's, which draws the focus ring, and typing an account's first letter picks it (`docs/keyboard.md`, "A new feature").
It is a setting chosen now and then rather than an action a person repeats, so it adds no command, as First mate model adds none.
`SubscriptionsTab.test.ts` and `intelligenceBoard.test.tsx` own the choices and the picker's words; `tests/e2e/subscriptions-instruments.spec.ts` owns the journey, driven by keys, and `tests/e2e/phase5-quota.spec.ts` the crew pin's.

## Use on

Every connected account has a Use on setting: All projects, the default, or Selected projects, a list of project ids (`useOn` on the account; `src/shared/accountUseOn.ts`).
It covers subscriptions, key sign-ins, Custom API connections, Amazon Bedrock and each computer's own accounts alike, and nothing sets it from a plan's kind.
`usedOn` is the one rule every routing path reads: an account serves a task only while it is on All projects or lists the task's project, and work tied to no project uses only an account on All projects.
An account saved before the setting existed reads All projects.

After a sign-in from Add account, if another account is already connected here or on a computer that runs work, the new row asks once where to use it, in the same projects picker the menu opens, under the same "Use {account} on" legend naming the new account.
All projects is selected; Selected projects opens the picker's search and project boxes.
In Settings → Projects, Add project lists limited accounts with unchecked boxes before setup, whether the project starts empty, links a folder or comes from a remote repository.
A checked account adds only the newly created project to its own saved list; adding a repository to an existing project makes no account changes.
If access cannot be confirmed for a selected account, setup still opens the new project's page and names the affected accounts.

The row menu's Use on item, in its settings group after Prefer for crew work, says what it is set to now and opens the shared projects picker under the row (`accounts/UseOnPanel.tsx` around `settings/ProjectsPicker.tsx`, the design skill's `ProjectsPicker`), the same one Settings → Panels uses for a panel's projects.
It offers All projects or Selected projects; while Selected, it adds a search by name or key, an "N of M selected" count, Select all shown and Clear, and a scrolling list with one box per project not archived, plus any archived one the account still names, so a hundred projects stay workable.
The projects already saved come first, and a chosen project stays chosen while the search hides it.
Save sends only listed projects, so a project removed since the account named it drops out.
Save is off until Selected names a project, and says so; Escape or Cancel closes it unsaved; an error the save met shows beside the buttons.
A limited row shows a quiet mono tag, such as "2 projects", a Tab stop whose rest label names the projects (`docs/keyboard.md`, "Facts shown on rest").
A Custom API connection, here or on a computer, has a Use on button beside its actions that opens the same picker.
This Mac saves it with `inf:accounts:use-on`; a computer that runs work saves its own with the `inf:sign-ins:use-on` order (`account-use-on`), and a computer whose Infinitary predates it shows the item dimmed with "update Infinitary there first".
Add project appends the new project on the account’s own computer using `inf:sign-ins:allow-new-project`;
without `project-setup-account-choices` on that computer,
its box is dimmed with “Update Infinitary there first”,
and while that computer is away,
with “out of reach”.

Routing reads Use on wherever it binds an account: a spawn, a review, a project decision, a reopened conversation, a run-out move and the switch card's offer (`AccountSelector.allows`, `candidatesFor`, `offers`), the same selector on this Mac and on each computer that runs work.
A picture or a video reads it too:
an account that leaves the task's project out is neither offered to that task's crewmate nor sent its prompt (`docs/image-generation.md`,
`docs/video-generation.md`).
A question the app asks a model by itself,
a decision or a program's,
passes to the next model when no account of a provider may take it,
and never opens on that provider with no account (`QuestionTurns`,
`managed`).
A provider with no allowed account offers the task no model.
Leaving accounts out never brings in a model under Not in use:
the levels are read with the left-out models in and those models then taken out (`ModelSlots.routable`),
so a task whose placed models are all on accounts that leave its project out waits,
whatever else is signed in where it runs.
When no model is left,
wherever the task may run,
one whose computer the app picks included,
the task waits as on spent allowance,
and the feed says no account may run the project and where to allow one (`placementUseOnWait`).
A move by hand onto an account whose Use on leaves out the task's project is refused in a sentence (`TaskMoves.switchAccount`).
A limit saved while a conversation is open takes hold at its next turn: a conversation whose account now leaves its project out takes no turn there and lets go with its words kept; its reopen binds an account the project allows, a sibling included, or waits, and only then says the wait once, so no line asks for a Settings change while the task carries on (`CrewTurns.runTurn`, `CrewSessions.openResumed`, `leftOutUnsaid`).
A reopen that finds no account at all waits the same way when Use on is why, every account on that serves its model leaving the project out (`ResumeAccount.leftOut`); with no such account it opens as it did before.
The same holds when a computer refuses the turn because its own account's Use on changed before this home heard: the task goes idle with the words waiting and its browser turn ended, and once that computer refuses the reopen too for Use on (`leftOut` on its open's answer), this home says the wait in its own words; a reopen that fails there for another reason says nothing of Use on.
The Use on wait is said once whether routing or a computer's refusal finds it first, until the task opens a conversation or moves (`ModelReroutes.firstUseOnWait`).
That record is kept in memory, so after the app restarts, a wait still in effect is said once more.
A start's wait is read from routing itself,
so it is said only when Use on alone leaves the task no model,
or none its levels hold,
judged by the accounts that serve each model rather than by provider (`RouteResult.useOnOnly`,
`AccountSelector.servesProject`).
A review routes as a task of its builder's project before its own row is filed (`expectTaskProject`).
A computer's own account is saved from home only once that computer's rows read the new Use on back (`DeviceSignIns.setUseOn`).
The first mate's own account stays the captain's pick, whatever its Use on; its seat never moves by itself onto an account on Selected projects (`Flagship.sibling`).

A project's page shows an Accounts row,
in its Whole project tab when it holds several repositories,
once any account here or on a computer is limited,
listing read only the enabled accounts that may serve it (`settings/ProjectAccounts.tsx`);
the setting itself changes only from the account.
The first mate changes it with the asked `account-use-on` action (`docs/helper.md`).
`accountPolicy.test.ts`, `accountRouter.test.ts`, `accountChoice.test.ts` and `placedAccounts.useOn.test.ts` own the rule; `useOn.bounded.test.ts` checks it across every combination of a few accounts.

## A key sign-in

OpenCode Go signs in only with a pasted key (`keySignIn` in `src/shared/providers.ts`; INF-6873).
Pi offers it no browser sign-in, so its chip asks no browser-or-key question and goes straight to Pi's key prompt, a secret field.
Under the prompt a line says the key is on the OpenCode Console (`accountsConnectKeyWhere`, naming `keySignIn.site`).
The key comes only from the account's own store: an `OPENCODE_API_KEY` in the computer's environment signs nothing in.
The same holds for every key sign-in, Grok's, OpenRouter's, Kimi Code's and Copilot's included: with `XAI_API_KEY`, `OPENROUTER_API_KEY`, `KIMI_API_KEY` or `COPILOT_GITHUB_TOKEN` set, an account with no stored sign-in reads signed out with its Sign in button, reads no allowance, and no account lists that provider's models (`docs/architecture.md` §5, "Provider set"; `tests/e2e/computer-keys.spec.ts`).
Nor does any account list a provider Infinitary does not offer, such as Google with `GEMINI_API_KEY` set, unless the app's `models.json` defines it (`src/core/pi/computerKeys.bounded.test.ts`).

## A code sign-in

Copilot and Kimi Code sign in with a code the person enters on the provider's site (`codeSignIn` in `src/shared/providers.ts`; INF-842, the captain's answers on INF-838).
Their chip asks no browser-or-key question and goes straight to the code step, which the first-run gate, this tab, each computer's group and the Projects host rows share (`SignInStep` in `src/renderer/src/accounts/SignInStep.tsx`).
The step shows the code with Copy code, a main button that copies the code and opens the site, Cancel, and a waiting line; its words are the catalog's `accountsCodeStep*`, and Copilot's Enterprise row's come from `CODE_STEP_WORDS`.
Copilot assumes github.com: Pi's Enterprise question is answered before it reaches the screen, and a Use GitHub Enterprise row opens an address field that refuses a bad address with one sentence beside it.
Sign in again answers it from the account's stored Enterprise address, so it asks nothing the account already knows.
The code lasts as long as the provider says (`expiresAt` on the notice), not the app's own five-minute limit; an expired code reads "The code expired." with Get a new code.
Cancel ends the wait at once over `inf:auth:cancel` and shows no error, and an approved sign-in brings the window forward.
A new Copilot account is named by the GitHub username that signed in: once the sign-in lands, the Pi backend reads GitHub's `/user` once with the read-user permission the sign-in already holds (`copilotGitHubLogin` in `src/core/pi/copilotMeter.ts`) and reports it as the account's identity, so the row opens with no rename box.
When GitHub does not answer with a username, the account keeps its positional name and the rename box opens as for any other.
A sign-in that fails shows its reason beside the row or chip it started from (`data-settings-error="sign-in"`), not at the foot of the tab.
`src/shared/providers.test.ts` owns the Enterprise address check, and `tests/e2e/copilot-sign-in.spec.ts` the journey.

## A computer's own sign-ins

Once a computer that runs work is on the list (`docs/helper.md`, "Its own sign-ins"), this Mac's accounts sit under the micro label `THIS COMPUTER`, and each computer gets a group of its own below them, as the design skill's `components/devices/SignInOnAMac` draws it (`settings/DeviceSignIns.tsx`).
A group is labeled by the computer's own name, or `Running as Builder` for another macOS user on this Mac, says "Its own sign-ins.
A task that runs on Mac mini uses only these.", and holds the same account rows, with the allowance that computer read, or "No sign-ins yet."
Its "Add account" foot starts the sign-in on that computer, and ends with a Custom API chip while that computer is in reach.
The chip opens the same Custom API form, titled for that computer, and every "this computer" in the form names it; a localhost address reads "On Mac mini".
That computer reads the address, fetches the model list, checks each model and saves.
The key and headers go there once, and this Mac keeps no copy.
A saved connection shows in the group with each model's status, Edit and Disconnect, and never offers the first mate's own model.
Its checked models join the one Models board tagged with the computer, start not in use, and only a task on that computer routes to a placed one.
While that computer runs an older Infinitary, the chip stays and reads "update Infinitary there first".
In **Add account**, every desktop window offers **Install Claude Code** or **Install Codex CLI** for a missing client on the computer named by that group.
A click starts a setup task, an operation that needs no model account, and runs the vendor’s own installer as that computer’s user without asking for administrator rights.
The installer is fixed by the choice of client; the window sends no command, path or URL.
The installer gets no input, and `CODEX_NON_INTERACTIVE=1` keeps Codex from asking to start on the terminal that launched Infinitary.
A fresh client check and a new reading of the group follow installation; signing in is a separate choice.
A first mate that restarts before it hears the result closes the setup task as failed, even for an install on another computer.
It cannot resume the installer, and a new click checks for the client before running it again.
Codex subscriptions still work without the CLI, which is needed for saved resets.
An older work computer keeps the installation note and receives no install order.
The sign-in runs there and is drawn by the same sign-in step under the row or foot that started it, headed "Sign in to Codex on Mac mini": a code to read with Copy code and Copy code and open, and Get a new code once it runs out, a code to paste back, the address the browser ends on, or a key, with "It goes to Mac mini once.
This computer keeps no copy." under a box that takes one of those three.
A typed question, such as Amazon Bedrock's AWS region or profile name, shows its own words, example and starting value in a readable box, as on this computer.
Where that computer's questions, choices or refusals say this computer, the step names it (`hereAs`).
Claude signs each account in into a folder of its own there, the first included, and on Sign in again after Anthropic refused it, so the step is a code to paste back: Claude Code's sign-in link opens here, and the code its page shows goes there once.
Wherever that step offers Open the link,
it shows the link's address with Copy address,
and says when no browser opened here;
`SignInAddress` in `SignInStep.tsx` draws both for every sign-in step,
this computer's own included.
A browser sign-in whose link sends the browser back to the Mac it opens on (Codex, OpenRouter) asks for the address of the page the browser ends on, which cannot be reached from another Mac; running as another user on this Mac, it says that user finishes the sign-in itself when the browser comes back.
A computer older than `FORGE_SIGN_INS_SINCE` still ends a Claude sign-in with no login there as "Claude Code signs in on Mac mini itself", and the step says to log in there once.
A Claude row shows the allowance that computer read with its own login, or, when macOS there would have to ask first, why it is not read there, with no Retry: that computer never asks on a screen nobody may be at (`docs/helper.md`, "Claude's allowance, never asking").
A row's menu holds Prefer for crew work, Rename (not for Claude) and Pause, each saved on that computer (`docs/helper.md`, "Prefer, rename and pause, saved here"), and Disconnect, which signs that computer out, and the feed says so; Sign in again runs on that computer too.
A computer whose Infinitary predates those orders shows the three dimmed, with a note to update it there first; its saved Custom API connections gain Pause and Resume beside Disconnect on the same terms.
Refresh asks each computer to read its allowance now, and shows once any computer's account has a reading.
For Claude, Disconnect signs the account's own folder there out, leaves that computer's terminal login, and the feed line says which (`docs/helper.md`, "Its own sign-ins").
A card asking to sign in to an account there lands on its row and starts it there (`accountArrival`; "Landing on a row" in the design skill's `SignInOnAMac`), once the home publishes current `flows`.
A newer window connected to a home without that view keeps each computer's accounts, allowance, Disconnect and saved Custom API connections.
Only provider sign-in starts, including Sign in again and a pending card's start, are disabled, with an update message beside the controls.
Custom API connection management stays available under its own existing capability checks; Projects likewise keeps each computer's host rows and Sign out while disabling only sign-in starts.
`settings/DeviceSignIns.test.tsx` owns the step's words there and the Claude row's,
`accounts/SignInStep.test.tsx` a typed question there and the computer it names,
`tests/browser/sign-in-address.test.tsx` its address and no-browser alert,
and `tests/e2e/device-sign-ins.spec.ts` the journey.

## Custom API connections

The separate Custom API chip opens the same bounded aside as first setup.
Connection rows expose checked models (typed, or chosen from the server's own list with its limits), explicit first mate/crew use and existing Pause/Resume/confirmed Disconnect actions.
HTTP connections show an Unencrypted tag.
The existing setup offers organization and public HTTP/HTTPS, requires separate HTTP risk approval (stronger for public addresses), and allows organization no-key servers.
Destination-review refusals use the readable request boundary.
Keys remain owner-only; edits reuse private drafts rather than returning saved credentials.
Public CA identities may be reviewed without returning PEM.
These accounts do not appear as built-in provider rows.
See `custom-api.md`.

## Amazon Bedrock

Add Amazon Bedrock under Add account with a named AWS profile already on this computer or a long-term Bedrock API key and an AWS region.
Infinitary checks which Claude models that sign-in can use in the chosen region; AWS may bill those small requests.
The first mate and crew run them through the built-in agent, not through Claude Code.
After the region the sign-in asks where requests go: straight to AWS, or the organization's own address.
The person types the address; Infinitary reads the network class from every DNS answer of its name (this computer, a private network or the public internet, as a custom API's address is read) and shows the host and class with one button, Send requests there.
The address and its class are saved beside the region (`INFINITARY_BEDROCK_ADDRESS`, `INFINITARY_BEDROCK_NETWORK`); a saved address without its class is no sign-in.
Each new connection resolves the name again and connects only to answers in the approved class, over HTTP/1.1, with no redirect and no proxy; plain http is only for an address on this computer.
Nothing around the app moves a request: proxy variables, AWS endpoint variables and a profile's `endpoint_url` are never read.
Every Bedrock connection, to AWS's own address too, checks certificates against this computer's trusted list (`src/core/trustedRoots.ts`, the one Claude's usage reporting uses), and a sign-in says a certificate this computer does not trust apart from an address it cannot reach.
A third sign-in method, No key: my organization's address signs requests, skips the where step and sends with no credentials at all, so the computer's own AWS credentials never sign a request; without an organization address a key or profile stays required.
When Claude Code's settings turn Bedrock on (`CLAUDE_CODE_USE_BEDROCK`), from the organization's managed tier or the person's own settings file, the region, address and profile prompts start filled from `AWS_REGION`, `ANTHROPIC_BEDROCK_BASE_URL` and `AWS_PROFILE` and say where the values came from, and `CLAUDE_CODE_SKIP_BEDROCK_AUTH` is named beside the method question (`readClaudeBedrockSetup`); no key is ever read, and the approval step still shows.
Signing in again answers every step from what was saved but the key; when the address's name now reads as another network class, the approval step shows the new class for the person to approve.
The account's row says sent through and the address's host.
Connect separately on each computer that runs work.
The account is billed by use and shows this month's estimate from Infinitary's own usage record, not an AWS bill (`docs/usage.md`, "A pay-per-use account's month"); with a spending budget it also shows the budget's meter and what it spent of the budget (`docs/quota.md`, "A spending budget").
