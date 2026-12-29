# Required captain actions

A code merge finishes the code task, not a captain-only contribution.
Declare only a part the captain alone can give, following the fleet-work principle in `docs/principles.md`.
A mechanical step is not such a part: the same principle makes a missing way for the crew a gap in the app to fix, and until then the step asks for the smallest one left.
Work the fleet can carry out after the merge is an after-merge step on the change's story instead, not a required captain action ("After-merge steps", `docs/task-graph.md`).
Website work a task's browser can do is such a step too: that task's browser asks the captain for the sign-in, so the sign-in is not declared.
Crew work an open task already does is not declared either: the author names that task's key in its report, so the same work does not reach the captain on a second card; a captain step another change also needs is still declared, with an explicit `sharedId`.
A newly authored merge card declares `required_actions`, including `[]` when there are none.
Old saved cards without the declaration remain historical unknowns.
The declaration is display-only: it grants no execution permission.
Each new action includes `whyOnlyYou`, a line of up to 100 characters naming what the crew lacks.
The app checks the line's shape, not whether the author is right about ownership.
Before filing a step, the author checks the available tools and access, and asks for consent rather than handing over the work when consent is all the crew lacks.
It also checks whether the step's criterion already holds, and files no step already done (INF-10718, finding 2).
Independent change reviewers read the builder's proposed steps and report any the crew could cover.
Saved actions without the line still read as before.

## Before merging

The host draws “After merging, you need to…” at the end of the merge card's body, inside its scroller, so the captain reads it after the change itself and just above Merge (design skill `components/cards/ResponseCard.prompt.md`); its lead takes the warning color.
Each action names its imperative, target, consequence of waiting and why only the captain can do it, every one written out; none is folded or truncated.
The crew's after-merge steps follow in the same strip ("After-merge steps", `docs/task-graph.md`).
The phone draws the same strip under the card's body (`docs/ios.md`).
The source task keeps the declaration and offered version before the merge.
A captain click carries the declaration from the version the captain actually chose, including when a newer revision is not yet shown.

## Durable ownership

`TaskService` owns each action as an on-request `operation` with `delivery.captainAction` and a captain gate.
This operation is not a card-only row, a crewmate or a child that holds the code task's close.
The successful `merged` or `landed` close creates it in the same transaction, with a source/offer/action receipt that prevents duplicate activation.
Local merges, direct changes, automatic merges and recognition of an outside merge share that close.
A merge the app makes whose task continues creates it at the merge too, and the crewmate's merge-continued wake names each action's task, so the crewmate asks the captain for none of them again.
The merge's settled wake to the first mate, and the first mate's own `settle_task` result, name each still-open action the merge raised by its task's key, and say to drop one another task already does with `replaced_by` naming that task; a merge that raised one wakes the first mate even when it filed no after-merge step (`TaskDeliveries.raisedRequiredActions`).
Refused or unknown merges leave declarations pending; discard creates no actionable obligation.
The first mate can declare immediately required actions on an attached or standalone card using the same primitive.

Action IDs are explicit; only an explicit `sharedId` consolidates outstanding requirements.
A shared action retains every source requirement and unions its prerequisites.
A requirement added after completion creates a new operation, never inherits the old confirmation.
A changed outstanding requirement or code version changes its generation and invalidates the previous confirmation button.
An otherwise revised offer with identical requirements preserves its deferred state without another card.
Prerequisites use existing blocks links; dropped prerequisites never clear a wait.
A card may leave `prerequisites` out of a step that has none, as a plan's step before any of its tasks exist; the app reads it as an empty list (`declaredRequiredActionsSchema`).
The blocked action stays visible in its record, but its card appears only when prerequisites finish successfully.

## The step's own card

A step goes up on a card of its own, the first mate's, built from the step's own fields (`requiredActionCard`): its consequence, why only the captain can do it, its target, instructions, terminal command and criterion.
Nothing else of the card that declared it reaches the step's card, and neither does an earlier card, which may be closed by then (outside issues #494 and #1076).
So emit_card's served `required_actions` wording, which prepare_change's step line follows, tells the author that the instructions carry every value, command and file name verbatim, a terminal command in `terminal`, and never point at this or another card.
No check reads the words: whether they stand on their own is the author's judgment, and a correction goes through "Correcting the words" below.

