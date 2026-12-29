# Task AXI commands

A crewmate reaches some of its task's tools as commands in its own shell rather than as tools in its model's tool list: its task's browser, as `infinitary-browser-axi`, the integrations, as `infinitary-integrations-axi` (`docs/integrations.md`), and the files on the captain's other computers, as `infinitary-files-axi` (`docs/files.md`) (the captain's approved design on FI3-1429, after the captain's AXI principles and chrome-devtools-axi).
A command costs a crewmate nothing until it runs one, so the tools it replaces leave every crewmate's standing context.
Every command answers in its task alone, through the app, and every rule its tool keeps stays with that tool's owner: the browser's with `TaskBrowsers` (`docs/task-browser.md`).

## Who has it

A crewmate gets a command where the tool it replaces would bind: `infinitary-browser-axi` where its task has a browser, which is a task on this Mac when the host has a browser engine and a command process (`HostCapabilities.axiProcess`), or a task on a computer that runs work that keeps task browsers (`docs/task-browser.md`, "On another computer").
That computer runs its own channel and command process, the same way, for the tasks it holds: its keys live in its work folder's `task-channel/` (`docs/helper.md`), and its commands reach only the browsers there.
`infinitary-integrations-axi` goes to every task on this Mac when the host has a command process, and to a task on a computer that runs work whose channel there carries it, where each call is asked of this Mac (`docs/integrations.md`, "On a computer that runs work").
`infinitary-files-axi` goes the same way, to a task on a computer that runs work (`docs/files.md`, "The command").
`infinitary-feedback-axi` and `infinitary-share-axi` go to every task on this Mac when the host has a command process (`docs/feedback.md` and `docs/listing-share.md`, "The command").
The crewmate's instructions carry one line for it, `CREWMATE_BROWSER_LINE` (`src/core/pi/piResources.ts`), the captain's approved words: "This task has its own browser: run `infinitary-browser-axi` to see or use a web page.
Never press the last step of a purchase or booking; ask the captain on a card."
Its `emit_card` keeps `browser_button` and `browser_handoff`, which carry the sign-in and payment rules (`docs/task-browser.md`, "Asking for help").
Its record leaves the command's calls out, as it leaves out the app's own tools, so what a crewmate types into a page never reaches its lines (`runsTaskCommand`, `src/core/axi/names.ts`; `docs/task-record.md`, "A crewmate's actions").

## The launcher

`resources/axi-bin/infinitary-axi` is the one launcher, a POSIX shell script, and every `infinitary-<tool>-axi` in that folder is an identical copy of it; the name it ran as says which command it is.
They are copies, not links, because a Windows checkout writes a link as a text file and the build's copy of the source cannot make one there.
The folder also holds `infinitary-crew-shell`, no command of a crewmate's but the program Claude's client and the Windows `.cmd` task command launchers run through ("Never the crew's" below).
On Windows, each of these but `infinitary-axi` and `infinitary-inbox-axi` also has an identical `.cmd` launcher beside it, found by name through `PATHEXT`.
The `.cmd` launcher reads `!cmdcmdline!` with delayed expansion so the batch file passes that raw line through `infinitary-crew-shell --exec` into `infinitary-win-launch` in the app's chosen Git Bash (`INFINITARY_AXI_BASH`, set from `windowsBash()`) without a second `cmd.exe` parse (`cmd.exe` itself still parses the `/c` line before the batch runs), and ends the `/c` path with `exit %ERRORLEVEL%` rather than `exit /b` so `cmd.exe` stops before any chained command.
Starting Git Bash directly on `infinitary-crew-shell` keeps its Windows parent chain unbroken from `cmd.exe` so it claims its shell's Windows job before `infinitary-win-launch` runs;
`infinitary-win-launch` accepts only those crew command names (never `infinitary-axi` or `infinitary-inbox-axi`),
refuses an outer `cmd.exe` `/c` line whose first token does not name the invoked tool (exit 2,
`VALIDATION_ERROR`),
refuses a `/c` line whose `cmd.exe` quote pairing leaves `&`,
`|`,
`<` or `>` outside quotes (exit 2,
`VALIDATION_ERROR`;
a redirection or pipe still acts before the batch runs),
reconstructs arguments from the `/c` line,
and runs the target script inside that claimed job.
`infinitary-axi` and `infinitary-inbox-axi` get no `.cmd` launcher.
The packaged app ships the folder outside its archive (`electron-builder.yml`), and an unpackaged run uses the checkout's.
The packaged app's run-as-node fuse is off, so a shell has no Node to run: the launcher uses only shell builtins and the system's curl (`/usr/bin/curl`, read with `-q` so no `~/.curlrc` adds options, and with no proxy).
A bare `-v` answers at once from `INFINITARY_AXI_VERSION`, without the app.
Anything else goes to the app as one request, each argument its own form field in order, with the command's name, the path it ran from, the shell's working folder (in Windows form, `C:/...`, under Git Bash), the shell's limit, when the shell started and the shell's id; the app's answer is the command's exit code on its first line and what it prints after it.
A shell with no channel, or a channel that does not answer, prints an error with code `NO_CHANNEL` and exits 1; a load wrapper's claim, which may ask again, has codes of its own ("The load command").

## The channel

`AxiChannel` (`src/core/axi/channel.ts`) is how a command reaches its task.
The app listens on a port of this Mac's loopback (`127.0.0.1`) for the run.
A task granted a tool gets its own key, a 256-bit secret written to a file only its owner can read (0600), as the one header line curl sends, in `userData/task-channel/` (`AppPaths.taskChannelDir`, 0700).
The channel empties that folder when it opens and when it closes, so a run that was killed leaves no key that outlives the next start, and nothing is left in the system's temporary folder.
The task's shell is told three things (`TaskShell` on the session spec, laid over the host's environment by `withTaskShell`): the address (`INFINITARY_AXI_ADDRESS`), the key's file (`INFINITARY_AXI_KEY`), never the key itself, and the version; on Windows it also carries the chosen Git Bash path (`INFINITARY_AXI_BASH`) for the `.cmd` launchers; and the launcher's folder goes first on its search path.
A crewmate's shell also carries its commit name in `GIT_AUTHOR_*` and `GIT_COMMITTER_*`, resolved where its session opens (`withCommitName`, `src/core/workspace/commitName.ts`).
Pi's own shell (`jobs/jobManager.ts`) and the Claude client, and so every command the client runs, carry it.
A request names its task by its key alone: the app looks the key up by its digest, and a command reaches only the tools of the task whose key it holds; nothing in its arguments names a task.
Anything on this Mac can reach a loopback port, a web page among them, so a request that names another host (a name rebound to this Mac) or carries an origin is refused before its key is read; the launcher sends neither.
A task granted again keeps its key, so a shell already given it still answers, and the task's close revokes it and deletes its file.
The app's quit stops the command process and removes the keys; a heavy program already admitted by the native load wrapper is not a command process and keeps its group reservation.

## The command process

axi-sdk-js writes `process.exitCode` and reads `process.argv`,
so each command runs in a thread of its own in one process kept for them all,
never the app's ([The kept command process](axi-commands/kept-process.md)).
The load wrapper's own `claim`,
`receipt` and `peak` are the one exception:
the host answers them itself with `answerTaskAxiCommand` (`src/core/axi/cli.ts`),
which runs the same command table and prints the same words and exit codes without the SDK's dispatcher,
because waiting runs ask often and a command's start per ask costs processors the line waits for (INF-8835),
and every started run asks for its peak as it ends.
Their help, and every other command, still runs in the command process.
Its thread runs `runTaskAxiCli` (`src/core/axi/cli.ts`) over the command's table with what the shell passed,
its home view naming the path the shell ran it from,
and sends back what the command printed and its exit code.
The table reaches the task's tool only through one call per operation, which the app answers against the tool it granted that task: for the browser, `CrewmateBrowser`'s `navigate`, `inspect`, `act`, `capture`, `close` and `pages`, and never a picture's bytes.
The Node fork stops accepting replies as soon as it is told to stop, and a failed IPC write stops the child through the same exit path instead of raising an uncaught error in the parent.
A command that has not answered in a minute is given up, and a claim, receipt or peak the host answers itself gets the same minute.
An interrupted native load claim returns `CLAIM_UNAVAILABLE` with the existing reading cadence, letting its waiting wrapper keep the same process group and ask again; other commands still fail without retry permission.
A claim the host is holding ends that way at once when its task's key is revoked or the app quits.
Its output goes to the app alone, never to the app's log.

## A shell's limit

Pi's shell answers within 3 seconds and turns anything longer into a background job (`SYNC_CAP_MS`); it tells every command it runs that limit in `INFINITARY_SHELL_CAP_MS`, when the shell started in `INFINITARY_SHELL_STARTED_MS` and the shell's own id in `INFINITARY_SHELL_ID`, and the launcher passes all three on.
The app keeps a command within it, counting from when the shell started while that shell can still answer, not from when the request arrives, so a slow launcher still answers before the shell gives up: an operation still running 750 milliseconds before the limit goes on in the browser, and the command prints `running: <command>` with how to read its answer.
A request that arrives once that limit has already run out counts from when it arrives, as before, and a finished answer kept for the next command is given even then.
A computer that runs work uses this same channel and this same shell, so its commands keep the same limit.
That answer is kept for the task's next command: if it has finished by then, that command prints it under `earlier:` and does not run, saying so; if not, it refuses with `BUSY` and does not run either.
A browser command's refusal only because the captain held the browser, or was asked to (`held` on the answer, set where `BrowserControl.held` makes it), did nothing, so it is never served: the next command runs in its place and reads who holds the browser now, so a command kept while the captain took control never answers after Return control that he still holds it.
The bare browser command never refuses: any other kept refusal it reads goes under `earlier:` above a fresh look at the page.
The bare command is the way to look again, so an action is never sent twice.
A shell with no limit,
such as the Claude client's,
waits for every answer except file copies and bridged app-tool verbs,
which still park before the command's one-minute bound so a slow effect never loses its answer.
Every answer comes back through the shell that ran the command, and on a loaded Mac that way back, or the app's own process, can be held up past the limit, which no margin covers.
So a request tells the shell whose id it carries that its command reached the app (`JobManager.answering`), and that shell waits for the answer to come back instead of turning it into a background job.
It waits at most one limit more, so a shell that goes on with other work after the command still becomes a job.
A shell whose command reaches the app only after its limit is already a background job by then.

## The runtime

`runTaskAxiCli` (`src/core/axi/cli.ts`) is the shared runtime, built on `axi-sdk-js` 0.1.13, and runs only in the command process; `answerTaskAxiCommand` answers one listed command of a table with the same parsing and words, for the load wrapper's claims, receipts and peak requests in the app.
Each tool supplies its name, purpose, version, home callback and command table, and each command its usage, description, accepted flags and callback.
A flag is a switch, consumes a value, gathers the value of each repeat (`values`), or is a `boolean` switch that also takes a literal `true` or `false` after `=` or as the next argument; unknown flags, a repeat of a flag that gathers no values and a missing value refuse before connecting.
A command may give its own help answer (`helpAnswer`), told whether `--full` came beside `--help`, and a tool may set `index`, which makes its top-level `--help` one usage line per command and how to read a command's help.
`--` ends flag parsing so subsequent text is content, including literal `--help`.
A command whose parse sets `programAfterDash` takes positional words only after `--`, as its program and arguments: a word before `--`, a missing `--` and nothing after it refuse with exit 2, naming the first stray word, as `infinitary-secrets-axi check` and `inject` do.
Global `--help`, command `--help` and `-v` answer without connecting to a task.
Unknown commands and invalid arguments answer on stdout with exit 2 (`VALIDATION_ERROR`); a refusal and a connection or operational error use exit 1.
An unknown command's answer names the tool's real commands, the closest one and what the bare command shows (`unknownCommandAnswer` in `src/core/axi/cli.ts`), each tool saying the last in its `bare` words, and it opens no connection.
No command table may register an SDK reserved command, and the runtime shadows every one with a refusal, including `update`, so no updater runs or appears in help.
It never calls a hook installer and never writes provider settings.

