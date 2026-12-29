# The Antigravity client

Infinitary runs crewmates, never the first mate, on a person's Google AI plan through the Antigravity program they installed (`agy`), in its mode for other apps, `agy acp`.
The captain granted this exception to the rule that every supported subscription runs through Pi, for crewmates on the program as Google ships it (`docs/principles.md`); Claude and Cursor are the other exceptions, Claude on its own client (`docs/claude-client.md`) and Cursor through Grok Build, crew only.
Every Antigravity touchpoint stays behind `src/core/antigravity/`.

## Crewmates only

Antigravity's catalog roles are crewmates only (`roles: ["crewmate"]`, `src/shared/providers.ts`), and its backend has no first mate seat (`SEAT_BINDINGS`, `flagship.ts`): its chip sits under crew only, and routing never offers its models to the first mate.
A first mate saved on an Antigravity model moves at the next start to the automatic pick among the other subscriptions, which is saved; one card names the new model and offers Settings (`firstmateCrewOnlyCard`), and the first turn gets the seat-moved wake with the digest of the recent turns (`FirstmateSeat.leaveCrewOnly`).
With no other subscription that can run the first mate, the first-launch screen asks for one.
The saved conversation id (`firstmate-antigravity-session`) stays until Forget removes it with the first mate's other transcripts.
The folder it kept (`firstmate/antigravity`) goes at the next start,
since nothing opens it and it may hold words from outside past their days (`removeLeftStores`,
`docs/task-retention.md`,
"The Antigravity program's own conversations").

An earlier version turned Antigravity off for every person and asked each saved sign-in to move on a card; that card comes down once Antigravity is on again (`syncComingSoonCards`, docs/architecture.md, "Provider set").

## Google's terms

Google's Antigravity terms (`https://antigravity.google/terms`) let another app run Antigravity unchanged, for example as a subagent, which is how Infinitary uses it.
A use Google judges against its terms can cost the person their Antigravity access, which they can appeal, and leaves their Google account alone.
Google's FAQ (`https://antigravity.google/docs/faq`) says the same in its answers on third-party software and headless use, so the sign-in links to both and says they agree.
Google's reply on the program's issue tracker (`https://github.com/google-antigravity/antigravity-cli/issues/2065`) names the use Infinitary keeps to: a coordinating agent for one person handing tasks to unmodified `agy acp` sessions, each running as the genuine Antigravity agent, never stripped down to a bare model behind another agent loop.
So a crewmate runs the program's default agent with its own tools and system prompt, never a custom agent of the app's, never `excludeDefaultComponents` and never a word added to that system prompt; the app's tools reach it as an MCP server named in `session/new`, and the app's words arrive as the conversation's first message, reading as a task handed over ("Instructions").
The first mate, which would run on the app's tools and words alone, never runs on Antigravity, and the sign-in says so and links that reply.

Do not modify Antigravity's harness.
If it is unclear whether a proposed change would modify the harness, leave Antigravity unchanged and report what is unclear, even if its crewmates then behave differently from others.

A new sign-in starts Gemini 4 Hydrogen, Neon and Carbon in the crewmate levels (`STARTER_SLOTS`, `docs/model-lists.md`), so automatic routing sends unattended crew work there.
The Claude and GPT models a plan offers start in no level, so crew work spends that group's limit only once the person places one, and the sign-in says so.
Unattended work is the added risk to a person's Antigravity access that INF-3776 named; a person who wants Antigravity to run only a model they name takes its models out of every level.
Each Antigravity account connected must be the person's own Google AI plan, never shared or pooled across users.
Each computer keeps one Antigravity account, on the sign-in the program keeps for itself ("One account on agy's own sign-in"); its catalog entry stays `accountMode: "one_active"`, so the several-account path, when on, still runs one at a time and moves to another only on the person's Make active.

## What it may and may not do