The host carries one thing over: the declaring card's files.
The step's card carries every file on the version of the card that the step's offer recorded, the one the captain merged or approved, read from that offer's observation (`CardStore.observationById`); a shared step carries each of its requirements' files once, in the order first named (`stepFiles`).
A file's id names the task that kept its copy, so Save, View and the phone's Open read it from the step's card as they would from the declaring card (`CardFileReads`), and the step's task lists it in its Files tab.
An offer whose card carried no files, or one recorded before offers were kept, gives none.

## A plan's steps

A plan can hold a step only the captain can do, such as a purchase or a request in their name (INF-7250, finding 3).
Opening an account on a website is not one: it is crew work in a task's browser, where the captain gives only the sign-in, a code, a payment or a choice ("A step on a website").
A plan card declares such steps in `required_actions`, the same shape a merge card uses, and only the steps the captain alone can give: the plan's author names each one, and the app never judges whose a step is.
The crewmate's card on an answer task keeps the declaration on the plan as its `requiredActionOffer` and starts nothing (`keepPlanSteps`); a revision of that card replaces the declaration with its own, and one that declares none takes the steps back, so the first mate starts only what the approved card showed.
A step kept for approval is never only a title (INF-13003, finding 3): the host draws a plan card's steps in its body under "Steps only you can do", after the plan's words and questions and before its folded sections (`planStepsPanel`, `planCardBody`), and the Mac's and the phone's strip leave them out for a body that holds them (`planStepsInBody`, `PhoneCard.captainSteps`).
On a plan card that declares parts the panel follows when each part and step starts; on one without parts each step's line says when it asks: once the captain approves, once they approve and the work it waits on is done, or after its outside event or tag.
A step whose `when` names an answer reads that answer in the option's own words, so the captain reads the condition before approving.
A step that runs in the captain's terminal shows its command whole under a fold, "The command it runs"; Copy and Run in Terminal stay on the step's own card.
Any other card without a merge leaves its body as written, and its strip leads the steps with "Steps only you can do"; a card with a merge button, or the risk chart a merge card keeps once its buttons go, leads them with the merge's words (`stepsWaitForMerge`).
The crewmate is told too: emit_card's answer names each step kept for approval as not runnable yet, and each step on another card without a merge as drawn only, since nothing on it files that step (`stepsAnswerWords`).
A desktop view or a phone whose hello does not list the `plan-steps-in-body` change draws its own strip whatever the body holds, so the home sends it the body without that panel, in the card list and in a shown or past card (`legacyCardSnapshot`, `pastCardFor`, `withoutPlanStepsPanel`).
A plan card that ended on the stack asks for nothing, so its body drops the panel too (`endedView`), while the saved card keeps it.

Whether the captain's choice approved the plan is the first mate's reading (`docs/orchestrator-contract.md`), so its `update_task start_plan` on the plan's key starts them, with the plan's parts, in one write (`docs/task-graph.md`, "An approved plan's chain"), activating the kept declaration as `activateRequiredActions` does a merged one.
Each step becomes its own `operation` task with its own card, as a merge's required action does; a second call answers the same tasks and files nothing new, and a `sharedId` the first mate's own required action names joins the same task, so a step never goes up twice.
A step's prerequisites may name the plan's parts, which the same write files first, and each part that needs a step is linked as blocked by the step's task, so neither waits on a link the first mate makes by hand.
A step may carry the same optional `when` as a part (`requiredActionWhenSchema`): the approval leaves out a step whose answer does not match, as it leaves out such a part, and names it, and a part that needed it waits on the parts the step waited on instead, never on the step or the existing tasks the step named (INF-10718, finding 1); `include` files it anyway, and the step's task keeps no `when`.
A merge card's required action never carries one: emit_card refuses it off a plan card, the first mate's cards refuse it (`refuseStepWhen`), and a change story's steps offer none.
On a plan that declared parts, `start_plan`'s answer names each filed step no filed part needs, so a step for work the approval left out is read before its card goes up.
A step's card goes up only once the first mate's turn that started it has ended (`holdStepsForTurn`), and every task blocking it is done and its own waits cleared (`captainActionReady`, "A step's waits" below); a card already shown when a later link arrives comes back down until that work is done (`holdRequiredAction`), and activating the step again drops only a prerequisite the replaced declaration named, never a link made since.
A plan saved for later starts its steps only when the captain starts its saved build, with the first mate's `start_plan` (`docs/task-graph.md`, "An approved plan's chain"), and an abandoned one never does; only a plan, an answer task, takes the call, and a change's required actions still wait for its merge.