## The load command

`infinitary-load-axi` reaches this computer's declared heavy-run line, through an optional `load` grant on the same task channel.
The home grants it to local tasks with a command process and to every computer that runs work, except an older one whose System resource scheduler switch reads off; the work computer owns the actual line.
With that computer's scheduler off, every run starts at its first claim, the bare invocation says so in its help, and the crewmate is not served the line's instruction, though the command stays for cancel ([Declared heavy runs](heavy-runs.md), "When the scheduler is off").
Its bare invocation goes to the native Bash wrapper too, which prints the task's declarations and then each run's command and folder, read in the shell from the groups its `groups` command names as this task's; `cancel <id>` stops one of the task's own runs, or one of its own background jobs by its id ([Declared heavy runs](heavy-runs.md), "Cancelling a run").
Its `run --processors <number> --memory-mib <number> -- <program> [arguments]` path dispatches to the native Bash wrapper before the generic request path, so the program retains the caller's streams and environment.
The wrapper's `claim` requests carry only its process identity, demand and optional outer hold.
A claim timeout does not end the wrapper's group or discard its queue position.
The common launcher also distinguishes a claim's transport timeout (`CLAIM_UNAVAILABLE`) and its lost connection (`CLAIM_UNREACHED`:
curl's exits 7,
18,
52,
55 and 56) from a channel refusal;
before launch,
only that idempotent operation may repeat after its answer was lost.
The wrapper bounds how many lost connections in a row it waits through ([Declared heavy runs](heavy-runs.md), "Asking and running").
The host may still finish a timed-out claim, so recovery always asks with the same identity and requires a fresh admission reply before executing the program.
A separate `receipt` operation records the exact living payload identity after launch;
only that receipt can repeat after launch,
through `RECEIPT_UNAVAILABLE` and,
after a lost connection,
`RECEIPT_UNREACHED`.
The native supervisor keeps the payload in the same group, preserves its streams and signal behavior, and cancels receipt pursuit when it finishes.
Once a started run's program ends, the wrapper's `peak --caller <pid>` request names the run by its recorded caller, the outer wrapper itself, and prints the measured peak beside the declaration as its last line ([Declared heavy runs](heavy-runs.md), "Asking and running").
Claim and receipt polling clear the shell cap and shell ID and use separate stable operation identities, never another operation's kept answer.
Processor reservations end only after verified launch and a complete following aggregate CPU interval; memory growth reservations continue.
No command table can release another task's group or bypass the recorded `load-line` hold; `cancel` ends only a group of the asking task, and the hold leaves with it, and a job's id reaches only the asking task's own background jobs.
The caller's demand, admission order, pressure behavior, nested runs and group lifetime are owned by [Declared heavy runs](heavy-runs.md).
The project-neutral served instruction has one home in `CREWMATE_LOAD_LINE`; it says what to declare and never names this project's test gates.

## The browser command

`infinitary-browser-axi` (`src/core/axi/browserCommands.ts`) turns arguments into the task browser's own operations and prints their answers; every decision stays `TaskBrowsers`'s.
A ref is written as the outline shows it, with or without `@`: `@g1:e5`, `g1:e5` or `[g1:e5]`.

| Command | What it does |
| --- | --- |
| `infinitary-browser-axi` | Home: the page now, with how to use it, or that no browser is open and how to open one; reads a kept answer. |
| `open <url>` | Open a public website over https, a private site the captain allowed, or a page this Mac serves. |
| `open <url> --start <command> --within <seconds>` | The same open of a page this Mac serves, saving the command that starts it and how long it may take to answer, which the host runs when nothing answers there (`docs/task-browser.md`, "Starting a page again"). |
| `back`, `forward`, `reload` | Move the page; a form's answer is never reloaded. |
| `snapshot [@ref] [--from <line>] [--find <words>] [--full]` | Read the page as an outline window, from a line or around words; `--full` shows every line; a ref reads a cut passage in full. |
| `wait <text>` | Wait up to ten seconds for words, then read the part that holds them. |
| `click @ref`, `hover @ref`, `drag @from @to` | Pointer input on a control. |
| `fill @ref <text>` | Put text in a field, replacing what it holds, or choose a list's option of that label; never sends a form. |
| `fillform @ref=<text>...` | Fill up to 50 text fields in order without sending. |
| `upload <path>...` | Give a page that asked for a file one from the task's working copy (`docs/task-browser.md`, "A page that asks for a file"). |
| `press <key> [@ref]` | Press a key on a control or on what has focus. |
| `scroll <up\|down\|top\|bottom> [@ref]` | Scroll the page, or bring an element into view. |
| `screenshot [name] [--uid @ref] [--full-page] [--reason <why>]` | Photograph into the evidence folder; the crewmate opens the file with its read tool. |
| `pages`, `selectpage <n>`, `closepage <n>` | The browser's pages, which is current, and closing a second one. |
| `console`, `network` | The page's bounded diagnostic lists. |
| `withdraw` | Take back a request still waiting for the captain, keeping the browser as it is. |
| `stop` | Stop the browser, or withdraw a request still waiting for the captain. |

It offers nothing that runs script on a page (`eval`, `run`), uploads a file the page did not ask for or one from outside the task's working copy, answers a dialog, emulates a device, profiles (`lighthouse`, `perf`, `heap`), updates itself or installs a hook.
It shows content first, following the captain's ten AXI principles:

1. Its answers are TOON.
2. Pages, console messages and network requests list as rows of three or four fields.
3. An outline shows a bounded window with its size and where it sits, `--full` shows it all, and a ref reads a cut passage.
4. A page answer opens with its aggregates: the page's title, address, ref book, how many controls carry a ref, its place among two pages and the errors it logged since the last answer, then what the command did (`BrowserPageFacts`).
5. An empty list says so (`0 messages`, `0 requests`), and so does a browser that is not open.
6. A refusal prints the browser's own words as an error on stdout, which say what to do instead, with exit 1 (`REFUSED`, `BUSY`); a malformed ask exits 2 before reaching the browser.
7. The crewmate's one prompt line is the session hook, and a wake about its browser names the command for its fresh look, carrying none of the page.
8. The bare command shows the page, not help.
9. Each answer ends with `help`: how to read on, from facts the window knows, and the browser's rules where they apply - the sign-in rule where a page opens, the payment rule and what a purchase review names on the home view and in the help of `click` and `press`, the signed-in rule on every answer from a browser that may show the captain's account, and the document rule on the home view and in the help of `click`: keep a site's one-time letter or receipt by downloading and opening it before other work, never by a screenshot, and report `needs_firstmate` when it is lost (INF-2375) (`BROWSER_RULES`).
10. Every command has its own `--help`, `-v` answers fast, and the home view names the command's path and purpose.

The words a crewmate reads in an answer name the commands, through `browserCommand` (`src/core/browser/commandWords.ts`).
A refusal is typed by `TaskBrowsers`, never read off its words (`BrowserAnswer.refused`).

## The integrations command