The program holds the person's Google sign-in, and only the program uses it.
Infinitary never reads the program's saved sign-in, never saves a sign-in of its own, never calls Google itself, never names itself as another client, never switches the program's sign-in unless the person asks ("One account on agy's own sign-in"), and never touches its AI credits setting.
It names itself `infinitary` in the protocol's `initialize`.
It offers every model the sign-in offers, Gemini, Claude and GPT alike, except Antigravity's Orchestrator models, which pair a planner and an executor, each with a thinking level, that Antigravity's own settings choose and the app can neither choose nor show (#982): a session moves off an Orchestrator default to a model the sign-in offers, and refuses an Orchestrator model asked for by name (`isOfferedAntigravityModel`, `antigravityModelRefusal`).
A program that lists no models keeps its own model unless that one is an Orchestrator model.
Startup ends by confirming the model: the model the program said last, by a reply or a model update for the conversation being opened, counted in the order their lines arrive (`onAnswer` on `AcpConnection.request`), must be the chosen one, or no prompt is sent.
Each conversation confirms its own model: what the program said for a conversation it failed to reopen, or for any other, counts for nothing.
A model selector's answer names its current model, so one that names an Orchestrator model is refused with the Orchestrator words, and one that names another model or none confirms nothing and is refused as unconfirmed; `session/set_model` answers nothing, and its success is the switch.
When the program moves a conversation to another model on its own, the session serves that model when the app runs it; on an Orchestrator model it ends a running turn at once with the Orchestrator words and stops the program, so the next prompt starts it again and chooses a model it runs or refuses.
An unsafe data reader never runs on Antigravity: its session must be fenced to reads (`docs/agents-reach.md`), which the program's own tools cannot be, so routing leaves Antigravity's models out for a reader (`providerFencesReaders`) and the factory refuses a fenced session before the program starts.
Tests use scripted stand-ins for the program (`tests/helpers/agyStandIn.ts` for `agy acp`, `tests/helpers/agyCommandStandIn.ts` for its sign-in and usage report), never a real Google sign-in.

## Finding and starting the program

The app ships and downloads no program.
On macOS and Linux, `resolveAgyExecutable` looks in `~/.local/bin` (where Antigravity's `install.sh` puts `agy`), `/opt/homebrew/bin` and `/usr/local/bin`, then the search path of the host's environment.
On Windows, `resolveAgyExecutable` looks in `%LOCALAPPDATA%\agy\bin` (where Antigravity's `install.ps1` puts `agy.exe`) first, then the search path of the host's environment, which there includes Windows' saved `Path` read again while the app runs (`docs/windows.md`, "Programs installed while the app runs"), so an install made while the app or a work computer's runner is running, by `install.ps1` or by an installer that adds its folder to the saved `Path` such as WinGet, is found without a restart; it never checks the macOS and Linux folders there, and never runs a path inside the app's own archive on any system.
Every start of `agy` passes `windowsHide: true` (`acpConnection.ts`, `antigravityAuth.ts`, `antigravityUsage.ts`) so `agy.exe` never opens or flashes a console window on Windows.
A crewmate's session starts `agy acp --gemini-dir <folder>` in the task's working copy with the task's shell environment (`withTaskShell`), using the task's own `antigravity` folder beside its record ("Instructions"); on agy's own sign-in it removes whatever stands at `<folder>/antigravity-cli/antigravity-oauth-token` and, only when agy keeps its sign-in as a file, links that path to agy's own token file (`linkAgyOwnSignIn`, "One account on agy's own sign-in"); with the several-account path on, for a folder account it keeps `<folder>/antigravity-cli` as a real directory, links only `<folder>/antigravity-cli/antigravity-oauth-token` to `<account>/home/.gemini/antigravity-cli/antigravity-oauth-token` (symlink on macOS/Linux, hard link on Windows), and passes `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` (plus `AGY_CLI_DISABLE_AUTO_UPDATE=true` and `AGY_CLI_HIDE_ACCOUNT_INFO=true`), while a legacy terminal account removes any such token link and uses the Terminal's Keychain sign-in.
A crewmate's program must be 1.5.1 or later, the release that fixed cancel and resume after 1.5.0 added `agy acp`, and must reach MCP servers over HTTP.
The installed program (1.5.6) names no MCP capability in its `initialize` answer, yet lists an HTTP tool server's tools before it answers `session/new`; so a program that says it serves HTTP is trusted, and for a crewmate any other must list the tools when the conversation opens (`AcpToolServer.takeListed`).
A missing program, an older one, one that says it has no MCP over HTTP or never lists the tools, and a signed-out one (the protocol's `auth_required`) each refuse the session with plain words (`ANTIGRAVITY_WORDS`); a missing or older program refuses the sign-in with the same words ("Signing in").

## The protocol

The Agent Client Protocol is JSON-RPC 2.0, one message per line on the program's stdin and stdout (`acpConnection.ts`).
A session opens with `session/new`, or reopens its recorded conversation with `session/resume` (or `session/load` on a program that offers only that), and chooses its model and thinking level with `session/set_config_option`.
Each model offers its own thinking levels, and `session/new` lists only the opening model's, so after switching models the session reads the levels from the program's next full option list (the switch's answer or a `config_option_update`); it sends the asked level or the nearest below it the chosen model offers, sends none when that model offers none or the program never lists its levels, and clips each later turn's level to the same list ("Thinking levels").
Each of those exchanges, and `initialize`, waits two minutes at most for the program's answer; a program that stays silent is stopped and the session refused, so a hung program never holds the task.
A recorded conversation the program cannot reopen starts a new one; the session then names the new conversation, and the crew carries it as a conversation that could not be reopened: a note on the task's record, and the restart notice with the brief on its first prompt (`CrewSessions.openCrewmate`).
A turn is one `session/prompt`; the program streams `session/update` notifications for words, thinking and tool calls, and answers the prompt with its stop reason and usage.
A crewmate's program asks before every call, since its own folder's `config/hooks.json` holds a `PreToolUse` hook answering `force_ask`, and every question is answered through the action gate: its allow-once option when the gate lets the call run, its reject-once option otherwise, whose reason leads the next prompt (docs/action-gate.md, "Antigravity").
Allow-always is never taken, since a remembered grant could leave rules in the person's Antigravity settings or the working copy; a question with no allow-once is refused.
A stop is `session/cancel`; a program that does not end the turn within ten seconds is stopped, and its exit ends the turn.

## The app's tools

The app's tools reach the program as an MCP server on this computer's loopback (`acpToolServer.ts`), named `infinitary`, with the same names and descriptions Pi and Claude serve, and their schemas without field descriptions ("The tool budget").
The same requests name that server in `_meta.antigravity.eagerMcpServers`, the program's own setting for a server whose tools it lists by their own names: without it, the 1.5.26 program and later serve a server's tools only through their `call_mcp_tool` and a schema file per tool, which a crewmate reads before each first call, spending its requests.
Each session's server has its own 256-bit key, handed to a crewmate's program only inside `session/new`, `session/resume` or `session/load`, never on a command line.
A request without the key, one naming another host, or one carrying an origin is refused before it is read, the task channel's rules (`docs/axi-commands.md`).
Each call is checked against its tool's whole schema before it runs.

## The tool budget

The program gives the app's tools, and the skills, workflows, subagents and plugins it loads, one customization budget (`customization_token_budget`), 20,000 of its tokens when unset (`AGY_CUSTOMIZATION_BUDGET`, `toolBudget.ts`).
It estimates a loaded tool as the UTF-8 bytes of its name, description and input schema divided by 3, rounded up; the prompt is not counted.
Every turn it sorts those items largest first, ties by name, and cuts them until the rest fits; a cut tool is missing from that turn, and calling it answers "tool X is not enabled for server Y".
Nothing in the protocol names the budget or the cut: this was read from the 1.5.23 program and its own records (issue #324).
So the server lists each schema bare, and the instructions carry every field description it leaves out, tool by tool (`agyFieldGuide`), since most of a schema's weight is its field descriptions.
Every session runs the program in a folder of the app's own, so the person's own Antigravity skills and servers never share the budget ("Instructions").
A crewmate is served most of the app's tools as commands in its shell,
outside the budget,
so only the few tools it is still served whole share it with a project's own skills (`docs/axi-commands.md`,
"Served as commands");
Antigravity seats no first mate.
`tests/antigravity-tool-budget.test.ts` holds each list, as the server serves it, to 17,000 or less, so what the program still loads, such as a project's own Antigravity skills, keeps room; a tool that grows past it fails there before it ships.
Two checks fail loud rather than run without a tool:

- A session whose served list is over the budget on its own refuses to open, before the program starts, naming the tools the program would cut (`ANTIGRAVITY_WORDS.overBudget`).
- A call of one of the app's tools that the program answers "tool X is not enabled for server infinitary" stops the turn with words naming that tool and pointing at the project's own Antigravity skills and workflows (`ANTIGRAVITY_WORDS.toolCut`); a shell, file or web call that merely prints those words stops nothing.

The second check sees a cut only when the model calls the tool: the program tells the client nothing when it cuts one, and tells its model the tool was left out, so the model may never call it.
The stand-in (`tests/helpers/agyStandIn.ts`) keeps the same budget over the tools it lists and the skills its scenario names, so a test sees a cut as the program makes it.
Stand-ins cannot show the real program's count, so a live check of Antigravity serves the app's real tool list, never a one-tool stand-in.
`antigravityTools.live.test.ts` (opt-in, `INFINITARY_ANTIGRAVITY_TOOLS_LIVE=1`, never in CI) runs the installed program on this computer's own sign-in in a scratch folder of its own, and has the model call the largest of the app's crewmate tools and `emit_card`; since the program cuts the largest first, the largest one running shows none was cut.
It spends one turn of the person's plan, so a change to the app's tools or to how they reach the program asks the person before it runs.
`INFINITARY_ANTIGRAVITY_LIVE_FAMILY` (such as `claude`) makes the same check first read the models the program offers, choose one of that family and check the turn ran on it; with `claude` the turn is spent from the plan's Claude and GPT limit.
It also checks that the sign-in offers each Antigravity starter model of that family under its id (`STARTER_SLOTS`).
`INFINITARY_ANTIGRAVITY_LIVE_ACCOUNT_DIR`, an app account's Antigravity folder, runs the turn on that account's sign-in the way a crewmate runs on it, so the person signs in from the app's Antigravity row alone.

## Instructions

The protocol has no field for a system prompt, and the program's own system prompt stays as Google ships it, so the crewmate's instructions arrive at the head of its conversation's first prompt, and again at the head of the next prompt after they change.
They open as a task handed over by the first mate, saying whom the crewmate works for and that it reports through the app's tools, and name no new identity (`crewmateOpening`, `src/core/pi/piResources.ts`); the block that carries them is headed as the task's instructions.
The same session's conversation, reopened after the program stops, holds what it was sent already.
A new session that reopens a recorded conversation, as after an app restart, serves them again, since the earlier session's instructions and staged skill folders may be gone.
The instructions carry the tools' field guide ("The tool budget"),
the working copy's own instruction file (`AGENTS.md`,
else `CLAUDE.md`) and its project skills,
read through `src/core/session/projectResources.ts` as Pi and Claude read them,
with those a link leads outside the working copy left out and named.
On Windows, a crewmate's instructions also state that its shell commands run in PowerShell (PowerShell 7 when installed, otherwise Windows PowerShell 5.1), that Infinitary's task commands run there by name, and how to quote arguments safely for the `.cmd` launchers (compact JSON using `\u0022` for quotes inside strings, single quotes inside plain words, double quotes inside single quotes such as `'"R&D"'` for spaceless words holding `& | < >`, a file where the command takes one, and quoting or omitting `@` on browser refs because PowerShell treats bare `@ref` as splatting) (`ANTIGRAVITY_WINDOWS_SHELL`).
With the personal opt-in on, the instructions also carry the person's own instructions and skills, read through `src/core/session/personalResources.ts` as Pi and Claude read them.
The program itself loads the rules, skills, hooks and MCP servers of the folder it runs in, and nothing it documents for `agy acp` turns that off, so a crewmate's program never runs in the person's own Antigravity folder (`~/.gemini`).
It runs in `antigravity` beside the crewmate's record (`--gemini-dir`), readable by this user alone and shared by the task's sessions; with the several-account path on, for a folder account, `antigravity-cli` stays a real directory inside that folder so each task keeps its own `agy` conversations (`conversations/`, `brain/`), and only `antigravity-cli/antigravity-oauth-token` links to `<account>/home/.gemini/antigravity-cli/antigravity-oauth-token` (symlink on macOS/Linux, hard link on Windows) with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`.
So the person's own Antigravity rules, skills and servers never reach a crewmate, under the opt-in or not, and never share the program's tool budget ("The tool budget").
Runbook skills are written beside the record and listed in the instructions with where each one's `SKILL.md` is, after the project and personal skills, leaving out any a skill before them names.
The program also loads the working copy's own Antigravity skills, and a custom agent with `inheritCustomizations: false` only drops them from its command list: measured on agy 1.5.26, its model still named a working copy's skill.
So under an administrator's `disableRepositorySkills` key the factory starts no crewmate at all, refusing with `PolicyLocked` and words naming the policy and the models that still run (`ANTIGRAVITY_WORDS.repositorySkillsOff`, `docs/managed-policy.md`).

## The record

The app keeps its own record of each conversation in the Pi session dialect (`antigravityRecord.ts`), so every reader of a rolling session reads it through `src/core/storage/sessionReader.ts` with nothing of its own.
It never reads the program's own conversation store, nor edits it: words from outside in it go only with the whole folder (`docs/task-retention.md`, "The Antigravity program's own conversations").
The task keeps the conversation's id as its resume token, `antigravity:<id>`, so a Claude conversation's id never reopens as an Antigravity one.
The record file is named by the id without its prefix, `<id>.jsonl` in the task's sessions folder, and the task names that file (`recordNameOf`, `src/core/session/session.ts`).

## What it can deliver

`ANTIGRAVITY_CONTROL_PROFILE` says what a crewmate's session honestly delivers.
A steer waits for the next turn (`followup-queue`): nothing showed the program taking one into a crewmate's running turn.
A steer with no turn running goes back to its owner unread (`takeUndeliveredSteers`), which delivers it again.
The program has no setting for a model request's output or the number of requests in a turn, so the session counts them: a turn stops at `maxModelTurns` model requests, counted from the first words, thinking or context report after each round of tool answers, and at `maxOutputTokens` times four characters of words and thinking in one request.
The program names one request's calls one by one, each answered before the next, and reports its context use once in each request, so a call opens a request only in a conversation whose program has never reported its context; counting each call can only count too many, never let a turn past its cap.
Such a stop is the turn's end whatever the program answers while its cancel is on the way, a finished turn or an error included.
Every failure is prose: the program types no reached limit (see "A reached limit").
Background work runs inside the program, out of the host's sight.
The program cuts a tool answer longer than about 10,000 bytes to its two ends and saves the whole in its own folder, and it has no setting for that limit for an MCP server.

## One account on agy's own sign-in

Google asked that the integration use the sign-in the program keeps for itself, and that Infinitary manage no sign-in of its own.
So each computer keeps one Antigravity account, and every run of the program uses the program's own sign-in, in the system keyring or, on a computer with none, the file the program writes at `~/.gemini/antigravity-cli/antigravity-oauth-token` (agy #1336), which agy 1.6.0 names `antigravity-oauth-token-unified` for a unified sign-in.
That second name comes from the program itself; no keyring-less unified sign-in has been seen writing it.
Infinitary never reads, copies or moves that sign-in, makes no account folder and never passes `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`.

The several-account path, with each account's sign-in in a folder of its own, a second account, Make active and "Sign in with another Google account", stays in the code behind one switch, `antigravityMultiAccount` in `src/shared/providers.ts`, off in every build (docs/architecture.md §16.1).
Every test process turns it on (`tests/helpers/antigravityMultiAccountRuns.ts`), and a launched app's core does when a journey names `INFINITARY_ANTIGRAVITY_MULTI_ACCOUNT=1` (`ANTIGRAVITY_ON`, `tests/e2e/agyStandIn.ts`), so that code stays tested; a test of the shipped path turns it off itself, and a journey of it launches with `ANTIGRAVITY_ONE_ACCOUNT`.
While it is off, `keepsOneAccount` holds for Antigravity: the backend binds every account to `antigravity-login`, a second account is refused (`MachineLogins.refuseSecond`), and so is a sign-in with another Google account (`refuseAnother`).
The window never reads the switch: the core's provider view says `oneAccount`, so the chip, once a row is there, is off with "Antigravity uses Antigravity CLI's sign-in on this computer", and the row offers no Make active and no other Google account.

Connecting shows Google's terms first, whose second sentence says Infinitary uses the Google account Antigravity CLI is signed in to and saves no sign-in of its own.
"Sign in with Google" asks the program whether it is signed in (`checkSignIn` in a `check` folder inside the account's folder, removed afterwards); a session that opens adds the account with no Google page and keeps its plan tier and models.
Otherwise it runs the program's own sign-in, `agy acp --login` with no `--gemini-dir` and no file switch, after the version question every sign-in asks; the app opens Google's link and writes the pasted code to the program, as below, and the sign-in lands where the program keeps its own, as the terminal's would.
Once that sign-in exits 0, it asks the program once more the same way, and a session that opens keeps the new sign-in's plan tier and models, so the lists name every model it offers at once; any other answer leaves the account signed in with the shipped list until the next offer check ("The model list").
A row's Sign in does the same.
The sign-in check, the offer check, a crewmate and the allowance read each run in a folder of the app's own whose token path under each name either is absent or links to the program's own token file of that name (`linkAgyOwnSignIn`), so a link to an account folder from before or a token the program wrote there goes first.
That link goes when its run ends (`dropAgyOwnSignInLink`): on every system, a link on Windows being a hard link that would otherwise keep the token's bytes in the app's folder after the program signs out or replaces its file.
Every session of a task shares its folder, and a renewal starts the next program before the last has exited, so a crewmate's link goes only when the last program running in that folder ends (`programsOnLink` in `antigravitySession.ts`).
A run the app did not see end leaves its link,
so each start clears the sign-in from every open task's folder before any program opens,
following no link,
and the next run makes its own again (`clearHomeSignIns`,
`src/core/homeMove/ownSignIns.ts`).
A start clears it from a copy of the first mate's record kept on that computer,
and from a move's files there,
the same way (`clearSignInsIn`,
`clearArrivingSignIns`);
no copy or move carries it (`docs/devices.md`,
"What stays").
Removing the account sends the program nothing and leaves its sign-in as it is.
Pausing and resuming the account makes it active again (`pinOneActiveOnPause`), since there is no other to choose.
Switching the program to another Google account waits until no Antigravity work runs: a running program refreshes its sign-in about hourly and can write the earlier account back (agy #1692), and the docs site says to stop that work first.
On a Mac the system keyring is the login keychain, which several programs sharing one sign-in can race on (agy #1959, #2380); that risk is known and not handled here.

A saved setup from a version with several accounts or folder sign-ins moves once, at start, before any allowance read or offer check (`settleAntigravityAccounts`, `src/core/antigravity/oneAccount.ts`, begun in `AntigravityHome.connect`).
It keeps one account: the active one, else one already on the program's sign-in, else the oldest enabled one, else the oldest (`antigravityKeeper`).
The kept account keeps its id, name, model slots, Use on and pin; its folder sign-in, if any, is emptied through one more hard link and then deleted with its plan tier.
Every other Antigravity account leaves through the vault's own remove path, whose logout empties and deletes its folder sign-in and sends the program no ACP `logout`.
A move that changed something raises one card at the home for that computer, naming the kept account, saying the saved sign-ins are deleted and, when there were others, that they are removed, with Open settings (`antigravityAgySignInCard`); a folder sign-in card an earlier run raised for the removed accounts comes down.
A computer that runs work moves its own setup the same way at its start and says so in its sign-ins report (`antigravityMoved`, to a home that lists `antigravity-moved-on-sign-ins`), and the home's card names that computer.
The home raises the card once per move while it runs, so a home that restarts while that computer keeps running raises it once more.
While Antigravity keeps one account no card asks to move an account into a folder of its own (`antigravityOwnFolderCard`): no account counts as on the terminal's sign-in, an older computer's row comes without its `antigravityLogin` (`oneAntigravityRow`), and a card an earlier version left up comes down at the first sync.
A setup already on one account with no folder changes nothing, so the move runs at every start and acts once.

## Signing in

The rest of this section and the folder steps in the sections below describe the several-account path, which runs only while `antigravityMultiAccount` is on; what they share with the shipped path, the terms, the version question, the link and the code, holds for both.
A failed exit's words, below, hold for both too.


Antigravity serves crewmates only in the catalog (`google-antigravity`, `src/shared/providers.ts`), backed by `AntigravityAuthBackend` (`antigravityAuth.ts`); its bindings, `antigravity-folder` and `antigravity-login`, seat no first mate (`SEAT_BINDINGS`).
Each folder account keeps its own agy directory inside its vault directory at `accounts/google-antigravity/<id>/home/.gemini` (mode `0700`), marked by `antigravity-folder.json`, and every `agy` run for it passes `--gemini-dir` (or `HOME` / `USERPROFILE` for the allowance read) and `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` (`buildAgyFolderLaunch`, `antigravityFolder.ts`).
Its chip is off, with "install Antigravity CLI first", on a computer without the program, and a link beside it, "Install Antigravity CLI", opens Google's install page on its CLI tab (`ANTIGRAVITY_CLI_INSTALL_URL`); the chip's reason names the program (`agy`) and says Google's Antigravity app and IDE do not include it.
On macOS, when `/Applications` or `~/Applications` holds a bundle whose name starts with Antigravity (Google's desktop app or Antigravity IDE) and no `agy` is found, the reason says that app is there without Antigravity CLI instead (`antigravityAppFound`, the backend's `unavailable().appFound`), and a home names the work computer in the same words.
Windows and Linux are never read for the app: Google's pages name no install folder there, and the winget package `Google.Antigravity` installs the desktop app, not `agy`.
Pressing it shows Google's terms before anything starts, in the catalog entry's own words (`signInWarning`, `ANTIGRAVITY_SIGN_IN_WORDS` in `src/shared/antigravity.ts`): seven sentences (what runs where, that its Claude models start in Not in use and spend the plan's Claude allowance only once placed, who holds the sign-in, what the terms allow, that only crewmates run on it, what a breach costs, and that the FAQ says the same), links to Google's terms, its FAQ and its reply on issue 2065, and "Sign in with Google" beside "Not now" (design skill `components/core/ConnectChips`).
Only "Sign in with Google" starts the program's sign-in (`agy acp --login --gemini-dir <folder>` with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`).
Before it, `login` asks the program its version the way a session's start does (`programServed`: ACP `initialize` on the account's folder): a program that exits on it, having no `acp` mode, or names a version older than 1.5.1 (`AGY_OLDEST_SERVED`) is refused with `ANTIGRAVITY_WORDS.old` before `agy acp --login` runs, so nothing opens and no code is asked; one that names no version or does not answer within the check's limit goes on to its own sign-in.
An older program can still answer `acp --login` with its flag parser's error ("flags provided but not defined: -login") and its usage text, whose addresses are its own pages: once that error is printed the sign-in opens no address and asks no code, and the program's failed exit is refused with the same words.
For an existing folder account that already has its token file (unless `another` was requested), `login` first checks that folder with `checkSignIn` (`antigravitySignInCheck.ts`), keeping the folder intact; if a session opens, the account stays signed in with no Google page and updates its tier and offered models.
After `agy acp --login` exits 0, the host checks the typed fact that `<folder>/antigravity-cli/antigravity-oauth-token` exists, never reading it, and refuses the sign-in otherwise; it then checks that folder once with `checkSignIn`, as above, keeping the plan tier and offered models of a session that opens and leaving the sign-in as it is on any other answer.
Each session start and allowance read for a folder account checks the same token file before spawning `agy`, and records the typed `signed_out` cut-off if it is gone.
The row names the plan tier the opened session reported (`_meta.antigravity.tier.name`, such as Antigravity Starter Quota), kept in the account's folder (`antigravity-tier.json`), and never the Google address.
The row's menu offers "Sign in with another Google account" (`inf:accounts:sign-in` with `another`), which runs `agy acp --login` into that row's own folder with no check before it, forgets the earlier sign-in's tier, which the check after it replaces with the new sign-in's, and leaves the person's terminal Antigravity sign-in untouched.
An account connected before per-account folders (`antigravity-login`) keeps the Terminal's Keychain sign-in until one sign-in asked on a card (`antigravityOwnFolderCard`) moves it into its own folder.
The background offer check runs the same exchange with no sign-in after it ("The model list"), on the folder with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` for a folder account or in `offer-check` for a legacy terminal account.
The program opens no browser: it prints Google's sign-in link and waits on its stdin for the code Google's page shows after the person signs in.
The app opens that link in the browser, also shows it in the sign-in's aside, and asks for the code in one prompt, which it writes to the program's stdin; the program's exit and the token file check say whether it signed in.
Stopping the sign-in stops the program.
When `agy acp --login` exits non-zero on its own, not stopped, timed out or refused as too old, the sign-in says it did not finish and adds the program's own reason (#542).
The words are `accountsAntigravityLoginFailed` and the reason comes from `loginFailureReason`, such as agy 1.5.27's "couldn't log in: token exchange failed: ...".
That reason is the last line the program printed that is neither an address alone nor a line ending in a colon, so the link and the paste prompt are never taken for it.
A program that printed nothing else ends with the earlier words, which ask to try again (`accountsAntigravityLoginUnfinished`), as Claude's sign-in does (`docs/claude-client.md`).
Several Antigravity accounts may connect, each in its own folder, with one sign-in at a time (`MachineLogins`, `src/core/pi/machineLogins.ts`); adding another account shows Google's terms first and leaves the active account unchanged.
Rows show the plan tier and the name the person gives, never the Google address; two rows signed in to the same Google account cannot be told apart, and the inactive row stays idle.
Removing a folder account sends ACP `logout` on its folder (best-effort) and deletes its `home` folder; removing a legacy terminal account unbinds only and never signs the Terminal's program out.
Apart from the token-file check and the check on the person's press, a session that meets the protocol's sign-in error (`auth_required`, -32000), at any step while its conversation opens or reopens or during a turn, records the typed `signed_out` cut-off (`onCutOff` when no turn exists yet to carry it), which withholds the account until its row's Sign in runs again (`docs/quota.md`, "Typed cut-offs").

## The model list

An Antigravity account serves the shipped list (`ANTIGRAVITY_MODELS`, `antigravityModels.ts`) until the program has named the models it offers that sign-in.
Each sign-in, once the program's own sign-in ends signed in, asks the program what it offers the new sign-in ("One account on agy's own sign-in", "Signing in"), so a fresh sign-in lists every offered model at once (#808).
Each session hands over the models the program offered when its conversation opened, and `AntigravityOffers` keeps every offered model except any whose id or name says Orchestrator as the account's list, read by the served-models catalog (`docs/model-lists.md`); a changed list re-reads the account's served list.
`AntigravityOffers` holds the list only while the app runs.

The background offer check (`AntigravityAuthBackend.checkOffers`, run by `AntigravityHome.checkOffers`) asks the program without a conversation for the active Antigravity account only, so a model Google adds to the active plan reaches the lists with no session and no press (INF-8664's approved plan, the captain's answer "on its own, plus that menu item", scoped to the active account by INF-9071 part 3); inactive rows check only when the person presses Check for new models.
It runs `agy acp --gemini-dir <folder>` (`initialize`, `session/new` with no tool servers, a model switch per other offered model to read its thinking levels ("Thinking levels"), `session/close`, 20-second limit, no prompt, `usageEnv`): on `<account>/home/.gemini` with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` (keeping the folder intact, and returning `signed-out` without spawning if the token file is missing) for a folder account, or in a temporary `offer-check` folder inside the account's folder (removed afterwards) for a legacy terminal account.
It runs after the startup sweep, on each catalog pass (`CATALOG_REFRESH_EVERY_MS`, `docs/model-lists.md`), and when the person opens Settings → Intelligence (`inf:quota:opened`) while the account's offers and its last check since the account last signed in are over ten minutes old (`OFFERS_FRESH_MS`); that last trigger is never awaited.
A sign-in forgets the account's last check (`onSignedIn`), so a check that failed while the program was signed out, such as the one after a signed-out start, no longer holds the next opening for ten minutes; offers the sign-in itself heard still count as fresh.
A session it opened that offers a model the app runs hands those models to `AntigravityOffers` and saves a plan tier the program named in `antigravity-tier.json`, whose one writer stays the backend, and the row reads it again.
Any other answer (the protocol's sign-in error, the time limit, an exit, a malformed answer, or only Orchestrator models offered) keeps the offers and the tier in hand and logs once until its reason changes.
The check never runs `agy acp --login`, `agy -p /usage` or `agy models`, opens no browser, reads no saved sign-in and records no cut-off: sessions and the person's press stay the only judges of the sign-in.
It leaves a paused account and one with a `signed_out` cut-off alone, does nothing on a computer without the program or while the program's own sign-in runs, and checks one account at a time; a trigger while a pass runs joins that pass.
The row's Check for new models (`AntigravityHome.checkAccount`, `docs/model-lists.md`, "Checking one account now") runs the same check for that one account now, whatever its age, after any pass already running, and answers how it ended for the row: checked, signed out (the protocol's sign-in error, or a `signed_out` cut-off), too slow, the program missing, busy while the sign-in runs, or failed.

The program asks Google which models a sign-in may use, so the offer changes on Google's side whatever the program's version.
The shipped list names the model choice of the program's recorded `session/new` answer, `tests/fixtures/antigravity/session-new.json`, and `antigravityHome.integration.test.ts` holds the list to that answer and runs a new account's first turn on it.
A shipped model Google no longer offers is refused when the account's first session opens ("Antigravity does not offer the model … on this sign-in"); that session has already handed over the program's list, which re-reads the account's served list, so later work routes to a model it offers.
When the offer changes, record the program's new `session/new` answer into the fixture and name its model choice in `ANTIGRAVITY_MODELS`.

## Thinking levels

Each model's thinking menu on the Models board lists the levels the program offers that model, read from its `thought_level` option (`thinkingChoiceOf`, `thinkingCapabilitiesOf` in `acpReading.ts`).
The program names them None, Low, Medium, High, Extra and Max: Extra is Extra high (`xhigh`), Max is Max (`max`), a rung of its own, and None is no rung.
A model whose option names no rung, or that has no `thought_level` option, shows the model's own fixed entry, and its sessions send no level.
`AntigravityOffers` keeps each account's menus by model while the app runs, and the account's served models carry them (`modelsForAccount`, `accountStore.ts`), so a computer that runs work reports them to the home with its models.
Until the program has named a model's levels, its menu is Low, Medium and High (`antigravityReasoningCapabilities`).
A session hands over the levels its opening answer names for the program's current model and, after it switches models, those each full option list the program sends, in its answer or an update, names for the model that list names as current (`onLevels`).
The sign-in's read and the offer check (`checkSignIn`) switch the session they open through every other offered model with `session/set_config_option`, before `session/close` and with no prompt, and keep each full option list's levels for the model that list names as current; a switch that fails or takes over five seconds ends the reading with what it has and leaves the check's answer as it was.
The board's effective level for a level's Auto (`effectiveReasoning`, `modelSlots.ts`) and the level a session sends (`openingThinking`) both take the asked level or the nearest below it the model offers, so the board shows what the session sends; `antigravityThinking.bounded.test.ts` checks both rules, and that a session never sends a level the model does not offer, for every set of offered levels.

## The allowance

The program's print-mode usage report, `agy -p /usage --output-format json --print-timeout 20s`, answers without starting a turn, spending any of the plan or leaving a conversation behind (`antigravityUsage.ts`).
It runs every five minutes for the active account alone while any turn runs on the program, and once when a turn starts more than five minutes after the last reading (`AntigravityAllowance.onTurn`, fed by the session's `onTurn`).
Other enabled signed-in Antigravity accounts are read only on the person's press—opening Settings → Intelligence (`inf:quota:opened`), pressing Refresh / Recheck allowance, or finishing a sign-in—and once when the active account runs out (`no_headroom`) so the switch card can name one with room, sequentially one `agy` process at a time.
It never runs while no turn runs and nobody pressed, or for an account with a `signed_out` cut-off.
It never reads the program's saved sign-in.
A read starts nothing of the person's: the program starts every tool server its home's `~/.gemini/config/mcp_config.json` names, leaves them running after it exits, and in print mode opens Google's sign-in in the browser when its sign-in is missing or no longer works (#716, reproduced on `agy` 1.5.25).
So each read runs in a home of the app's own, first runs the program's `agy usage --json`, which exits non-zero at once with no browser when the program has no usable sign-in, and runs the report only after that check exits 0.
Both runs have the program's automatic update off (`AGY_CLI_DISABLE_AUTO_UPDATE=true`) and its account line hidden (`AGY_CLI_HIDE_ACCOUNT_INFO=true`), and set `HOME` (and `USERPROFILE` on Windows, since `agy` is a Go program), because neither `agy -p` nor `agy usage` takes `--gemini-dir`.
A folder account's home is `<account>/home`, with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`.
A legacy terminal account's home is `usage-home` inside the account's folder, made afresh for each read and removed after it; its sign-in stays the Terminal's, in the login keychain, which macOS finds under the home folder, so on macOS that home's `Library/Keychains` links to the person's own (`prepareAntigravityReadHome`), and the link goes before the home is removed.
The program (1.5.30 and later) finds a unified sign-in, the one it shares with Google's desktop app, only when its home holds `.gemini/antigravity-unified-session`, an empty file it writes at that sign-in; without it `agy usage --json` answers "Please sign in to view account usage" and exits 1 (#1965, #855).
So on every system, when the program's own home (`HOME`, `USERPROFILE` on Windows) holds that file, `usage-home` gets an empty file of the same name, made with the home and removed with it; the person's own file is never read, linked or changed.
With no account folder to read in, nothing runs.
The program itself is found in the person's own environment (`~/.local/bin` first), never in the read's home.
Each run starts in a process group of its own; when it ends, by its answer, its time limit or its output limit, the whole group is stopped (`SIGTERM`, then `SIGKILL` two seconds later), so no tool server it started keeps running.
On Windows each run leads a job object of its own (`WindowsJobs.lead`, `src/core/placed/windowsProcesses.ts`), which holds every program it starts even after the run has exited; when a run is stopped or ends, the app ends that job whole by its leader's number and birth (`WindowsJobs.end`), so a server left by a run that exited on its own is ended too, and a job another owner keeps under a reused number is left alone.
A stopped run that leads no job, or whose job Windows would not end, is ended with `taskkill /T` only while its program has not exited.
A sign-in check that takes longer than fifteen seconds, or a report that takes longer than thirty, is stopped, and two seconds later it is killed and the read ends, even while a program it started still holds its output open.
The program turns its update off only for `true`, never `1`, and a print-mode run with the update left on starts its updater, which replaces the person's installed program (its `acp` runs never start it); the account switch takes `true` too.
Its JSON names each model group (`command.data.groups`) with its limits (`buckets`), each a `window` ("weekly"), a `remaining_fraction` and a `reset_time`.
Each group's weekly limit becomes a window of its own in the pushed quota store, scoped to the model families the group names from its name and its list of models (`model:gemini:7d`, `model:claude+gpt:7d`; `groupWindowId` in `usageReport.ts`, `docs/quota.md`), so the row shows one meter per group, "weekly (Gemini)" and "weekly (Claude, GPT)", each with its age like any pushed reading, and routing ranks a model by its own group's room.
A reading replaces the account's windows whole, so a window an older build kept (`seven_day`) leaves the row.
A limit with any other window name is left off the meters, and with no reading the row says nothing was read rather than drawing a meter.
A report whose groups or limits are not lists reads as nothing, so the last reading stays.
A running session is never asked: the report is a separate run of the program.
A spent plan stops work as "A reached limit" says.

## A reached limit

The program never sends the protocol's `refusal` stop for a plan limit: agy 1.5's ACP server ends a prompt only with `end_turn` or `cancelled`, or answers it with a JSON-RPC `-32603` error carrying its message.
A five-hour or weekly limit reached mid-turn ends the turn in one of two forms: a failed step's message as one message chunk, a newline, a warning sign, a space and the message (`PROGRAM_ERROR_STEP`), and then `end_turn`; or that `-32603` error.
Either form makes the session ask the program's usage report for the turn's account at once (`AntigravityAllowance.spentUntil`), and the turn waits for that read.
Only the report decides, never the turn's words: when a limit of the turn's model's own group, of any window, the five-hour one the meter does not show included, has nothing left and a reset still ahead, the turn fails with the spent words and a `no_headroom` cut-off naming the model, its group (`limit`) and the latest such reset (`spentHold` in `usageReport.ts`).
A spent limit of another group never holds the turn's model.
The host holds that model and every other offered model of its group until the reset (`docs/quota.md`, "A hold on one model"), so their crewmates wait paused while the account's other group keeps serving, and nothing is saved as a task's result.
A model no group names is held on the whole account against every group's limits, as any spent allowance.
A reading that shows room, or that cannot be taken, leaves the turn as the program ended it: a finished turn with the message as its closing words, or an ordinary failure.
A model's own words, even ones shaped like the program's message, start no read.
A later reading ends a group's holds before their reset once every limit of that group, the unshown five-hour one included, has room again (`AntigravityHome.endRoomyHolds`), and ends an account-wide hold once every limit has room (`AccountVault.noteReading`).
The protocol's `refusal` stop, if a program ever sends it, is still read as a spent plan and held against the latest reading's limiting window.

## On a computer that runs work

A paired computer that runs work offers Antigravity under its own Add account controls when both computers support it.
It uses its own installed Antigravity and Google sign-in, never the home’s sign-in.
While Antigravity keeps one account, the home refuses a second Antigravity account and any sign-in with another Google account for every computer, whatever its version, and lists only the row an older computer would keep of several (`oneAntigravityRow`, read in `DeviceSignIns.narrowed`), with that computer's other Antigravity rows, readings and model lists left out; the rest of this section describes the several-account path.
After the terms, a new account signs directly into its own folder on the work computer: the Google link appears at the home and the pasted code goes back to the work computer (an existing folder account with a token file checks its folder first unless signing in with another Google account).
Its tier, weekly allowance, and model offers are read on that computer.
A crewmate there resumes on the same computer; a signed-out account cannot take new work until it is signed in again.
Its row's menu offers "Sign in with another Google account" as the home's row does: `inf:accounts:sign-in` with `another` and that computer's `deviceId` reaches it as `inf:sign-ins:start` with `another` (`computer-sign-in-another`), which runs `agy acp --login` into that row's own folder there with no check and forgets the saved tier.
Its line names that computer and says that computer's terminal Antigravity stays as it is.
The home refuses it in words for a computer without the change, and a view refuses it in words for a home without it, rather than starting a sign-in that would use the one already there.
The first mate never runs on Antigravity, and one-shot roles and fenced readers do not use it either.