A step's own card repeats why only the captain can do it.
A step's card names the open work that waits on it, one catalog line each (`cardRequiredActionWaits`), and the gate sweep redraws the shown card's body when that work changes, since the pieces are filed after the step's card went up.
Work that waits only on a step reads as waiting on the captain, as work they stopped does (`waitsOnStopped`, `docs/report-sort.md`), so the first mate is not woken to start it.

## A step the captain needs now

A look can need the captain's step before anything is approved, such as a read-only report only an administrator can run (INF-13003, finding 3).
A crewmate marks such a step `now: true` on a card without a merge, on any task, and the host files it at once as the first mate's own steps on such a card are: an `operation` task with its own card, which shows the command with Copy and Run in Terminal and says where to press it (`keepPlanSteps`, `fileStepsNow`).
The card that declared it lists it with "Its own card is up now", or, while a prerequisite is not done and its card is held, that its card comes up once that work is done; emit_card's answer names the step's task, so the crewmate can report with `waits_on` naming it and hear when it closes.
Filing it leaves the task's kept declaration as it stands (`fileRequiredActionsNow`), so a change's merge-card steps stay its own.
Showing the card again files nothing twice: while the step's task is open it takes the newer offer, as any re-filed step does, and once it has closed nothing files it again, the card says it already closed and the answer says so; asking again takes a new step id.
The plan keeps only its other steps for the approval, and `start_plan` files only those; a part that needs a step filed now waits on that step's task instead.
A revision that leaves the step out takes nothing back; the first mate drops a step no longer needed.
The emit_card tool reads `now` off each step before the step's shape is saved, so the saved step, its card and every copy keep the shape they had; a computer that runs work hands the ids to its home as `stepsNow` (`src/shared/contract-changes/card-steps-now.md`), and refuses such a card while its home does not list that change.
The card is refused when a step marked `now` sits on a merge card, whose steps wait for its merge, carries a `when`, which only a kept step takes, or waits on a part of the plan, which is filed only at the approval (`checkStepsNow`).

## A step's waits

A step is an outside action that waits on work, so it takes the waits a task already has, never a kind of its own (INF-11057, finding 2).
Its links hold its card as before; besides them it can wait for a tag and for an outside event, and a timed hold is refused, naming those two.
Whether its card may show is the ready query's own rule (`TaskGraph.waitsClear`, `docs/task-graph.md`, "The ready query"), so every wait that holds a start holds the card: any gate other than the step's own card's, a task it waits on that is not done, and a tag wait no matching tag holds yet.

The tag wait is a side-effect task's (`docs/task-graph.md`, "A side-effect task"): while its card waits, shown, put off or waiting on work, the first mate sets `update_task` `side_effect` with `moment` tag and an optional `moment_tag` on it, as on unstarted work.
A step on a plan, merge or first mate card can name the same `moment` tag and `moment_tag`, and filing the step sets them (`TaskDeliveries.fileStepWait`, `docs/task-graph.md`, "A part or step that waits for a tag"); a merge card's step also waits on the merged task, so the tag that holds that merge shows its card.
Setting it ends a Not now, so the card comes back once the wait clears.
The tag watcher reads it with every other tag-moment task (`TagWaits.look`), and the card goes up once every task it waits on closed and one matching tag holds their merged work (`stepWaits`, `src/core/tasks/stepWaits.ts`), as the same rule starts tag-moment work.
The card then opens with the tag it found, and the step keeps that tag when its card goes up (`keptStepTag`), with the expression and merges it answered for, so a restart before the watcher's next look keeps the card up.
A wait that was dropped, waits that all closed with nothing merged, or waits whose merges are in more than one project, since a tag belongs to one, can never be in a tag (`TaskGraph.untaggedWaits`), so the card comes back at once with a line naming each such wait, or each wait merged apart from the project holding the most merges, and the captain decides, where such work's start waits for the first mate; a step with no tag wait keeps the rule above, where a dropped prerequisite never clears.

The event wait is a plan part's (`docs/task-graph.md`, "A part that waits for an outside event"): a plan card's step declares `waits_for` as a part does, and `start_plan` checks it can be watched, files the step and then watches for it (`HoldRules.watchPlanned`); on a step already filed, `update_task` `hold` with `on_event` and no `until` does the same, and the plan card's strip draws the event among the step's waits (`planPartsStrip`), and on a plan of steps alone, which has no strip, its steps list names it in the same words (`planCardBody`).
The step's gate waits with no time and the event's words while its card is held, and the event's rule lifts it back to the step's own captain gate (`gateAfterEventWait`), as `hold` null does; the sweep then shows the card once its links clear too.
A merge card's, a step filed now or the first mate's step takes `waits_for` too, whatever else it waits on: filing it holds its gate with the event's words, and the ready sweep watches for the event once the write that filed it is done (`HoldRules.watchDeclaredSteps`).