`infinitary-integrations-axi` (`src/core/axi/integrationCommands.ts`) reaches the integrations the captain connected (`docs/integrations.md`): discover, then call (the captain's q1 on INF-775).
The bare command lists them with who each is signed in as and its actions, each with its rule and the input names its schema requires, `show <name>` lists one's actions with what each does, its rule and its input's JSON Schema, and `call <name> <action> '<json input>' --reason 'what it does and why'` calls one.
The input is one JSON object, checked before it is sent, and a malformed one exits 2.
Every decision stays `IntegrationsService`'s: a paused integration, an action turned off and an action that asks the captain each print the service's words as an error with exit 1 (`REFUSED`).
For an action at Asks you, a missing reason exits 2 before any card; with a reason, `REFUSED` means the held call has not run yet and the app has raised its own approval card.
The crewmate waits for the existing `write-answered` outcome instead of authoring another card or repeating the call.
`ask-ahead '<json list>'` asks the captain once for the calls a job needs before it makes them: one to eight rows, each `{"name", "action", "input", "reason"}`, its input an example in the action's own shape (`docs/integrations.md`, "Asking ahead").
Nothing runs; it prints each row's state (asking, allowed, same or refused) under a note saying what waits on the app's card, and a list that is not JSON, not a list or malformed exits 2.
A task on this Mac is granted it whenever the host has a command process, and a task on a computer that runs work where the home says it reaches them (`docs/integrations.md`, "On a computer that runs work").
Its kept answers follow the shell's limit as the browser's do.
There, a call waits on this Mac at most until 750 milliseconds before the command would be given up, so the command always prints an answer, and a call not yet sent then is never sent.

## The files command

`infinitary-files-axi` (`src/core/axi/fileCommands.ts`) copies a file from another of the captain's computers into the task's hand-over folder (`docs/files.md`).
The bare command names the computers, `ls <computer>:<folder>` lists a folder on one, and `get <computer>:<path>` copies one file and prints its path there.
A missing or extra target, or one with no computer before its path, exits 2 before reaching the app.
Every decision stays the home's `FileRouter`: a refused path, a computer out of reach and a task that is not running each print its words as an error with exit 1 (`REFUSED`).
A copy's help tells the crewmate to read it where it is and never to print, quote or paste its content.
Its kept answers follow the shell's limit as the browser's do, and a later command that finds an earlier copy finished says so before its answer, with the words "this command was not run".
On a computer that runs work, a call waits on this Mac at most until 750 milliseconds before the command would be given up, as the integrations command's does.

## The feedback command

`infinitary-feedback-axi` (`src/core/axi/feedbackCommands.ts`) drafts a `/feedback` report for Infinitary's own public project (`docs/feedback.md`).
`diagnostics` prints the typed facts a report carries, `similar <words>` lists the project's matching issues once its words pass the guard, and `draft` reads its body from the file it names, relative to the shell's folder, at most 256 KB, runs the guard and keeps the draft for the captain's click, or answers a filled-in link without a GitHub sign-in.
A missing or malformed flag exits 2 before reaching the app; a guard refusal names each match and its kind with exit 1 (`REFUSED`).
It never sends anything itself.

## Infinitary from your terminal

`infinitary-axi` (`src/core/axi/captainCommands.ts`, door `src/core/axi/commandDoor.ts`; INF-1894 and INF-1895, from INF-1880's and INF-1893's agreed plans) is the one command a person runs rather than a crewmate: Infinitary from any shell of theirs on the first mate's computer, as the captain.
It uses the same launcher, but it enters through the connection's local door (`docs/connection.md`, "The local door"), never the task channel: the launcher reads the door's `address`, `pin` and `key` from `local-door/` in the data folder, `INFINITARY_DATA` or else the release's own (`~/Library/Application Support/infinitary` on a Mac, `$XDG_CONFIG_HOME/infinitary` or `~/.config/infinitary` on Linux), and posts to the door's `/command` path over TLS 1.3 with curl pinned to the door's key, the door's key in a header read from a file only this user can read.
No door files mean the app is closed: it prints `NO_CHANNEL` and exits 1.
A task's shell, which carries `INFINITARY_AXI_KEY`, is refused at once, and the door refuses the crew's programs even with that variable cleared: the command is never for the crew ("Never the crew's" below).
The connection answers the path by the door's key alone,
never from a web page,
and the door runs each request in the command process as the captain,
the actor the window on this computer has (`AxiChannel.person`).
It sends no shell limit, start or id, so no answer is kept for a later command.
The inbox's switch in Settings, Integrations, is the command's: off, every verb is refused with exit 1 and the notes stay (`docs/integrations.md`, "The inbox").

It follows the captain's AXI principles: TOON on stdout, `--json` on every command, three or four fields a row with `--fields` and `--limit` (50 by default), whole counts, `help` lines naming the next commands, exit 0 for an answer, 1 for a refusal and 2 for a malformed ask, and errors on stdout as `error` and `help` lines.
Bare, it shows `bin`, `description`, the open cards, the task lanes' counts, the working tasks, the crew's counts and each provider's allowance, then the next commands.
A provider's allowance row, bare and in `allowance`, reads one window of its plan (`planWindowOf`): of the windows that bound the whole account, the one with the least left, and once the plan is spent, the spent one that resets last; a window that bounds nothing, such as Claude's extra usage, never fills it (`boundsNothing`, `src/shared/quotaSignals.ts`), and a provider with no account-wide window reads its narrower ones the same way (`captainCommands.allowance.test.ts`).
Its nouns are the window's own reads: `card` (list, show one as plain words with its place, buttons and questions, its thread), `task` (list by lane, show, search, the crewmate's record), `activity`, `allowance`, `project`, `automation` and `knowledge`.
Its changes are the window's own buttons,
as the captain:
`say -` sends the captain's words,
read from standard input or typed in its place,
to the first mate as from the window's input,
with `--card`,
`--task` and `--project` naming what they look at and `--file` adding a text file,
and answers at once;
`--wait` waits up to `--for` seconds (45 by default,
at most 50) for the first mate's reply line beside those words and prints it with any card the first mate showed or revised meanwhile.
`card act <id> <button>` presses a card's button;
`card show` prints an open card's `version`,
and `--version` sends it back as the press's offer and lifecycle,
which the app checks exactly as it checks a window's press (`docs/card-evidence.md`),
so a button whose answer the app binds to the offer shown,
such as an approval of a crewmate's held calls,
refuses a press on a card redrawn since;
a press with no version sends none,
which an approval of a crewmate's held calls refuses;
with `--answer name=value` (repeated) answering the body's questions and `anything_else=<words>` the card's own field;
a checkbox question takes one `--answer` per box it ticks,
and `name=` alone leaves every box unticked,
as the window sends a question emptied by hand,
so `--answer inf-allow-<ask>=` leaves that row of an approval card unticked;
a value the question does not offer,
or `name=` beside a tick,
exits 2 before anything is sent,
except under a question with a Something else row,
which takes words of your own;
`card reply <id> -` writes in its thread,
and `card close <id>` closes it.
`card list` names each card's place - `on_stack`, `aside`, `waiting`, `inside <run card> (<its place>)` for a row of an automation card, listed under it, or `ended` - and `--place` lists one; `card show` prints the place in words and answers for a row's id (`docs/card-threads.md`, "Where a card is"); `card act`, `card reply` and `card close` on a row refuse, naming the automation card that answers it.
`card aside <id>` puts a card aside and `card forward <id>` brings it forward, to the front of the stack, from aside too, through the requests the window's minus and its show send (`inf:cards:minimize`, `inf:cards:show`), which `api` reaches as well; `card forward --all` brings every put-aside card back (`docs/card-threads.md`, "Moving a card").
Each prints the card it named, `moved` (that card, the automation card a row is drawn in, or `nothing`), its place in words read after the move and, for a card waiting off the stack, `arrives` (`on_stack` for a card waiting for its author's answer, whose answer clears a put aside, else `aside` or `on_stack` as the move saved it); a card already aside answers `aside: already`, and `--all` lists each card it brought back with its place.
A card waiting for a story note's merge or its author's answer moves nothing, and its place words say when it shows.
A move is the captain's from the command, as every change is, though it writes no record of its own to carry the mark.
A card's kind shows with `--fields`.
The bare command's cards show the same place in place of their kind.
`task steer <key> -` and `task interrupt <key>` are the Crewmate tab's,
and `task start|stop|continue|drop|queue|unqueue <key>` the record's and the board's buttons;
a drop sends what the record's review lists and names the tasks waiting on it or underway.
Nothing to do is an answer with exit 0 that says so: a closed card closed again answers `closed: already`, a stopped task stopped again `stopped: already`, a running one started again `started: already`.
A button the card does not have, an unknown question or a verb the noun does not know exits 2 naming the valid ones; the app's own refusal prints its words with exit 1.
`api` reaches any request of the published contract the command reaches (`docs/contract.json`): `api list` lists them, `api show <channel>` its arguments, and `api <channel> [arg]...` sends one, each argument read as JSON when it parses and else as words (`--string` keeps words, `--input` reads the list from a file); the arguments are checked against the contract before anything is sent, and a refusal names the argument's position with exit 2.
It reaches every core request a view of this computer reaches, not a computer's work, not Secrets, not what only a window asks (`VIEWER_CHANNELS`, `src/core/dispatcher.ts`: a task browser's pictures, and this computer's own window saying it is open or holding work for an update) and not what only the window's program asks (`PROGRAM_ONLY_CHANNELS`, `src/shared/ipc.ts`: the link Join by its address holds there), reads and changes alike.
Each refused request exits 1 with the app's words and is never sent on, and `api list` names none of them.
Every request runs as the command's (`asTheCommand`, `src/core/askedFromTheCommand.ts`), so each event the captain's change writes on a task's timeline carries `through: "command"` (`TaskWriter.addEvent`), and the record's Activity line ends "From infinitary-axi."
(`condenseActivity`): the record and the first mate reading it tell a change from the command from a click in the window.
The three other records the first mate reads keep the same mark (INF-3898's plan, piece 2): a message `say` sends (`captain_asks.through`, stamped by `TaskCapture.openAsk`), a reply in a card's thread (`card_messages.through`, `CardStore.appendMessage`) and the choice that closes a card (`cards.resolved_through`, `CardStore.resolve`) record `command`, and older rows read as unmarked.
A call's voice answering the card in front marks the same three `voice` instead (`asTheVoice`; `docs/live-voice.md`, "Answering the card in front"), which the first mate reads as spoken on a call and the window draws as said on a call.
The first mate's turn says "from infinitary-axi" beside each: under the captain's own words ("Sent from infinitary-axi."), on a first mate card's choice, and on the context block's card resolution, task click and thread lines, as a panel's click names its panel; its core prompt says the mark is the captain, a script or an agent of theirs, with the window's authority.
The window shows "From infinitary-axi" beside the captain's line in the last turn and under it in a card's thread (the captain's answer); crewmates are not told about the mark.
`watch` prints the pushes the core sends after a cursor, waiting up to `--for` seconds for the next one; the door keeps the latest pushes numbered from a fresh epoch each run, so a cursor from before answers `reloaded`, and `--only` or `--channel` narrow it.
`setup` writes a thin skill, `~/.claude/skills/infinitary-axi/SKILL.md` or under `--dir`, that only points a person's own agents at the command (the captain's pick); `setup --check` exits 1 while it is missing or stale.
The skill stays the person's own: the personal skills a crewmate is given (`personalResources`, `src/core/session/personalResources.ts`) never include `infinitary-axi`, in either skills folder (the captain's answer on its review).
`note -`,
with the words on standard input,
or `note "<words>"`,
and `receipts --after <cursor>` are the inbox's verbs,
word for word:
a note records one event and answers its id,
whether this drop recorded it,
and how many rules listen;
`--request-id` makes a repeat record once,
and `--source` names where it came from.
A request id or source is one word of letters, digits and `._:@/+-`, at most 128; anything else, or a note with no words, is refused with exit 1.
`infinitary-inbox-axi`, its old name, answers the same until the captain retires it, each answer opening with the line `notice: infinitary-inbox-axi is now infinitary-axi; the old name still works`; with `--json` the same words are the answer's `notice` field instead, so the answer still parses (`withRenamedNotice`).
A script written for the old inbox may name the inbox's folder, `<data>/integrations/inbox`, in `INFINITARY_INBOX`; when `INFINITARY_DATA` names no data folder, the launcher takes the one above it.
Each run of the old name keeps when it ran and from which working folder in the inbox's folder (`old-name.json`), and the Infinitary command box in Settings shows that one line, so the captain sees what still runs it before retiring it, and a recorded run raises a card, once per folder, that the next version removes the name (`docs/integrations.md`, "The inbox").

## Never the crew's

`infinitary-axi` acts as the captain, so a crewmate never runs it, and two checks refuse the crew (INF-3901).
The launcher refuses a shell that carries a task's key, `INFINITARY_AXI_KEY`, before it reads the door.
A shell can clear that variable, and every program of the account can read the door's key, so the door checks again from the system's side (`CommandDoor`, `loopbackCaller` in `src/core/placed/loopbackCaller.ts`).
For each request it reads which program holds the other end of the loopback connection, and refuses it when the program is the crew's: `infinitary-axi is for you, never for the crew, and a program Infinitary started asked, so nothing was sent.`, exit 1.
A program is the crew's when Infinitary started it, directly or through programs it started, which covers a crewmate's agent, its shell and anything the shell runs, whatever their environment says: the launcher with the variable cleared, another script that calls it, or a request written by hand.
It is the crew's too when it is in the process group of a shell Infinitary started for a crewmate's command, until that shell's task closes, which covers a program the shell left running with `&` or nohup after the shell ended and its parent became the system's.
Infinitary starts each such shell in a group of its own, numbered after the shell, and keeps that group for its task while the app runs (`ShellGroups` in `src/core/placed/shellGroups.ts`, filled by `JobManager`); a task that closes or is removed is forgotten.
A computer that runs work forgets a task's groups at the home's first clean-up order for it (`inf:session:clean-temp` or `inf:session:clean-files`), which the home sends only for a closed task; a close of its conversation there alone may be a move to another computer, whose task is still open, so it forgets nothing, and a computer a task moved off keeps that task's groups until its run ends.
Once that shell has ended, a living program with the group's number leads another group with a reused number, so it is not taken for the shell.
A Claude crewmate's client starts each command's shell in a group of its own too, which the app does not start, so the client is told to run each command through `resources/axi-bin/infinitary-crew-shell` (`CLAUDE_CODE_SHELL_PREFIX`; `docs/claude-client.md`, "A crewmate's shell").
That program tells the task channel its process number with the task's key, then runs the command; the channel keeps the shell's group for the key's task (`claimShellGroup`) only when the program, or the shell that started it as a child, leads that group and Infinitary started that leader, directly or through programs it started, so no program can name another's group; a claim it could not keep is logged.
The app never hears that shell end, so it keeps the shell's birth stamp from the process table: a living leader of the group with another stamp took the number later, and is not the crew's.
On a Mac it finds the connection's owner with lsof, on Linux in `/proc/net/tcp` and the programs' open files, and on Windows in the system's connection table; on each it reads the parents and groups in the process table (`readProcesses`), reading only process numbers.
On Windows a shell's group is a Windows job the app makes for it, since Windows has none: a crewmate's Pi shell leads one from its start, and `infinitary-crew-shell` tells the app its Windows process number, which Git Bash reads from `/proc/$$/winpid`, so the app makes it lead one before it runs a Claude crewmate's command or, for a Windows `.cmd` task command launcher, runs `infinitary-win-launch` (`--exec`; `docs/heavy-runs.md`, "On Windows").
There `infinitary-crew-shell` runs the command as its child rather than replacing itself, so its number stays its own while the command runs, and a program is in a crew shell's job by the birth the app kept for that job, never by which program holds the leader's number later.
A heavy run the shell starts leads a job of its own made inside the shell's, and its wrapper reads as having no parent, so its programs are the crew's through the shell's job around the run's: a program is in a crew shell's job when that job lists it, whatever jobs the app made inside it.
A request whose caller the system could not name is refused too, with help to run the command again.
The yes at a computer (`docs/managed-policy.md`, "A yes on this computer") follows the same rule: `infinitary-axi` never reaches its answer and end requests (`PERSON_HERE_CHANNELS`), the local door refuses them to the crew's programs, and the work commands that answer it, `work allow` and `work end`, go through a door of the running work's own that reads the caller the same way (`LocalYesDoorServer`).

The account stays the only boundary on the computer (`docs/connection.md`, "Reading the key is the permission"), and a crewmate's shell runs with no sandbox (the captain's decision in `src/core/pi/bashTool.ts`), so the door cannot refuse:

- a program that starts a process group of its own, as setsid and tmux do, once the program that started it has ended;
- a program a crewmate hands to the system to start, such as through launchd or another app;
- a program left running from before the app last started, whose shell's group the app no longer keeps;
- on Windows, a program a shell started when Windows had given the shell a number whose earlier job still held a program, since the app makes no second job under that number (`docs/heavy-runs.md`, "On Windows");
- a program a Claude crewmate's shell left running when the person set their own `CLAUDE_CODE_SHELL_PREFIX`, which the app keeps, or when the program could not tell the app in time, since the command runs either way;
- the local door's connection path, which the window uses and which admits by the door's key alone.

The first two and the last take a deliberate way round.
The other three can happen in ordinary work: a program still running when the app restarted, a Windows number given again while its earlier job still runs, or a Claude crewmate's command on a computer whose own Claude setup names a prefix.
Nothing a crewmate is given points it at the command (`docs/personal-resources.md`), and the door refuses it from a crewmate's own shell, through another script, by hand or with a cleared variable.

## The Secrets foundation command

`infinitary-secrets-axi` uses the same launcher and command process, with no browser dependency.
The optional grant is exercised only with disposable adapters today; the normal app entry supplies no protected owner and production tasks do not receive it.
A local task granted the facade receives `CREWMATE_SECRETS_LINE` from `src/core/secrets/commandWords.ts`, naming discovery, exact requests, withheld values and the separate approval boundary.
A shell without that grant receives no such instruction.
A task on a computer that runs work whose app takes such uses is granted the same facade on that computer's own task channel: `list` and `show` ask the home, and each use is decided by the home's Secrets and run there ([`secrets.md`](secrets.md), "On a computer that runs work").
A task on any other computer is granted the catalog alone and receives `CREWMATE_SECRETS_CATALOG_LINE`: `list` and `show` ask the home, and every use answers `unavailable` ([`secrets.md`](secrets.md), "Current command seam").
Bare invocation and `list` show the metadata of every secret the captain added,
`inject` submits an exact operation using references,
`ask` asks the captain to keep a secret by name,
place and reason,
`bring` asks to bring secrets from another tool's command or file or a key a page in the task's browser hides from it into Secrets,
which Infinitary runs or reads itself ([`secrets.md`](secrets.md),
"Bringing secrets from another tool" and "Bringing a key a website shows"),
and `status`/`cancel` read or withdraw unused requests,
`cancel` also withdrawing a waiting ask or bring by its id.
For `bring`, `reads: "json"` selects explicit top-level string fields, and a trusted command that needs a kept key can name a `uses` mapping of environment variables to references, subject to fresh confirmation.
On a computer that runs work, `bring` runs the tool there and sends its values to the home once: only the ticked ones for Bring into Secrets, or every value a `lines` source holds for Read it; a `uses` mapping's kept keys come from the home for the one run the captain's press confirms, and a home whose app cannot hand them refuses it ([`secrets.md`](secrets.md), "Bringing secrets from another tool").
There is no value-returning getter, approval operation, raw output mode or global environment export.
The channel's task label is organizational context, not authenticated secret authority.
The channel adds the calling shell's working folder to an `inject` request as its working directory, a fact the owner binds, never authority.
The operation boundary, backend requirements and current limitations are owned by [Secrets](../primitives/secrets.md) and [`secrets.md`](secrets.md).

## The bridged crewmate app-tool commands

Seven commands (`src/core/axi/appToolRegistry.ts`,
`src/core/axi/appToolCommands.ts`) carry the 28 crewmate app tools:
six bridge 25 of them onto the task channel (`AxiChannel.grantAppTools`,
granted after `openReads.serve` and `serveAnswerFiles` on the home in `CrewSessions` and on computers that run work in `SessionHost`),
and `infinitary-app-axi` holds the three an unsafe data reader alone is served (`web_read`,
`integrations`,
`use_integration`),
under the first mate's command and verb names for the same tools;
it has no launcher,
since a reader has no shell,
and only a command tool runs it ("With no task channel" below);
panel tools stay home-only.
Every crewmate reaches these only as commands ("Served as commands" below);
each one's schema,
description and code stay one tool's,
which its command is generated from,
`sql` (`docs/ui-plugins.md`,
"Agents' queries") and `guide` among them.

| Command | Verbs (and the app tool each calls) |
| --- | --- |
| `infinitary-task-axi` | `report` (`report`), `progress` (`note_progress`), `followup` (`file_followup`), `program` (`start_program`), `tasks` (`tasks`), `conversation` (`conversation`), `sql` (`sql`), `guide` (`guide`) |
| `infinitary-card-axi` | `emit` (`emit_card`), `close` (`close_card`), `reply` (`reply`), `revise-action` (`revise_required_action`) |
| `infinitary-change-axi` | `prepare` (`prepare_change`), `open` (`open_change`), `check` (`check_change`), `merge-card` (`show_merge_card`) |
| `infinitary-forge-axi` | `read` (`github_read`), `write` (`github_write`), `workflow` (`read_workflow`), `artifact` (`download_artifact`) |
| `infinitary-knowledge-axi` | `search` (`knowledge`), `record` (`record_knowledge`) |
| `infinitary-panel-axi` | `lint` (`lint_panel`), `place` (`place_panel`), `capture` (`capture_panel`) — home only |
| `infinitary-app-axi` | `integrations` (`integrations`), `use-integration` (`use_integration`), `web-read` (`web_read`) — an unsafe data reader's, through its command tool only |

A granted call reaches its tool through `answerAppToolOp` (`src/core/axi/appToolCalls.ts`),
which the channel and the evaluations' shell stand-in (`docs/account-evaluation.md`,
"The app's tools as commands") share.
Each verb is generated from its tool's TypeBox schema and description: scalars become `--kebab-case` flags (strings also accept `--<flag>-file` when non-colliding, and a flag written with underscores, such as `--card_id`, resolves to its dashed flag), booleans take `--<flag>` bare, `--<flag> true|false`, `--<flag>=true|false` or `--no-<flag>`, scalar arrays become repeatable flags (plus `--<flag>-json` and `--<flag>-file`), a field that takes one value or a list of them is such a flag whose single use sends the value by itself, a field that takes text or `null` reads a value that is not JSON as that text, objects and object arrays take inline JSON, `@<file>` or `--<flag>-file`, object arrays also take `--<flag>-json` (so every list accepts the `--<flag>-json` form help's `forms` names), and a `--<flag>-json` value written `@<file>` is read from that file where the seat has files, as help's `forms` says a JSON flag takes `@file`, an object of at most three plain fields also takes one flag per field, `--<flag>-<field>`, such as report's `--check-back-minutes` and `--check-back-waiting-for`, when none of those flags is taken (`flatFields`; given beside the object's JSON it is refused), and `--input` takes the whole call as one JSON object, inline (a value starting with `{` or `[`), `@<file>` or a file path, with any flag beside it replacing that field.
A verb whose only required field is a string takes that value as one argument after the verb, as `progress "Tests pass"` or `close card-1`; a second argument, the same field given as a flag too, or an argument to a verb with no required field or with another one is refused.
A command's `--help` is an index: one usage line per verb and how to read a verb's help.
`<command> <verb> --help` is a concise, complete reference, as axi.md's principle 10 asks: the usage line; every flag in a `required` or an `optional` table, each row with its type and the first sentence of its description; the first sentence of the tool's description and of each nested field's; the flag forms the verb's flags use; and two or three examples built from the schema, a lone required text given as the bare argument where the verb takes one.
The first mate's examples send only required fields wherever a verb has one, since its optional fields are routing facts, such as the card and message a steer answers, that a copied example would assert without holding.
Each row gives back its schema whole: a scalar's type names its limits (`integer, 1 to 500`), an enum's type is its allowed values (`open|closed`), and a JSON flag's type is its whole shape TypeScript style (`{label: string; state: 'done'|'current'|'next'|'skipped'}[]`, `?` marking an optional field) with its limits.
A first sentence is cut from the description's own words at the first `.`, `!` or `?` followed by a space and anything but an opening bracket, as the served-sentence check splits them, and never reworded (`firstSentence`); the stop of `e.g.` or `i.e.` ends no sentence, so a description that opens with an example, such as forge read's `--path`, keeps it.
When a cut shortened any description, the answer ends with a `help` line naming `--full`, and the first mate's with a second naming `--help <option>`.
`<command> <verb> --help --full` gives the same rows with every description word for word, and its `forms` also says how `--input` reads, how to read a shape and a nested field's path (`APP_TOOL_FLAG_FORMS`).
The 28 verbs' concise help totals at most 0.6 times the text the same tools' schemas and descriptions carry (`appToolHelp.test.ts`).
`show_merge_card`'s `story` carries `prepare_change`'s story schema, since a command's schema reaches the crewmate only as its help.
Whole help carries the tool's description and every top-level and nested field description word for word;
calls validate through the shared `validateToolArgs` check and run through the bound tool's own `run`,
so refusals stay with their owner and exit 1 (`REFUSED`),
and malformed calls,
whether the parser or the schema check refuses them,
exit 2 (`VALIDATION_ERROR`) naming the field and listing every flag of the verb with its type,
required ones first (`verbFlagLines`),
so the retry needs no help read;
a refusal quotes at most the first 80 characters of an argument and says how long it was (`quoteArgument`);
and verbs past Pi's 3-second cap (or past the command's one-minute bound on shells without a cap) park and answer `running:`.
Each bare command shows the task's state for it (such as open cards or delivery state) beside the command's bound verbs and help; on a computer that runs work it asks the home for that state (`inf:work:task-command-facts`) when the home lists the `task-command-facts` contract change, and with an older home or the home out of reach it shows the verbs and help alone.
Command answers pass through `shapeAppToolAnswer` (`src/core/axi/appToolAnswers.ts`) in the command process,
while the tool behind it keeps its own answer:
each shaped answer is TOON with aggregates first,
minimal default fields,
definitive empty-list lines (`0 matching tasks`,
`0 checks`,
`0 jobs`,
`0 files`,
`0 items`,
`0 projects`,
`0 matching entries`,
`0 rounds`),
and `help` only where it names a concrete next command,
such as a list's next page,
a task's overview or a failed job's log:
an answer that fully answers its call ends without one.
`tasks` key overviews keep every field the by-key read keeps (`docs/task-record.md`:
each field of 1,000 characters or fewer,
and `resolution`,
`plan_parts` and a closing offer's `card_words` at any length,
a closing body in `resolution` as its words),
since each field read costs a crewmate a request,
with `policies` cut to their values;
they name each field that read left out with its character size and a `--field` read hint,
and leave out more,
longest first and named the same way,
only where the answer would pass the 30,000 characters a crewmate's shell shows whole (`SHELL_WHOLE_MAX_CHARACTERS`);
a `timeline` or `reports` read shows its entries newest first with the `--next` that gives the older ones;
`read_workflow` job logs summarize passing steps and surface non-success steps;
`check_change` drops the duplicate bullet list and encodes checks as compact rows (keeping `detail` and `link`);
`github_read`,
`github_write`,
`download_artifact`,
`knowledge`,
and `note_progress` strip `requestId`,
`nextPath: null`,
and plentiful `rateLimit` while preserving gateway `note` and `retryAfterSeconds` and emitting compact TOON.
Tool repetition (`SessionCompletionStore`) and the transcript view (`crewTranscript`) recognize a bridged command and verb as the underlying tool it calls.
Every served crewmate mention of the 28 bridged tools (prompts,
tool descriptions and parameters,
refusals,
wakes,
briefs,
runbooks and crew skills) goes through `appTool` and `renderAppToolMentions` (`src/core/axi/appToolWords.ts`),
which name each as its `<command> <verb>`.
Text in `src/shared`, which cannot import the words helper, takes the name from its core caller: the Already allowed list (`alreadyAllowedWords`), the standing override (`standingOverrideWords`) and the kept write's hold (`softHoldWords`) are each handed `appTool("github_write")`.
First mate text names the first mate's own commands ("The first mate's commands" below).