A cleared wait only raises the step's card: a step never starts a crewmate.
While a wait holds its card,
nothing asks the captain yet,
so the step lists under Queued in Tasks,
with what brings its card up,
and moves to Waiting on you once its card is up (`stepAsksCaptain`,
`nowGroupOf`,
`taskStatusOf`);
the project's waiting count,
the crew's beacon,
the widget and both phone apps read the same,
the phones through their generated group table.
Its own captain gate still holds it,
but no reader counts that gate as asking until the card is up (`askingDecision`):
the record names no decision wait and no attention,
and the first mate's index lists the step as open,
not waiting on you,
while its task read names what brings the card up.
The step's record never says it waits for Start,
since it has none,
and its clock reads Waiting on other work until the card is up and Waiting on you from there,
put off included (`docs/task-record.md`,
"Why a task waited to start").

## A step's moment

A step that waits on work says when it can be done, as a side-effect task does (INF-14081's plan, part step-moment; `docs/task-graph.md`, "A side-effect task"): `at_merge` true once that work merges, `moment` tag with an optional `moment_tag` once one of the project's tags holds it, or `waits_for` naming an outside event, such as a deploy run.
A step waits on work when its card merges a change, or when a prerequisite is a part that ships or a task that is no answer and no step (`isWorkWait`); one waiting on nothing, or only on answers and steps, is asked nothing.
Every card that files steps asks: a merge card, a plan card, a crewmate's step filed now and the first mate's own card (`checkPlanDeclaration`, `refuseStepsWithoutMoment`); a step with none is refused, and the refusal names every answer and says to follow a standing direction that says which.
A step naming both `at_merge` and `moment` tag is refused too.
Every declared step lists its `prerequisites`, `[]` when none, as a part's `needs` does (`declaredRequiredActionsSchema`), and a change story's steps take the same moment fields.
The host never reads a step's words to judge its moment, and prefers no kind of release; the strip under the step, on the Mac and on both phones, says when it asks beyond the merge (`stepMomentLines`).
Only new declarations are asked: a step kept on an offer before this update still files at its merge.
A computer running an older Infinitary cannot send a moment (`src/shared/contract-changes/step-moment.md`), so its card is taken, its steps file at the merge, and the first mate hears which to set (the `steps-moment-unsaid` wake); once after the update the first mate hears of every open step, side-effect task and kept step still waiting on a merge with none, a plan's kept steps that list work included (the `moments-unsaid` wake).

## A step on a website

Work on a website is the crew's, done in a task's own browser (`docs/task-browser.md`); the served fleet-work text says so, and that the crew searches the captain's saved knowledge and projects before asking them for a fact (INF-10718, finding 2).
A step still lands on a website when only the captain can finish it, such as a purchase.
Its author names the website's host in the action's optional `site`, such as `dash.cloudflare.com` (`requiredActionSchema`).
A step whose actions all complete by hand and that names a site gets "Do it in the crew's browser" on its card as the card's default, with its completion button beside it for a step the captain already did (`requiredActionCard`).
A step with no site keeps its completion button as the default.
The phones draw the default the card marks, so they need no rule of their own.
Like It failed, the choice has no effect of its own: it reaches the card's thread, completes nothing and offers the step again.
The about line of that reply tells the first mate to start a crewmate task with the step's words, which asks the captain in its browser only for a sign-in, a code, a payment or a choice, and to drop the step with `replaced_by` naming that task, so the waits on the step move to it (`crewBrowserSite`, `firstmateContext.ts`).
A step on no website, and one a device's version confirms, offers no such choice.
An older side drops `site` when it reads the step, so its card offers none either (`src/shared/contract-changes/required-action-site.md`).

## A step that runs in your terminal

Some steps need an administrator, such as rebuilding a Mac's system with `sudo darwin-rebuild switch`, and only the captain can type that password.
The served fleet-work text tells the crew to seek a way without administrator rights first, to follow the project's own rules on where and how such a step runs, to never open a terminal or raise an administrator prompt from a crew shell, and to declare the exact command as the step's `terminal` (`src/core/prompts/fleetWork.ts`).

### The declaration

A required action may carry `terminal` (`requiredActionTerminalSchema`, `src/shared/terminalStep.ts`):

- `command`: the exact text to run, newlines and tabs allowed.
- `on`: the ids of the computers where it may open: `this-mac` for the first mate's own computer and a paired computer that runs work by its device id.
  A phone is never one.
- `folder`: optional, an absolute folder it runs in.
- `version`: optional, the full commit the folder must be at; it needs `folder`.

Its completion can be `{ kind: "terminal" }`, which the command's exit status 0 completes, as the captain's I ran it myself also does; a step with manual completion and a `terminal` has the same one completion button and offers Run in Terminal beside it.
The declaration check refuses, naming the character's position and code, any control character other than newline and tab, any direction-changing or other invisible (Unicode default-ignorable) character and any lone surrogate in the command, and the same, newline and tab included, in the folder: such a character would let a terminal show something other than what runs.
It also refuses a relative folder, a version without a folder or that is not a full commit id, a computer named twice, completion `terminal` without a `terminal`, and a computer id the first mate's device list does not hold, listing every id it does with its name (`TaskDeliveries.validateRequiredActions`).
A correction of a step's words never changes its `terminal`, and two filings of one shared step must declare the same one.

### The card

The step's card shows the command whole, in mono, with Copy, then where to press Run in Terminal by the computers' names, and the folder and version when it names them (`requiredActionCard`).
The command sits in a block marked `data-inf-copy`, so its Copy is the card frame's own (docs/card-authoring.md, "Text to take out"); the card carries no script of its own.
A window or phone app from before that Copy shows the command with no Copy, where selecting it by hand still copies it.
Every step with a command has one completion button, I ran it myself, in every window and on the phones, so a step someone ran by hand, or from a window where Run in Terminal does not show, finishes there (INF-14990).
For completion `terminal` the card says the step completes when the command exits with status 0 or when the captain chooses I ran it myself, and Run in Terminal stays its default; for manual completion I ran it myself takes the place of the step's own label and is the default, unless the step names a site, whose crew's browser button is.

Run in Terminal shows only in a window in front of a computer the step names (`terminalStepFor`, `src/core/connection/terminalStepCompatibility.ts`):

| Where the captain is | What the card offers | Why |
| --- | --- | --- |
| Infinitary's window on a named computer, or a view on the first mate's Mac when `this-mac` is named | Run in Terminal, I ran it myself, the command and Copy | The terminal opens where the captain sits. |
| A window on another computer | The command, Copy, I ran it myself, where Run in Terminal opens it, and Run over SSH when the step names the first mate’s computer | An SSH session needs no terminal on either screen. |
| A phone | The command, Copy, I ran it myself, and where to press | A phone runs no terminal step. |
| A window from an Infinitary before this change | The command and I ran it myself, with no Run in Terminal, and with Copy only from a version that draws a marked block's Copy | It cannot read the step's `terminal` (`src/shared/contract-changes/terminal-step.md`). |
| A named computer with no display of the person's own, or no terminal the app can find | Copy and I ran it myself, after a host line says no terminal opened | Nothing can show the command there. |

The press is checked again before the card closes (`TerminalSteps.check`): the step must be the generation the card shows, the window must stand in front of one of its computers (`askedInFrontOf`, the same check the file change service's restart uses), and a computer that runs work must list the change; otherwise the card stays up and says where to press, or to update that computer.

### Running from another computer

Run over SSH in a controlling window shows the first mate's name, SSH account and address, the exact command, and any folder and pinned version.
Only Run command starts it; the optional masked field takes the administrator password, not an SSH sign-in password.
For a Mac, enable Remote Login in System Settings → General → Sharing; for Linux, enable the SSH server.
Allow the controlling computer's SSH key for the first mate's account.
Windows can control a Mac or Linux computer with its OpenSSH client but cannot run these Unix commands as the target.
The manual alternatives stay available without SSH and across versions that do not both list `admin-steps`.

The window program uses the computer's own SSH in batch mode at the paired address, without forwarding, a terminal or a shared connection.
It pins the public server key the first mate reads on its own loopback over the paired connection, not a key the address alone supplies.
The first mate shares one successful key reading for up to 30 seconds across reviews and grants; it forgets a failed reading immediately.
This avoids OpenSSH temporarily refusing repeated unauthenticated lookups.
Every new SSH connection must still match the reviewed key before it can take a password.
The local field clears on submission; the window, preload and main process erase their mutable password bytes, and no password enters a card, command argument, pairing message, log or saved setting.
Only the session's `sudo -S -v` password prompt takes those bytes, at most once; a blank field skips authentication.
Classic sudo asks with the session's random marker alone; sudo-rs includes the marker and PAM's question, so the verifier uses the C locale and waits for the whole password prompt.
The connection and verification phase has 30 seconds, separate from the command's time limit.
If sudo stalls or asks for another kind of input, the window points to the password check rather than suggesting that SSH is off.
The same shell runs the command without standard input, so a command that needs an interactive terminal or whose sudo policy requires a terminal still needs the manual route.

After authentication the window checks it still controls the same first mate and asks that computer to check the exact offer again (`HomeAdminSteps`).
The first mate checks the presenting card, generation, named computers and waits, and accepts a result only from the same paired computer for that outstanding run.
The shell checks the account and any folder, commit and clean worktree before running the displayed command.
Only the exit status comes back, never SSH output; zero completes a terminal step, while manual completion still needs I ran it myself.
A lost result never counts as success or starts another run.
The outstanding and completed receipts mark an SSH run with `ssh: true`; a receipt without that marker is a local terminal run.
The thread and completion record name SSH, and a nonzero exit tells the first mate that output is not returned, not that the command was silent.
The one-time Mac file service restart,
Linux boot permission,
password-free update permission and Linux TPM group membership use the same review,
each with its own current offer (`docs/fseventsd.md`,
`docs/run.md`,
`docs/linux-packages.md`,
`docs/secrets.md`).

### Opening it

The home opens the step itself when `this-mac` was pressed, and sends a computer that runs work the `inf:computer:terminal-step` order with the step's generation and a fresh run id (`startTerminalSteps`).
The opener writes a fixed wrapper, the command embedded as data, into a fresh private folder only the person can read, and hands it to the system's own opener, with no Apple Events, typed keys or administrator prompt of its own (`runInTerminal`, `src/core/terminalStep/opener.ts`):

- A Mac opens the `.command` file through `/usr/bin/open`, which LaunchServices hands to the person's terminal for that kind of file.
- A Linux computer with a display of the person's own starts `$TERMINAL`, then the first of `x-terminal-emulator`, `gnome-terminal`, `konsole`, `xfce4-terminal`, `kitty`, `alacritty` and `xterm` it finds.
  A computer that runs work opens it on the display and key file it started with, never on the hidden display it draws its own windows on (`terminalEnv`).
- A Windows PC opens the PowerShell wrapper in Windows Terminal, or in a console window of its own when Windows Terminal is missing.
  A command that needs elevation carries it in its own text, such as `Start-Process -Verb RunAs`.
  The terminal gets no module path, so Windows PowerShell builds its own, the person's own module folders included, as when they open it themselves; one handed down from PowerShell 7 would name PowerShell 7's own copies of the modules both ship, and Windows PowerShell cannot load its Security module from there (`docs/windows.md`, "Windows PowerShell").
  The wrapper starts with a UTF-8 byte-order mark, sets its console to UTF-8 and appends the output as UTF-8, since Windows PowerShell 5.1 reads a script without the mark in the system's code page.

The wrapper is one function called on its last line, so the shell has read all of it before anything runs (`posixWrapper`, `powershellWrapper`).
It prints the step's title, folder and version, refuses a folder that is missing, at another commit or with uncommitted edits before asking anything, prints the command and runs exactly that text in the person's login shell only after Return.
End of input, a closed window or anything typed before Return runs nothing.
The thread hears that it opened, then how it ended: the exit status and the last 200 lines of output, or why nothing ran; the private folder goes once the result is read.
Exit 0 in a local terminal completes a step with completion `terminal` as “Ran in your terminal” (`TaskDeliveries.completeCaptainAction`); a card shown again during the run, by Show the card or once a wait set and cleared during it, comes down with it, as an observed completion's does.
Any other outcome offers the step again, as It failed does; a non-zero exit and a folder that was not ready also wake the first mate once with the outcome (the `terminal-step` wake), while the captain's own no, a closed window or typed text, wakes no one.
A terminal that ends with no word of its own, such as a killed one or a window closed without a hang-up signal, reads as a closed window before Return and as unknown once the command started; the wrapper's process number and a mark it leaves before the command tell the two apart.
A run whose result can no longer arrive, because the app restarted while it waited, is offered again at the next start with an unknown outcome.
I ran it myself pressed while a run is still out, on the card Show the card puts up again, finishes the step on the captain's word, as "Confirmed by you", and the step keeps no run (`TaskDeliveries.completeCaptainAction`).
When that run ends, a command that ran, or one the captain or its folder stopped before it ran, still says so in the thread, and nothing else happens: the step stays finished on the captain's word, its card stays down and no one is woken (`TerminalSteps.heard`).
A terminal that never opened, a result that never came back and a run a restart lost add nothing, since their lines tell the captain what to do next.
After a run that failed, I ran it myself on the card offered again finishes the step the same way.
A wait the first mate puts on the step while its run is out, such as work it needs, a tag or an outside event, keeps the run on the step, and when the run ends with the wait still holding, the step waits as blocked and its card comes back once the wait clears (`TaskDeliveries.dropTerminalRun`).

## Confirmation and deferral

`CardService` presents the first confirmation card and records its presented generation in one transaction.
Its host button records manual completion of that generation in the closing interaction's transaction.
A submitted stale or remounted offer refuses confirmation, a step's Decline or consequential merging before anything closes.
The captain's own confirmation reads “Confirmed by you”, even for a terminal step.
When exit 0 completes a terminal step, the record reads “Ran in your terminal” for a local run and “Ran over SSH” for an SSH run.
Instructions are inert text; a confirmation runs nothing.
Not now, the close control, navigation, replies and opening Devices do not complete the action.
Deferred actions stay under Waiting on you in Tasks, with Show the card on the record.
Words typed in the card's field with Not now, the completion button or Open Devices reach the first mate in one card-choice wake marked carried out.
The card marks none of its actions as its way to say no, so it carries the app's Decline (`docs/card-authoring.md`).
Decline is the captain's no: in the closing interaction's transaction it drops the task as cancelled, with the captain as its actor, marking the action cancelled, and closes the card.
The first mate hears it once, in the card-choice wake with `DECLINE_WORDS`, the typed words and any pictures, and the required actions still waiting on the dropped one, which stay blocked.
The existing card-button command and Tab/Enter reach the controls; reopening is a typed `show-card` task operation available to paired views too.
The record survives restart without a worker, repeated cards or a new reminder scheduler.
It failed is an ordinary action button beside the completion button, with the same action keys and submission as every other choice.
The captain can paste output into the card's field, then choose It failed to send the failure and those words together.
The choice closes its offer without completing the operation; the host offers the outstanding action again on the same card and delivers the failure to the first mate through its thread, which only It failed does.
The first mate arranges repair through the crew and answers with repair status there.
Chat still sends a reply without choosing an action.
While the thread awaits the first mate's answer, manual confirmation is paused; the action stays outstanding and Not now remains available.
The first mate uses `emit_card` with the same id, `task_id` and `reply`, leaving `body` out, for help or status; the host writes only the thread line, keeping the app-owned instructions and confirmation controls intact, and its answer says the card itself is unchanged.
An answer does not complete the action or run the captain's instructions.
When the thread shows the step must wait for something first, or the captain puts it off until something happens, the served step-reply guidance (`requiredActionGuide`, `src/core/orchestrator/firstmateContext.ts`) tells the first mate to record that wait in the same turn, naming the tag wait first: for a release, a `link_tasks` blocks link from the task whose change it needs and `update_task` `side_effect` with `moment` tag and a `moment_tag` read from the person's words or the project's own tag names, since the guidance prefers no kind of release; for other work, a `link_tasks` blocks link from the task that does or watches it; for an outside event, an `update_task` `hold` with `on_event` naming an event that tells only the outcome the step needs, such as GitHub's "A workflow run succeeds" (`docs/integrations.md`, "GitHub's events"), for a run not yet started, since a run event never hears a run already going or a re-run, which takes the link from a crew task watching it instead, and to name the wait in the step's words with `update_task` `revise_required_action` when the captain should read it on the card.
A first mate's `emit_card` that sends the step's card a body, with or without `reply`, is refused and writes nothing; the refusal names the reply alone and the same two ways, so a reply never says the card changed when only its thread did.
When the captain asks to take a step card down, or another task does its work, the first mate uses `update_task` with `drop` and a reason.
With `replaced_by`, the step closes as dropped and superseded, its action is cancelled, its card comes down, and live waits move to the replacement.
The cancelled action keeps the replacement's key as `carriedBy`, so the step's result reads “Carried on by KEY” where a plain drop reads “Cancelled”.
Without a replacement, a drop cancels the step without completing it or releasing its dependents.
`settle_task` done cannot confirm a required action, even on the captain’s words.
`update_task correct_required_action` reopens a mistaken confirmation while preserving its history; it does not reverse work already continued.
Ordinary crewmate continuation tasks remain separate.

## A step's way back

A step the captain puts off always has a recorded way back, or the app says it has none (INF-14081, part step-way-back).
What brings an open step's card back is read from the same waits that hold it (`stepWayBack`, `src/core/tasks/stepWaits.ts`): an outside event's gate, work it waits on, or a tag; the app keeps no list of promises beside them.
A tag wait with no link to merged work is no wait, since no tag can hold nothing (`TaskGraph.untaggedWaits`), so it reads as none.

The first mate's `close_card` on an open step's card while no wait holds it is refused (`CardRequiredActions.firstmateCloseRefusal`), since nothing would ever show the card again.
The refusal names what passes: record one of the three waits, after which the card comes down by itself while the wait holds, or `update_task` drop with a reason, naming `replaced_by` when another task does the step.
A close while a wait holds goes through and leaves the step waiting as blocked, so the sweep shows the same card once the wait clears.
The captain's Not now and Decline are never refused.

A wait recorded after Not now ends the deferral, a link as a tag or an event already does (`holdRequiredAction`), so the line below never names a wait that would not bring the card back; an outstanding local or SSH run keeps its deferral until its result.
After Not now, the step's timeline gets the app's own line saying what brings its card back, or that nothing is set to and Show the card puts it up again (`TaskDeliveries.deferCaptainAction`).
The task's row says the same (`requiredAction.wayBack`,
`taskStatusOf`),
on the desktop and both phone apps:
beside Queued while a wait holds its card,
"Its card comes up once a tag matching … holds its work",
"… after …" an event or "… once this work is done:
…",
and beside Waiting on you once put off with nothing set,
"Put off · nothing is set to bring its card back";
an older home sends no way back and keeps "Waiting for prerequisites".
The wait clears to the same card: no second step and no automation rule.

## Correcting the words

A required action's words can be wrong: DOP-217 named a remover the captain could not find, and the crewmate that knew the right path had no way to say it on the card.
The captain approved that the words stay correctable, with who corrected them and why (INF-2214, built by INF-2225).

The first mate corrects them with `update_task revise_required_action`, a crewmate with its own `revise_required_action` output, and both go through `CardService.reviseRequiredAction` to `TaskService.delivery.reviseRequiredAction`.
The writer names the requirement by its source task and action id, the generation it read, only the fields it changes, a reason, a stable operation id, and `same_action` true, declaring it is still the same intended action.
Only the title, consequence, instructions and criterion change, and only on that requirement.
Its target, ids, source filing, prerequisites and completion mode stay, as do the other requirements of a shared action, its state (blocked, ready or deferred) and its card's thread.
A different action is a cancellation and a new declaration instead.

A real change moves the generation by one, so a confirmation offered for the older words no longer completes the action.
The words already say what they said, and the generation stays.
The correction is kept on its requirement, with the words it replaced, who made it, when, why and the generation it made, and a task timeline line names it.
The same operation id answers its earlier correction again and writes nothing new.
A stale generation, a different action, an unknown requirement, words that do not fit a required action, and a completed, checked or cancelled action are refused, and nothing is written.

A card on the stack shows the new words and generation at once, with a host line in its thread naming who corrected it.
Under each requirement the card says where it came from and every correction in its small print: "Filed from …", then "Corrected by …: why".
The writer verifies the right words itself on the target first, and never asks the captain to find them.
`correct_required_action` stays separate: it reopens a mistaken confirmation, while a correction of the words reopens nothing.

## Observed completion

The supported observation is `device-version`: stable device ID, minimum app version and work compatibility.
The observer consumes only a fresh authenticated connection hello through `WorkDevices.onVersion`, never cached Settings data or an Update click.
Every requirement must match that device and version, the connection must take work, and prerequisites must already be satisfied.
Unreachable, incompatible or stale facts leave the action unconfirmed.
Observed results read “Checked by your first mate”.
There is no arbitrary remote check or command runner: a terminal step runs only after the captain's Return in their own terminal.