### Reading a review window

A review, such as a weekly look back over the person's own setup, reads a past window of the record through two reads of `infinitary-task-axi`, with no copy of the database.
Both answer from the home's record wherever the crewmate runs,
page with `next` and keep each page within both bands a crewmate reads it through:
the band its tool answers whole (`WINDOW_PAGE_CHARACTERS`,
`src/core/pi/windowPages.ts`) and,
once the command shapes it,
the 30,000 characters its shell shows whole (`windowPagePrintsWhole`),
so no page is cut or goes to a file.
`--since` and `--until` each take a number of days back from now (`7`, `0.5`), a date alone as local midnight (`2026-12-14`) or a time (`2026-12-14T09:00:00Z`); `--until` is now when absent, and a window whose start is later than its end is refused (`reviewWindowOf`, `src/shared/reviewWindow.ts`).

`tasks --since` lists the tasks whose record was updated inside the window, both ends included, newest first (`TaskSelectionInput.since`).
The first page reads the window's whole order once, as any list's kept cut does, so a task updated while the pages are read neither moves nor shows twice; `since` is refused beside `key`, `field`, `projects` or `skip`, and `until` without `since`.
Each row is a list row (`taskListRow`) with the task's `task_id`, `kind`, `project`, `priority` and `updated_at`, its goal, policies and the rest one by-key read away as a list row's are, and adds: `decisions`, each card about the task closed inside the window, with its choice, how it ended, the answers to its questions and what its field sent (`windowDecisions`, read by the task's kind and time index and served by the by-key read's own projection, `servedDecision`, so an unsafe data reader's are marked the same way); how the task closed (`status`, `closed_reason` and `outcome_summary`); its `change` (branch or pull request); `rule`, the automation rule its work came from, a program part's through its program; and `usage`, its token use and estimated cost inside the window, by model.
The first page also carries `summary`: every usage ledger row dated inside the window (`windowUsage`, `src/core/storage/windowUsage.ts`), summed in all, by project, by rule, by model and for the first mate's own turns; a row under a task the record no longer holds is summed as `other`.
Each total counts a ledger row once, and `cost` sums only the priced rows (`PRICED_RECORD`), null when none was priced.
A row too long for a page alone names each field it leaves out with the by-key read that gives it whole (`windowRowThatFits`).
No part of the read that grows with the window or its page holds the main thread: the window's order and token use come whole from the record process (docs/usage.md, "Off the main thread"), and the main thread builds one row, or draws one page it tries, in each turn of its event loop (`windowPage`, `src/core/tasks/taskQuery.ts`; `packWindowPage`), so a row is as its task stands when its own turn comes.

`conversation --since` pages the person's own side of their conversation with the first mate in the window, newest first: their messages (with `replaces` and `taken_back` where they edited or took one back, and `through: command` on one their own command sent, which a script or an agent of theirs may have run), their presses of a card's buttons and the lines they typed under cards, read from the conversation's own read (`readConversationWindow`, `src/core/storage/conversationWindow.ts`, over `readConversation`).
Nobody else's words are rounds: the first mate's replies, a crewmate's lines under a card and a choice a card made itself stay out.
Its `next` carries the window and where its last page ended, so it continues with no state kept; a round too long for a page alone keeps its start and says how long it was.
A card's title and button words on an unsafe data reader's task are marked as every agent read of a reader's card marks them (`servedConversationRounds`).

On a computer that runs work, both go home (`inf:work:tasks` with `since` and `until`, `inf:work:conversation`) only when the home lists the `review-window-reads` contract change; with an older home each is refused, saying to update Infinitary there or what to read instead, since that home would drop the window and list tasks outside it.
An unsafe data reader is refused both: its command tool answers both verbs `REFUSED` ("With no task channel").
The first mate's `tasks` reads the same window.

### The first mate's commands

The first mate has no shell and gets none.
It is served two tools: `app_command`, which takes one line of the app's own commands, and `read_more`, which reads on in an answer of it too long to serve whole.
The tools behind the commands never reach its model as tools of their own.

| Command | Verbs (and the app tool each calls) |
| --- | --- |
| `infinitary-card-axi` | `emit` (`emit_card`), `close` (`close_card`), `flag-duplicate` (`flag_duplicate`) |
| `infinitary-crew-axi` | `spawn` (`spawn_crewmate`), `steer` (`steer_crewmate`), `interrupt` (`interrupt_crewmate`), `status` (`crew_status`), `log` (`supervision_log`), `flag-missed` (`flag_missed_escalation`) |
| `infinitary-task-axi` | `tasks` (`tasks`), `create` (`create_task`), `update` (`update_task`), `link` (`link_tasks`), `move` (`move_task`), `settle` (`settle_task`), `open-work` (`open_work`), `let-wait` (`let_wait`), `sql` (`sql`) |
| `infinitary-knowledge-axi` | `search` (`knowledge`), `record` (`record_knowledge`) |
| `infinitary-app-axi` | `state` (`app_state`), `change` (`app_change`), `personalize` (`personalize`), `install-plugin` (`install_plugin`), `locate` (`locate_project`), `schedule` (`schedule_prompt`), `cancel-schedule` (`cancel_schedule`), `integrations` (`integrations`), `use-integration` (`use_integration`), `ask-secret` (`ask_secret`), `give-secret` (`give_secret`), `say-on-call` (`say_on_call`), `correction` (`correction_case`) |
| `infinitary-project-axi` | `read` (`read_project_file`), `search` (`search_project`) |

`SEAT_COMMANDS` (`src/core/axi/seatRegistry.ts`) is the table.
A tool a crewmate holds too keeps the crew's command and verb, so one name means one thing to both, and every other tool joins the command whose noun it acts on.
`read_more` stays a tool because it pages `app_command`'s own answer.
A new first mate tool adds its verb there.
Its Automatic summary point comes sooner by what serving commands saves,
read from what its own conversation is served beside what the same tools served by name would take:
their schemas and descriptions,
less the two tools and the prompt that lists the commands (`seatUnservedToolTokens`,
`docs/firstmate-runaway-hardening.md`,
"Conversation length").

#### The first mate's reads

`infinitary-project-axi` reads a project's folder on this computer (`src/core/pi/projectReadTools.ts`).
`infinitary-task-axi sql`, a query over the record's views, has no `--out` here, since the first mate has no files (`createFirstmateSqlTool`; `docs/ui-plugins.md`, "Agents' queries").
`read --project <repo id or name> --path <path>` prints a text file's lines with their numbers, at most 2,000 lines and 60,000 characters a read, each line cut at 2,000 characters; `--from` and `--to` read a part, and an answer that stops before the end says where to read on.
`search` lists file names matching a glob (`--names`, against a file's own name when the pattern has no `/`, else its path in the folder), lines matching a regular expression (`--text`, in any case when it starts with `(?i)`, the inline flag other engines take and JavaScript refuses), or both, optionally under one folder (`--under`), at most 100 results from at most 20,000 entries; it skips `.git` and `node_modules`, files over 1 MB and files that are not text, and says what it skipped or where it stopped.
Its expression runs on a thread of its own for at most 3 seconds across the files it reads, so a slow one never holds the app; past that the search answers with what it found and says to search fewer files or use a simpler expression.
Both only read, and only inside the folder (`src/core/workspace/projectReads.ts`): a path is taken to its real location, links included, before anything opens, and one outside the folder is refused; a search never follows a link.
When to read rather than hand the ask to a crewmate is the read verb's description, the one home of that judgment: an ask that names its files, or that a few reads settle, the first mate answers itself, and a wider survey, anything that changes a file and anything that needs a program run goes to a crewmate.
A project's own instructions file is not read for the first mate; the description says to read it too when the answer depends on how the project works.

`app_command` (`src/core/axi/seatCommands.ts`) starts no program.
It splits the line as a POSIX shell does (`src/core/axi/commandLine.ts`), quotes and a quoted heredoc included, into commands joined by `;` or `&&`, and refuses a pipe, a redirection, a variable, a substitution that is not a quoted heredoc, or any other program.
Each verb then goes through the crew commands' generated flags, help and argument check to the tool's own `run` (`answerAppToolOp`), so every refusal and consent stays in the tool.
A flag takes no file: `@<file>` and `--<flag>-file` are left out of the help and refused.
A field named `input` is the flag `--input-json`, since `--input` takes the whole call, and every other JSON field takes `--<flag>-json` as well as `--<flag>`, an object too.
A key of `--input` is one of the verb's fields, by its name or as its flag spells it (`user-words` for `user_words`), since a model that has read the flags writes a whole call in their spelling; any other key, or one field given under both spellings, refuses the call (`parseAppToolParams`), on the crew's commands as on the first mate's.
The argument check drops a key it does not know, so without this a call would run with those fields missing.
A key that is a field inside one of the verb's fields, up to two levels down and in only one of them, such as spawn's `runs_on_ask` inside `shape`, or a small object's own flag spelling, such as report's `check-back-minutes` or `check_back_minutes`, is refused naming that field, its flag, where the key goes in its object and the key's own rule; an object whose every key is a field of the verb, such as `shape` on create, which takes shape's fields at its top, is refused naming those fields and their flags.
A quote that never closes is refused naming where it opened and the last apostrophe before it that ended single-quoted text early, with the two forms that hold an apostrophe: double quotes, or a quoted heredoc.
The line is read whole first: one part that is not a plain, known and well-formed command means nothing on the line runs.
A well-formed line runs in order, one after `&&` only when the one before it was not refused, and each answer comes under its command's name; a line whose every command was refused is an error.
The answers are the tools' own, pictures included, and are not reshaped as a crewmate's shell answers are.

The prompt lists each held tool once: its name, the call template of the command that runs it, the tool's own description, whole, and under it the field rules its verb names (`seatCommandsNote`).
The template is the crew's (`verbCallTemplate`,
below under "Served as commands"),
built over the tool's spec as its help reads it (`seatToolSpec`),
so a pointer to another tool's field is never a placeholder,
and with no file form,
since the first mate's flags take none.
A verb a crewmate holds too, under the same command and tool, shows the optional fields the crew's template shows, and the first mate's table adds the ones its own first calls send (`seatVerb` in `src/core/axi/seatRegistry.ts`); emit shows the title, which the first mate's schema leaves optional only so a reply alone can go without one, and its title and body placeholders are those fields' descriptions, which say a reply alone leaves them out, since a first mate on commands reads those rules nowhere else; update shows, in brackets, the title and short title that make an unstarted task an approved plan's piece, since a first mate shown only its start fields filed a new first piece beside the plan's waiting build, and not its start policy, since one shown it queued that build with no blocked_by.
Where a day of first mate calls named a field the verb lacks, the template shows the verb's own field in brackets under its own name, with no second name for it: update its destination `--project` and `--repository`, create its `--repo-id`, and project search its `--names`, `--text` and `--under`.
Spawn names shape's `runs_on_ask` and `review_of`, which first mates gave at the call's top: a name `field.key` in a verb's entry shows that field of a JSON object, so a shape past 200 characters shows those fields and `...` for the rest, as `--shape-json <{runs_on_ask?: string; review_of?: string; ...}>`.
Spawn, steer, update, create and settle show `--origin` and `--ask-id` in brackets, which the host refuses a work call without when its turn read several sources.
A field rule is the sentence of the field's own description that opens with the words its verb names (`rulesUnder`, read by `ruleSentence`), as the tool's help writes it out, so the rule keeps its one home in the tool.
The first mate's verbs name the rules a first call breaks when no help read comes before it: emit's action buttons with their ids, the title and short title limits under create, spawn and update, a free constraint's text under create and spawn, and blocked_by, required for when-ready, under create.
A first mate rule names a field, since the line already carries the tool's whole description, and the crew's rules are not taken; its line opens with that field's flag as the template writes it, or a list's JSON flag, since a rule such as "Required for when-ready; [] declares none" does not say whose it is and gives the whole list (`ruleFlag`).
Under the list come the crew's line on templates and help (`APP_COMMANDS_HELP_LINE`) and one saying reads, or calls that need nothing from each other's answers, may share a line joined by `;`.
The prompt orders no help read before a verb's first call, as the crew's does not: a first mate that copies the template writes a call the verb takes, and reads `--help` only for a flag the template does not show and `--help --full` for a field's whole rule.
A description says when to call a tool as well as what it does, so it is read in the list, before the first mate decides; a field's rule its verb does not name waits in the help.
Each rule is written once, in the tool's own description or field, and the list and the help are served it from there.
`SEAT_COMMANDS` holds a verb's name and its tool and no other words, and the sentences around the list say only how a command is run: a rule said a second time drifts from its source.
One sentence is the command's alone (`COMMAND_ONLY_WORDS`):
the close command's description,
in the list and in its help,
ends "While a task's note is still on the captain's screen,
leave the task open."
Without the sentence a first mate closes a finished answer's task with its note still up.
A tool's field may point at another tool's ("As create_task's short_title."); a help is read alone, so it writes the rule out (`seatToolSpec`).
Everything the first mate reads names its commands:
the prompt,
the tools' descriptions and fixed text through `inSeatCommands`,
and wakes,
context and refusals through `seatTool` (`src/core/axi/appToolWords.ts`).
Text that names a read in words, such as `app_state read models.offered`, goes through `inSeatCommands` whole, which writes the flags that run it.
Prose also uses `tasks`, `knowledge` and `integrations` as ordinary words, so `inSeatCommands` rewords those only in wording that can mean nothing but the tool, such as "the tasks tool" or "tasks by key"; text naming one any other way calls `seatTool`.
A steer's refusal answers its sender, so it is worded in the sender's words.
A saved direction, or an older message or wake kept from a version that served tools by name, may still name one; the prompt's list gives its command.
A person's own words are never reworded.

Each tool a line runs is heard as that tool's call (`FirstmateSeat.toolHeard`), so activity, emotes, decision records and the answer check read the same events.
The contract stamp covers the command tool and the tools behind it, so a changed description starts a Claude conversation over.
A Pi or Antigravity conversation resumes with its earlier calls as they were made.
Observe, in development and alpha builds, shows a first mate's call as `app_command`, as it shows a crewmate's as its shell.

### Served as commands

Every crewmate and first mate, on every runtime and in every build, reaches the app's tools only as commands; no setting serves them by name.
Under a Claude Code policy that turns permission bypass off,
a Claude crewmate runs in auto mode,
and each of its commands is a `Bash` call the client's own reviewer reads,
one reviewer request for a call it allows and two for one it blocks;
a call the reviewer blocks never reaches the app.
Under a Claude Code policy that turns its sandbox on with no unsandboxed commands, in auto mode or in bypass, the sandbox refuses the launcher's call to the task channel on 127.0.0.1, so a crewmate's shell cannot reach the app: a command run there answers that it could not reach Infinitary, and the turn goes on; a Claude crewmate is then served the app's command tool instead ("Under a sandbox policy").
`claudeBypassPolicy.integration.test.ts` measures both on the real client.
In the journeys and the phone test home (`startPhoneHome`,
`tests/helpers/phoneHome.ts`) the stand-in model writes each scripted tool call as the command line its session is served (`docs/e2e-contracts.md`).
A crewmate runs the commands in its shell where a task channel grants them:
here,
where this Mac's channel opened,
and on a computer that runs work,
where it lists the `app-tool-commands` contract change and supports a task channel (`appCommandsCarrier`,
`src/core/orchestrator/crewAppCommands.ts`).
The home reads that capability from `taskCommands`, falling back to the legacy `browsers` flag only when `taskCommands` is absent.
A fenced unsafe data reader,
which has no shell,
and a crewmate with no task channel run them through a command tool instead ("With no task channel" below),
here and on a computer that lists `app-command-tool`.
A computer that lists no change the crewmate's commands need gets no new crewmate until it updates:
the open is refused as behind,
as a reader's is where its fence cannot be kept (`appCommandsRefusal`,
`src/core/placed/placedSpecs.ts`;
`docs/helper.md`,
"Waiting for its update").
`crewmateSessionSpec` serves only the tools that are not bridged,
hands the bridged ones to the shell as `appCommands` (granted by `homeShell` here and by `SessionHost` on a computer that runs work,
which binds them from the spec's names with `appCommands: true`),
and adds one prompt line per command whose verbs it holds,
saying what those verbs do,
with one call template beneath it for each held verb:
the command,
the verb and each required flag with a placeholder,
a text in double quotes,
a field with allowed values naming them when they fit in 64 characters,
a number bare and a JSON value as `<json|@file>`,
such as `infinitary-task-axi progress --text "<One line, sentence case, factual>"` (`verbCallTemplate`).
A text or number placeholder is the field's own description,
word for word,
when it fits in 64 characters and holds no quote,
angle bracket,
`$`,
backtick,
backslash or line break,
otherwise the field's schema `title` when that fits the same way,
and otherwise the field's name (`templatePlaceholder`),
so a session reads the field's short rule on the line;
`origin`'s title names the ids it takes,
since a first mate shown `--origin "<origin>"` named the card the captain had replied under.
A verb's entry in `APP_TOOL_COMMANDS` may name optional fields its template shows too,
written as required ones are,
a JSON field as its JSON flag with its shape as help writes it up to 200 characters and past them as its own flag with `<json|@file>` (`TEMPLATE_SHAPE_MAX`),
or,
where the entry names some of the object's fields as `field.key`,
as its JSON flag with those fields and `...`,
a small object as its flag per field and a switch as its bare flag,
and optional fields it shows in brackets after the rest,
passed only when they apply (`showsWhenNeeded`);
and it may mark that its tool's description sits whole on the line under its template,
because the description says when to call the verb,
which a template cannot show and a help read comes too late to tell.
A shown list gives its flag twice, as help's flag forms say to repeat it once per item.
Progress is the one verb with both: its template shows `--plan-json <{label: string; short: string; state: 'done'|'current'|'next'|'skipped'}[]>` and note_progress's description sits under it, since a session copying the template called progress first with no plan and never between steps.
Five more verbs show the optional flag most of their calls add, which a session otherwise read help to find: `report --summary "<summary>"`, `tasks --key "<One task by key or id>"`, `infinitary-forge-axi read --path "<path>" --fields "<fields>" --fields "<fields>"`, followup's `--short-title`, open's `--presentation` and emit's `--id` and `--body-file`.
Report also shows `[--needs-firstmate "<needs_firstmate>"]`, since a session that knew the flag only by name sent it with no value and then sent the whole report again.
The flags a session's next call added after reading a verb's help, read from a day of alpha sessions, sit in brackets: report's check_back as `[--check-back-minutes <minutes> --check-back-waiting-for "<What you wait for.>"]`, tasks' `--field` and `--limit`, emit's `--actions` and `--asking`, check's `--diagnosis` with its shape, write's `--body` and `--allowance`, workflow's `--job-id` and `--limit`, and artifact's `--list`.
Tasks' `--limit` reads `<1-100 list rows (default 30) or history entries>`, its field's description built from the task query's own cap and default, since sessions shown `<limit>` sent 1,200 and 200,000 and were refused.
A verb's entry may also name sentences of its tool's own text that sit under its template (`rulesUnder`),
each found by its opening words in the tool's description or in a field's,
so the rule keeps its one home in the tool;
a tool whose version lacks the sentence shows none.
Emit shows two: the card mechanics' sentence that a decision gives 2 or 3 actions and marks exactly one default, and, where the crewmate's emit_card takes browser_handoff, that sentence's hand-off rule, a decision with exactly one action that opens the browser, since one-action cards and wrong hand-off shapes were the most common refused cards of an alpha day.
Below the lines one line says to call a verb from its template, to read `<command> <verb> --help` for a flag the template does not show and `<command> <verb> --help --full` for a field's whole rule, naming `--full` beside `--help` since a session told only to add it added it to its calls, and another says several of these commands may share one shell line joined by `;` (`appCommandsNote`).
The prompt orders no help read before a command's first use, as axi.md's principles 7 and 9 ask: a session acts from compact context and reads the rest when it needs it.
A Claude crewmate is also told,
in its runtime's note (`crewmateBackendNote`),
that a bash call running only commands listed as the app's tools needs no description (`CLAUDE_TASK_COMMAND_DESCRIPTION_LINE`):
its client's Bash tool takes an optional one,
which sessions wrote on most such lines.
The line names only those commands, whose verb and flags say what the call does: the crew transcript names any task command by its command and verb, showing a written description as the line's reading, so a load run or a browser line keeps the description that names what it ran.
The action gate leaves that description out of its pass and key (`docs/action-gate.md`, "The captain's yes").
Antigravity's field guide and tool budget are read from the served tools, so they shrink to what stays.
Its Automatic summary point is read from the served session too:
lower by the text its tools would take if they were served by name,
less its command lines (`docs/firstmate-runaway-hardening.md`,
"Conversation length").
A brief is kept with its commands written out,
for whichever reader its start mints it for;
one saved by a version that also served tools by name holds placeholders,
which its next mint renders (`renderSavedAppToolMentions`).

### Under a sandbox policy

A Claude Code policy whose sandbox lets no command out (`sandbox.enabled: true` with `sandbox.allowUnsandboxedCommands: false`) requires every command to run in the client's sandbox, in auto mode and in bypass, and the sandbox refuses the launcher's call to the task channel on 127.0.0.1, so no command a Claude crewmate's shell runs reaches the app.
Where the sandbox cannot start, such as on Linux without bubblewrap or on a platform it does not support, and the policy leaves `sandbox.failIfUnavailable` unset, its default, the client warns and runs commands unsandboxed: the shell then reaches the app as well, and the tool below is still served with its line and its refusals.
The session reads those two keys with the rest of the policy at each client start (`sandboxesCommands`, `claudeModePolicy`), and a crewmate whose shell has a task channel is served one more tool, `app_command` (`crewCommandTool`, `src/core/axi/crewCommandTool.ts`), the first mate's tool's name, with one more line in its instructions saying to run the app's commands there and never in its shell (`CREW_COMMAND_LINE`); a resumed conversation keeps its first instructions, and the tool's description says the same.
The app passes no sandbox setting to make room for it: no `excludedCommands` and no `allowLocalBinding` (`docs/harness-policies.md`).

The tool takes the lines the shell takes, read by `shellCommands` (`src/core/axi/commandLine.ts`): the app's commands by name, joined by `;` or `&&`, with text in quotes or a quoted heredoc.
A pipe, a redirection, a variable, any other program or a path to a command means nothing on the line runs, and the answer says to run anything else in the shell.
Each command then goes to the same task channel from the app's own process, as the launcher sends it: each word its own form field in order, the working copy as its folder, and no shell's limit, as the client's shell has none.
So one set of commands serves both ways in: the same tables, help, checks, consents and answers, for every command the crewmate's shell holds, the browser, integrations, files, feedback and the bridged commands among them.
The app carries them out in its own process, outside the client's sandbox, as it does a shell's, so the sandbox's network and file rules do not bind them: the task's browser opens pages within its own limits (`docs/task-browser.md`), integrations reach their services, and the app reads a file a command names (`@<file>`, `--<flag>-file`, `--body-file`, a bring's file source).
One command answers as the launcher prints it, several each under their command and verb, a line whose every command failed is an error, and a channel the tool cannot reach answers in the launcher's `NO_CHANNEL` words.
An answer too long to read whole is saved in the task's temporary folder, as every crewmate tool's is (`serveAnswerFiles`, `docs/claude-client.md`).

It refuses each command that would have the app start a program outside the client's sandbox,
and runs nothing on that line (`docs/harness-policies.md`:
never run a refused action another way):
`infinitary-stops-axi`,
whose stops the app runs at the task's close;
`infinitary-secrets-axi inject`;
`infinitary-secrets-axi bring` unless its `--from` names a file or page source alone,
since a source's `run` starts on the captain's press;
`infinitary-browser-axi open` with `--start`;
and `infinitary-task-axi program`,
whose script runs in the app's program process,
a realm that is no security boundary (`docs/programs.md`,
"The runner").
It also refuses the load wrapper's commands, which the sandbox keeps from reaching the app in the shell: `infinitary-load-axi run`, which the channel refuses anyway, and the wrapper's own `claim`, `receipt` and `peak` about its program's process group, which a line sent from the app's process does not have.
Each refusal says why, and the load wrapper's say to run the program in the shell without it.
Every other way a Claude crewmate holds to start a program refuses alike under such a policy (`sandboxedCrewSpec`):
the command tool of a crewmate with no task channel ("With no task channel") refuses a line holding `infinitary-task-axi program` in this tool's words,
at the same command this tool would refuse the line at,
and runs nothing on it,
while any other line runs as it does without the policy.
The brief still lists the command, as above.

The action gate passes a line through the tool exactly as it would through the shell (`claudePass`, `docs/action-gate.md`).
In auto mode the client's allow rule runs the app's tools without its own reviewer, so a line that passes nothing meets Crew actions as on any other runtime (`claudeActionGate`); under a policy that ignores that rule (`allowManagedPermissionRulesOnly`), the client's reviewer reviews the line and Infinitary's reviewer is not asked as well.
The task's record leaves the tool's calls out as it leaves out a shell's task commands, the Crewmate tab's transcript names each by its command and verb (`crewActions.ts`, `crewTranscript.ts`), and a hook sees the call as `mcp__infinitary__app_command` with the line in its `command` (`docs/hooks.md`).

### With no task channel

A seat whose commands no task channel carries is served them through one command tool over the tools it holds (`heldCommandTool`,
`src/core/axi/crewCommandTool.ts`):
an unsafe data reader,
which has no shell,
and a crewmate whose computer opened no task channel,
such as the home computer when its channel failed to open (`openTaskChannel`,
`src/core/browser/homeTaskBrowsers.ts`) or a computer that runs work without one.
It carries the same carrier as "Under a sandbox policy" above,
`app_command` (`mcp__infinitary__app_command` to a Claude model) with the same lines,
`shellCommands` reading and answers,
and differs only in where each command goes:
no channel is asked,
and each verb runs its tool in the app's own process through the command process's own code over the held tools' specs (`appToolAxi`,
`answerTaskAxiLine`) and the channel's dispatch (`answerAppToolOp`),
so help,
flags,
refusals,
exit codes and answers are the channel's.
A command the seat holds no verb of answers `UNKNOWN_TOOL`, naming the commands it holds; an unsafe data reader's `tasks` and `conversation` verbs answer `REFUSED` instead, saying it asks the first mate for each fact with `report --needs-firstmate` and that its own report, progress and followup still pass (`READER_RECORD_REFUSALS`, "Reading a review window"); and a crewmate's line that names any other program says to run it in its shell; under a Claude Code policy whose sandbox lets no command out, a line holding `infinitary-task-axi program` is refused as "Under a sandbox policy" says, since a program's script runs outside that sandbox.
Its session is served the tools that are not bridged and the command tool,
and no channel is granted any of them (`SessionSpec.appCommandTool`):
`homeShell` skips its grant here,
and `SessionHost` grants none on a computer that runs work.
Its prompt's command block says the commands run with that tool, never a shell, and a Claude or Antigravity crewmate's runtime note says its outputs run with it (`appCommandsNote`, `crewmateBackendNote`).
A bare command shows the task's state as the channel's would (`appCommandHome` here, `inf:work:task-command-facts` there).
When the client gives up on a line, the verb still running withdraws what it asked, such as a request waiting on the captain; a line run in a shell is not withdrawn when its shell ends.
A crewmate's long answers are saved in its temporary folder, as its other tools' are; a reader's reach it whole, since its fence refuses that folder.

A reader's command tool reaches nothing its fence keeps out (docs/agents-reach.md,
"An unsafe data reader"):
it holds exactly the reader's tools,
its three own among them as `infinitary-app-axi integrations`,
`use-integration` and `web-read`,
and it reads no file,
so its help and templates offer no `@file` or `--<flag>-file` form,
a value written `@<file>` is that text,
and its JSON fields take inline `--<flag>-json` as the first mate's do.
The action gate passes its line as a shell line (`claudePass`), and `infinitary-app-axi` passes only through the tool, since in a shell the name could only be a program the crewmate wrote (`runsAppCommand`).
The home sends the field `appCommandTool` only to a computer that lists the `app-command-tool` contract change, which builds the tool there over the tools it binds by name.

## Tests

`cli.test.ts` holds the runtime: content-first home, flags, help and version without a task, refused updates and literal content.
`browserCommands.test.ts` holds the table: each command's operation and input, every malformed ask refused with exit 2 before reaching the browser, only the approved commands, the page's aggregates before its outline, the rules where they apply, compact rows and empty lists, a picture's path without its bytes, refusals with exit 1, a kept answer's three words and the home view.
`channel.test.ts` and `channel.secrets.test.ts` share the channel, command bundle and launcher fixture in `tests/helpers/axiChannelFixture.ts`.
`channel.secrets.test.ts` checks disposable Secrets requests, saving and bringing entries, and the restricted catalog on another computer (`primitives/secrets.md`, "Checks").
`secretsCommands.test.ts` holds `check` and `inject` to taking their program only after `--`, over every argument list up to its bound.
`channel.test.ts` runs the real launcher with `sh` and the system's curl against the real channel and the bundled command process: only the browser the key names is reached, the key file is 0600 in a 0700 folder and never in the environment, a forged, missing or revoked key reaches nothing, a request naming another host or carrying an origin is refused even with the task's key, the keys' folder is emptied when a channel opens and closes, refusals and malformed asks keep their exit codes, help and `-v` need no task, and a command past its shell's limit, counted from when the shell started while it can still answer, answers `running`, the next command `BUSY`, and the next look the kept answer, the action sent once.
A click that finishes after that start-counted deadline and before the receipt-counted one answers `running`, a finished kept answer is given even when the later command's deadline has passed, a request that arrives after the limit has run out counts from receipt, and a start after receipt does not extend the limit.
A command whose app is held up from before the channel's deadline until after Pi's limit still answers `running` through Pi's own shell, not as a background job.
`captainCommands.test.ts` runs `infinitary-axi` through the real launcher by `sh` with the system's curl,
the local door's pinned TLS,
the bundled command process and the whole core:
the home view,
cards,
a task and the contract read as the captain,
a card's button pressed by `card act` and by `api` and recorded `through: "command"` with the record's line saying so while a window click is not,
a thread reply,
a card's choice and a message from the command marked while the window's are not,
a missing button exiting 2,
a closed card closed again answering `already`,
`say` reaching the first mate's last turn,
`watch` printing a change after its cursor and answering an old one `reloaded`,
a malformed ask exiting 2,
`setup` writing and checking its skill,
only the door's key admitted and a task's shell refused,
a request whose caller the door could not read in time refused with nothing sent,
its read limits counted on the test's load clock,
a crewmate's shell refused at the door with its task's key cleared and nothing pressed while the person's own shell presses the same button,
a program a crewmate's job shell left running with `&` or nohup refused after the shell ended until its task closes,
the same from a shell started the way the Claude client starts one with the client's settings a Claude crewmate's session gives it,
the switch turning it off,
and the old name answering with its notice and keeping `note`.
`shellGroups.test.ts` holds a shell's group as the crew's after the shell ended until its task closes, a group number reused after the shell ended as another group's, and a reused group number as its new shell's alone; for a Claude crewmate's shell, a group kept by its leader's birth stamp, still the crew's after the shell ended and not once another program took the number, the group of a shell that started the program as its child, and none kept for a program the app did not start or one that neither it nor its parent leads a group for; on Windows, a heavy run's programs the crew's from the run's own job made inside the shell's while its task is open, and not once it closes or a later job takes the shell's number.
`crewShellJobs.bounded.test.ts` checks on the real grouping of Windows programs and the real caller check, in every case up to three jobs, each at the top or inside an earlier one, and three programs, each job claimed by no shell, an open task's shell, an open task's shell with another birth or a closed task's shell, that a program reads as the crew's exactly when an open task's shell job lists it and that its group is the innermost job listing it.
`jobManager.test.ts` holds Pi's shell telling a command its limit, when that shell started, on the wall clock the channel reads, and carrying the task's shell, and a shell whose task command reached the app waiting past the limit for its answer, at most one limit more, `hostEnv.test.ts` that a child does not inherit `INFINITARY_SHELL_CAP_MS`, `INFINITARY_SHELL_STARTED_MS`, `INFINITARY_SHELL_ID` or the older `FM3000_SHELL_CAP_MS` from the process that started the app, and that extra still sets the Infinitary names, `claudeSession.test.ts` the Claude client's, with the crew shell program as its prefix unless the person set their own, `cardActions.browser.test.ts` that a task on this Mac is granted its browser's command and prompt line where its browser binds and none without one, and `crewActions.test.ts` that the record leaves the command out.
The task browser journeys (`tests/e2e/task-browser*.spec.ts`) drive every browser journey through the command on Pi crewmates, and the booking journeys (`task-browser-booking.spec.ts`) on Claude crewmates too, in the hermetic app; the scripted crewmate reads its answers through one helper (`toolAnswers` and `lookingAgain` in `tests/e2e/browserScript.ts`), which looks again when the channel answered `running` or `BUSY`, and the take journey (`task-browser-handoff.spec.ts`) holds that its wait answered with `running`, its answer came with the next look, and it was run once.
When the shell itself becomes a background job, the helper ends the turn until that job's exit wake supplies its output, or until the wake after a restart says the quit stopped it, ignoring the receipt's partial output and unrelated or repeated job exits rather than running the browser action again.
`tests/mockProvider.test.ts` exercises those answers through the provider's request interface using the shell tool's receipt and the host's rendered exit wake, including a job whose output itself asks for the next look.
`channel.test.ts` also runs `infinitary-integrations-axi`: list, show and call reach only the integrations the task was granted, a refusal exits 1, a malformed input exits 2 before reaching them, and a task without the command is answered `NO_TOOL`.
`placedOutside.test.ts` runs it from a Pi crewmate's shell on a computer that runs work, across the connection to this Mac's integrations (`docs/integrations.md`, "Tests").
`channel.test.ts` also runs `infinitary-files-axi`: the computers, a listing and a copy reach only the task's own files, and a copy past the shell's limit answers `running` and is read with the next look; `placedOutside.test.ts` runs it across the connection in both directions (`docs/files.md`, "Tests").
`tests/release-contract.test.ts` holds the launcher,
its identical POSIX copies,
`infinitary-win-launch`,
the crew `.cmd` launchers and the absence of `.cmd` launchers for `infinitary-axi` and `infinitary-inbox-axi` shipped outside the archive.
`windowsLauncher.integration.test.ts` checks the `.cmd` launchers' allowlist,
argument round-tripping across PowerShell 5.1 and PowerShell 7 command-line shapes,
and `infinitary-crew-shell --exec` without shell interpolation,
on every system and on Windows in Git Bash,
in the Windows check's tests job;
`windowsProcesses.integration.test.ts` runs the real `.cmd` launchers from PowerShell on Windows against `AxiChannel`,
`LoadLine` and `ShellGroups`,
and through `tests/windows/powershellAxiCheck.ts`,
which the installed Windows check also runs,
holds a running heavy run's program,
in its run's own job,
as the crew's to the caller check,
with the door's own inputs and with no app above it.
`appToolCommands.integration.test.ts` holds the bridged app-tool command table:
fixed-seed property round-trips over all 28 schemas written as flags (each boolean in every form),
as one inline `--input` object and split between the two,
and with each small object written as a flag per field,
through bash and PowerShell quoting for each command a launcher runs,
verbatim tool and field descriptions in each verb's `--full` help,
`--input`/`-file`/`@file`/`--no-`/boolean value parsing,
refusals and malformed exit codes,
and repetition/transcript attribution;
`appToolRefusals.test.ts` holds the forgiving calls:
a lone required text as one argument and its refusals,
underscore flags on the bridged commands only,
a refusal's flag lines with required first,
the 80-character quote,
a success with no help line,
the prompt's `;` line,
and a small object's fields given a flag each,
refused beside its JSON or with a value of the wrong kind and named in the refusal's flag list and help,
and a `--<flag>-json` value written `@<file>` read from that file;
`appToolHelp.test.ts` reads every flag's help back for all 28 tools as a crewmate is served them,
at every depth,
concise and `--full`,
and holds that it gives each field,
required ones first,
whether it is required,
each allowed value and each limit,
that `merge-card`'s story shape is `prepare`'s,
that a command's `--help` is one usage line per verb,
that `--full` gives every description whole,
that concise help cuts each description at its first sentence,
never at the stop of `e.g.` or `i.e.`,
and names `--full` only when it cut one,
that each verb's examples are calls its tool's schema check accepts,
and that the 28 verbs' concise help stays within 0.6 times their tools' own text;
`appToolAnswers.test.ts` holds AXI output shaping for `tasks`,
`read_workflow`,
`check_change`,
`github_read`,
`github_write`,
`download_artifact`,
`knowledge`,
`note_progress` and `sql`,
verifying preserved facts,
omitted long-field sizes and `--field` follow-ups,
definitive empty-list lines,
and unchanged direct tool output;
`channel.test.ts` also runs all 24 bridged verbs a launcher runs through the real POSIX launchers,
including forged-key refusal,
`validateToolArgs` enforcement,
slow-verb parking and home-only panel refusal;
`appToolWords.test.ts` and `tests/served-app-tool-words.test.ts` hold the words helper and refuse bare bridged tool names in served crewmate text,
the Already allowed list,
the standing override and the kept write's hold among it.
`projectReads.test.ts` holds the reads: a file's numbered lines, a range, the cap, names and text found and the folders skipped, and a bounded check that no read or search under any path of up to four parts, relative or absolute, through `..` or a link out of the folder, prints a byte from outside it; `firstmateAgent.appToolWords.test.ts` holds that a first mate on commands lists both verbs and reads a real project through them, and one without commands is served neither.
`seatCommands.test.ts` holds the first mate's command tool over its real tools:
every tool is one verb or `read_more`,
a line copied from each verb's template with its placeholders filled runs that verb's tool with those fields,
the templates show the fields a day of its calls guessed or left out while the guessed names stay refused,
each field rule a verb names sits whole,
after its flag,
on its own line under that verb's,
emit's body and title placeholders are their reply-alone rules,
each template that offers origin shows its title,
the built templates match `src/core/axi/seatTemplates.generated.txt`,
the list of every seat's served call templates that `node scripts/generate-seat-templates.ts` writes (the failure names each field whose description newly became its bare name,
with its length;
`pnpm check` runs the script's `--check`),
each example sends only required fields wherever its verb has one,
generated calls written four ways reach the same tool with the same arguments,
and every line of up to three commands of thirteen kinds runs nothing when any part is bad and otherwise what a shell would;
`commandLine.integration.test.ts` compares generated lines with the computer's own bash.
`firstmateAgent.appToolWords.test.ts` holds the first mate served its commands, and its wakes and context naming them.
`firstmateAgent.summaryPoint.test.ts` holds the first mate's Automatic point on Claude and on Pi:
it comes sooner by the tool text the seat is not served, less what stands in for it,
and a point the person chose stays as set.
`crewCommandTool.integration.test.ts` holds a Claude crewmate's command tool under a sandbox policy against the real channel and command process:
each of six lines,
a report,
a progress note,
a page opened and filled,
a help read and a refused flag,
answers as the launcher answers it through `sh` and reaches the same tools with the same input,
a channel gone or not answering answers in the launcher's words,
a long answer is saved whole in the task's temporary folder,
and a bounded check over every line of up to three commands of nineteen kinds,
joined by `;` or `&&`,
sends the channel exactly what a shell would run,
a bring from a file and one from a page among them,
and nothing when any part is refused,
a stop,
a load run or its wrapper's requests,
a protected secret run,
a bring whose source runs a program,
a page's `--start` and a program among them.
`sandboxedCrewSpec.bounded.test.ts` checks under a sandbox policy every line of up to three commands of nine kinds, joined by `;` or `&&`, through the command tool of a crewmate with no task channel: it runs the tools a shell's reading of the line would, a stop that seat does not hold among them, and nothing on a line holding `infinitary-task-axi program` for a start, a stop or its help, refusing such a line in the channel's tool's words and any other refused line in the words it has without the policy; and it holds every typed call of a start or change to a program refused and every other bridged tool's call run as before, with a task channel and without; `crewSessions.appCommands.test.ts` and `sessionHostAppCommands.test.ts` hold the same refusal on the tool a channel-less Claude crewmate is served here and on a computer that runs work, which starts the program, or asks the home to, without the policy, and `claudeBypassPolicy.integration.test.ts` on the real client.
`readerCommandTool.bounded.test.ts` checks an unsafe data reader's command tool over every verb of its ten tools,
fixed-seed calls in three forms each,
every verb it does not hold,
a file named four ways for each verb and seven lines of shell syntax:
it runs a reader's tool exactly when the tool itself would run the call,
with that call's arguments,
and runs nothing else and reads no file.
`crewSessions.appCommands.test.ts` holds a reader and a crewmate whose computer opened no channel,
on Pi and on Claude,
served the command tool and no bridged tool,
granted nothing and told where their commands run,
and a line through it running the tool it names;
`crewAppCommands.test.ts` holds where each crewmate is served commands,
in its shell or through the tool,
over every runtime,
reader state and place,
and that a computer that can serve neither is refused as behind,
and `tests/e2e/claude-crew-commands.spec.ts` opens a Claude crewmate at a release version with its task channel refused (the stand-in `INFINITARY_TASK_CHANNEL_REFUSED=1`,
`src/core/standIns.ts`) and has it report through the tool.
`claudePermissionMode.bounded.test.ts` reads a policy as sandboxing every command exactly when its sandbox is on and lets no command out, over every sandbox setting beside every other key; `actionKinds.test.ts` passes every line of up to two commands of nine kinds through the tool exactly as through the shell; `claudeActionGate.test.ts` leaves a line the tool carries to Infinitary's reviewer in auto mode, and to the client's under a policy that accepts only its own permission rules; `claudeBypassPolicy.integration.test.ts` reports through the tool on the real client under such a policy, in auto mode and in bypass, leaves its joined line to exactly one reviewer in auto mode, the client's only under such rules, serves no tool where the policy lets a command out, and refuses a channel-less crewmate's program through its command tool, which runs it where the policy lets a command out.
`tests/e2e/firstmate-commands.spec.ts` runs a first mate on Pi and on the Claude client through cards,
the record,
a refused argument and lines that must run nothing;
the replay gate plays recorded sessions through the command tool ("The gate" in `docs/replay-harness.md`).
`servedAppCommands.test.ts` holds the prompt lines:
what the held verbs do,
each held verb's call template worked out from the crewmate's own tool schemas,
progress's with its plan and its description under it,
report's,
tasks' and forge read's with the flag each shows,
forge workflow's `--limit` naming its 500-line cap and artifact's `--artifact-id` saying it comes from a forge read of the run's artifacts and that `--list` needs it too,
report's `--needs-firstmate` and check_back's flags in brackets after the rest,
emit's action rules under its template and the hand-off's only where emit_card takes browser_handoff,
a small object written as a flag per field,
a switch bare and a shape past 200 characters as `<json|@file>`,
a placeholder that is its field's description up to 64 characters, its title past them, and the field's name where neither fits or the shell would change it,
`--full` named with `--help`,
and no help read ordered before first use;
`crewSessions.appCommands.test.ts` opens a crewmate on each runtime,
holding the served tools,
the shell's grant,
the command lines,
the brief's words,
Antigravity's field guide and budget,
an unsafe data reader served its command tool,
a later wake naming commands,
and the write named as its command in what the captain already allowed,
on the next turn and in a stronger-model retry's brief;
`firstmateAgent.appToolWords.test.ts` holds that the first mate reads commands in its instructions, helps, refusals, wakes and context, and reads a project's folder and the record through them;
`tests/e2e/claude-crew-commands.spec.ts` runs the app at a release version,
where a Claude crewmate reports through `infinitary-task-axi report` in its client's shell beside a Pi first mate served its command tool,
and a Claude first mate shows its answer card through `infinitary-card-axi emit`,
and `tests/e2e/pi-crew-commands.spec.ts` the same for a Pi crewmate in Pi's own shell,
commissioned by a Pi first mate through its command tool;
`channel.test.ts` holds a browser command's answer naming the app's commands,
and `pageNotices.test.ts` a page's own dialogs and errors passing on as the page said them;
`sessionHostAppCommands.test.ts` and `placedSpecs.test.ts` hold the same on a computer that runs work;
`briefWords.bounded.test.ts` files a review,
a repair assessment and an escalation for a reader and for a crewmate,
and holds that each brief names the app's tools by command with no placeholder left,
and `reviews.version.test.ts` that a restarted reviewer reads its review section once;
`crewAppCommands.test.ts` runs every case of runtime,
reader and place through the real open,
holding a reader served only through its command tool,
a computer that runs work asked for shell commands only when it lists the change and supports task commands,
whether or not it keeps task browsers,
for the command tool when it lists `app-command-tool`,
and refused as behind when it lists neither.

## The stops command

`infinitary-stops-axi` (`src/core/axi/stopCommands.ts`) registers how to stop each thing a crewmate starts that outlives the command that started it (`docs/leftover-programs.md`).
Every task with a channel on this Mac is granted it, and so is a task on a computer that runs work, where it keeps the stops in the task's folder there.
The bare command and `list` list the task's stops and keeps with their ids, `add --label "<what it stops>" '<command that stops it>'` registers one with the shell's working folder, and `drop <id>` drops one the crewmate ran itself, or a keep whose job it removed itself.
`keep --label "<the job>" --check '<command that checks it runs>' '<command that removes it>'` records a job the captain asked to keep running past the close and answers its kept folder (`docs/leftover-programs.md`, "A job the captain asked to keep"); a task run as another user on the home's own computer is refused.
A missing label, check or command, or an id that is not one, exits 2 before reaching the app.
The app runs what is left when the task closes; those subcommands run nothing.
`left` lists what finished tasks left on this computer (`docs/leftover-programs.md`, "What a close leaves"), with each kept stop's command for the look to judge what it deletes and whether its target is gone, never to show on a card.
`rerun <task> <stop id>` runs one finished task's kept stop again, and `end <task> <pid>` ends one finished task's kept program only while it still has the start time its close kept; a cleanup look uses them for the captain's picks.
`drop <task> <stop id>` removes one finished task's kept stop without running it; a cleanup look uses it on its own for a stop whose target it found already gone.
Both refuse a task that is not finished on this computer, and one already running for the same item.

