# Integrations

An integration is a connection to something outside the person's projects, signed in as the person, that the first mate, every crewmate, Automation and every panel can reach.
GitHub is the first kind, an MCP server the second, and Google, for Gmail, Calendar, Drive, Docs and Sheets, the third.
A panel of the captain's own that offers actions is one too, with no sign-in and not reached by other panels ("A panel's own actions").
The captain's design is INF-775: one core primitive, a Settings tab, the same reach for the person and the first mate, and every agent reaching what is added.
The captain's principle of 2026-11-02 extends it to every surface: the first mate, a crewmate, Automation and every panel reach a service outside your projects through an integration, with the same connections, actions, rules and answers, and no surface brings its own sign-in, key or approval (`docs/principles.md`).

## The record

`IntegrationsService` (`src/core/integrations/service.ts`) is the one writer and the one door for every caller.
A row is one connection a kind's binding has now (`IntegrationBinding`, `src/core/integrations/binding.ts`): its id, who it is signed in as, its health, its actions, and the events it can tell.
Each action declares what it does to the world, `reads`, `changes` or `sends`, in its binding, never read off its name, and an input schema.
A kind connects once for each account the person adds, unless its binding declares why it holds one ("Several accounts"); a kind added from a form (`add`) answers the new row's id.
The row's own settings - a name of the person's choosing, paused, and which actions are off - live in `userData/integrations/settings.json`, 0600 in a 0700 folder, written whole (`IntegrationSettingsStore`).
An automatic name repair keeps its previous name and the connection whose name it conflicted with (`renamed`) in the same store's `name-repairs.json`, until the person chooses a name themselves.
The explanation matches the resulting name; an older build still reads `settings.json` unchanged, and a name it changes cannot inherit stale words.
An older build reads at most 64 off actions in one entry and reads every saved setting as the defaults past that (`OLDER_BUILD_OFF_MAX`), while a connection may have 256 actions.
A connection that has had more off actions keeps its whole off list in the same store's `actions-off.json`, written before `settings.json`, which keeps its first 64; the store reads an action as off when either file has it off, and only while `settings.json` still has the connection.
No sign-in is kept there: a kind's sign-in stays with its own owner, and a key it signs in with is kept apart ("Keys").
Which connection each id stands for is the same store's `connections.json` ("Which connection").
The wire shape Settings draws and the first mate reads is `src/shared/integrations.ts`.

## Which connection

An id names a slot, not a connection: an MCP server's id comes from its name, GitHub's and the first Google account's are fixed, and each further Google account's is `google-` and its folder's name, so a connection added after another was removed can have the same id.
The service gives each connection a reference the first time it sees it (`c-` and a random id) and keeps it in `userData/integrations/connections.json` beside the account the connection first answered for (INF-947, piece 1 of the INF-946 plan).
A rename, a renewal, a restart or signing in again as the same account keeps the reference.
Removing the connection through the service forgets it, so whatever comes next under that id gets a new one, and so does a connection that answers for another account than the one it was first signed in as.
An unreadable file reads as none, so every connection gets a new reference and nothing kept before is sent.
A kept ask carries the reference as `connection` (`IntegrationAsk`), and the captain's click runs it only while its id still stands for that connection: otherwise it is refused as removed or replaced, and an ask kept before references existed is refused as kept before the app could tell connections apart.
An Automation rule keeps it the same way (`docs/automation.md`, "Events").
Discovery gives each row's reference as `connection` (the roster, `show`), and a caller may pass it in place of a name to reach exactly that connection ("Names").

## Names

A name is how the person, the first mate and the crew reach a connection, so the service is the one owner of every name and id (INF-946, piece 2; the captain's approval extends INF-882's rule to every kind).
Within the service, `connectionNames.ts` holds pending names, repairs clashes and compares names for lookups; connection references are reconciled by `connectionRows.ts`.
Names compare ignoring case and surrounding spaces, and one compared form belongs to one holder: a row's name, a row's id, a name or id an addition or sign-in is waiting on, or a reserved identity's names while it is signed out.
A kind with one connection (`IntegrationBinding.one`), or one whose first account keeps a fixed id (`identity.several`), may declare its identity (`IntegrationBinding.identity`): GitHub and Google do, so that id, default name and saved custom name stay theirs even while signed out.
Adding, signing in, renaming and restoring a default name all run the same check, and a new name that another holds is refused in words; so is a name shaped like a reference.
An addition holds its name, and every id its binding tries (`add`'s `claim`), before it waits on the place, and a sign-in holds the name its row will take while the browser is open; each lets go when it is published, fails or is cancelled (INF-948), so two overlapping additions never publish the same name or id.
A name that clashes anyway - saved by an older version, or a sign-in that arrived outside the service, such as GitHub's - is repaired before any view, roster or lookup escapes, the captain's automatic distinct name with an explanation.
An identity's names stay with it, except that a kind taking several accounts lets its remaining rows keep, take back or reset to its name once its first account's row is removed; otherwise a name stays with the row whose id sorts first and an id with its row, never with whichever row a binding lists first.
The renamed row takes its kind's name after the old one when the holder is another kind (Google MCP server), or its own id in brackets when the holder is the same kind (Notes (mcp-notes-2)), with a number if that is taken too, within the published name size.
Only the name changes: ids, references, paused state, disabled actions, keys, event rules and kept requests stay attached to the same connection.
A lookup by reference reaches only that connection, and a reference whose connection was removed or replaced is refused, never looked up again as a name.
Anything else is a name or an id, and reaches a row only when exactly one row answers to it; otherwise it is refused with the candidates and their references.

## Several accounts

Every kind takes another connection for each account the person adds, so a second Notion workspace or Slack team is one more row with its own name, reference, rules, approvals and Automation rules (INF-14501's approved plan, part 1).
A kind holds one connection only for a reason its binding declares (`IntegrationBinding.one`): the inbox and the stand-in hold one for good.
GitHub and the other code hosts take one row per account signed in where projects live (`docs/forge.md`, "Several accounts on one host"): the host's first account keeps the fixed id, and each further one gets the fixed id with its sign-in's own suffix (`accountConnectionId`), so each account has its own rules, approvals and name, such as `GitHub (octo)`.
The open changes list reads every account on a host and lists a change that two accounts both see once, by its address (`changes` in `src/core/forge/homeForges.ts`).
Settings stops offering a kind that declares one once it is connected, and offers every other kind always.
A new kind takes several accounts: `src/core/integrations/bindingAccounts.contract.test.ts` builds every registered binding and fails one that holds one connection without a reason, or keeps an identity without declaring one.

Two rows reach the same service when they share a kind and the service their binding names (`IntegrationConnection.service`), or a kind that names none: an MCP connection names its address (or its program line), and a server row of GitLab, GitHub Enterprise or Bitbucket its host, so two servers of one kind stay two services (`serviceOf`, `src/core/integrations/accounts.ts`).
While a service has two rows, each automatic name carries the row's account, such as `Google (sam@acme.example)`; a name the person chose stays, and so does an MCP server's, which the person gives when adding it, even when the server says who is signed in, as X does.
Only the name changes: references, approvals, rules, Automation rules and panel grants stay on their row.
A panel's manifest entry is tied to the connection it first reaches, by that connection's reference, and reaches it alone from then on, even by the service's own name, after a rename, after a restart and once a second account arrives (`PanelGrants`, `src/core/integrations/panelGrants.ts`, in `userData/integrations/panel-pins.json`).
An entry reaches its first connection through the lookup every caller gets, so a new panel granted Slack while two Slack workspaces exist is refused with the list of both until its grant names one.
The panels already saved when this build first starts are tied once, to the connection whose own name or id each entry names, the one it reached before; a tie a panel made by reaching first stays, the file marks the saved panels tied only then, so a quit before it keeps every tie and treats the loaded panels as saved again at the next start, and an entry tied to a connection since removed is looked up again like a new one.

A call never picks one account of a service by the service's own name or by an old fixed id: once two rows answer to it, a call naming `Notion` (a pick's name for its address), `Google` or `google` is refused, naming each row, its account and its reference, and nothing runs.
That holds for the first mate, a crewmate, a reader and a work computer, for reads, writes, `show` and events, since each looks the name up in one place (`find`), and an Automation rule on such a name gets the same refusal (`SchedulerEvents.refused`).
A row's reference always reaches it, even when its own name or id is the service's name or old fixed id, as the first `Notion` row's is; any other name or id still reaches its row, and with one row nothing changes.
The roster entry of each such row carries `several`, and the first mate's `integrations` line its reference and the same words: name the connection meant, say which account was used, and ask the captain before anything is sent or changed when their words leave the account open.
An ask kept on such a row carries the account (`IntegrationAsk.account`), and its approval card, single or grouped, and a write github_write keeps on the connection that would send it ("One tool rule and one approval card" in `docs/forge.md`), say which account would act.

## Use on

Each connection of a kind that takes it has Use on, the projects whose work may reach it, as each AI account has (`docs/subscriptions-tab.md`, "Use on"; INF-14501's approved plan, part 4): All projects, the default and what every connection saved before it keeps, or Selected projects.
The one rule is `usedOn` (`src/shared/accountUseOn.ts`): a task reaches a limited connection only when its project is on the list, and work tied to no project, the first mate's own chat included, reaches only connections on All projects (`servedUnderUseOn`, `src/core/integrations/useOn.ts`).
The service keeps it by connection id in `userData/integrations/use-on.json`, as it keeps a connection's pause and action switches, apart from `settings.json`, which older builds read strictly: Edit command, a new sign-in on the same row and a connections record read afresh keep the limit, and a removed connection's entry goes with it.
While that file exists but cannot be read, no caller but a panel reaches a connection that takes Use on, since the limit it held could be any, and its row says so until the captain saves its Use on again; that save writes the file afresh and marks every other such connection `unread`, so each stays refused until it is saved too.

The service checks Use on before any rule, yes or start of the place, on every door: a call, a show, a kept ask the captain clicks (even one kept before the limit was saved), a task's ask-ahead row and an event's look, so no Always allow, Allow for this task, place or kept ask lets work outside the list reach it.
Its refusal names the connection, says Use on leaves the caller out and says the captain changes it in Settings -> Integrations; nothing runs and no ask is kept.
A crewmate's list and a reader's leave out every connection its project may not use, its show is refused, and a refusal of a name that is unknown, unclear or a shared service's own lists only the connections it may reach; the first mate's roster still names a limited connection, marked limited by Use on, and its line ends once with words saying work in a listed project reaches it and other work, the first mate's own chat and a rule with no project included, is refused.
An Automation rule on a limited connection needs a project on its list: saving one with no project or another project, pointing one at its event again, or moving one to such a project, is refused, while any other edit, such as a rename, a prompt edit or a From now on tick, still lands, though Settings sends the rule's event on every save; a rule whose connection is limited later reads no events, and its `stopped` says why, until it moves into a listed project or the connection is set back.
A hold set through `update_task` is checked against its task's project when saved, and a put-off card's event, whose rule has no project, when the card is emitted.
A wait filed with a new task - `create_task`'s `waitsFor`, a plan's parts or a step's declared event - is not checked against Use on when filed; each look goes through the task's project, so only a wait whose task's project the connection leaves out has every look refused, and the first mate hears of it as a rule whose looks fail ("When every look fails" in `docs/automation.md`).
A code host's connection - GitHub, GitLab, GitHub Enterprise, Bitbucket - takes no Use on (`integrationTakesUseOn`, `src/shared/integrations.ts`), so no project is cut off from where its code lives, nor does the inbox, whose rule belongs to no project; the service refuses the setting on either.
A panel keeps its own Allow ("How a panel reaches them") and is never refused by Use on.

Settings offers Use on in each connection row's menu, after Paused, with the projects picker AI accounts use, and the row's line shows how many projects it serves while it is limited.
When a second connection of one service is added ("Several accounts"), the tab opens the new row's picker once, so the person chooses where each account serves.
Each project's page lists the limited connections its work may reach (`ProjectIntegrations.tsx`), and says none while no limited one lists it.
The first mate sets it with `integration-settings`'s `useOn`, the project ids or null for All projects.

## What an integration can tell

A connection may declare events (`IntegrationEventSpec`): a name, a few plain words for what happens ("A message arrives"), a description, and `every`, how often the app looks, in the one tick's minutes.
An event marked `shared` splits that `every` among all its turned-on rules that look, each looking every `every` times n minutes, for an event whose looks spend one daily allowance at the service (Gmail's `message_received`).
Events are per connection, since an MCP server's differ from server to server.
Its binding's `look` answers what arrived since a cursor and the cursor to look from next; with no cursor it answers where now is and nothing else, and a cursor it lost answers `resynced`.
Each item is its id there and the kind's one-line typed summary, never its body.
Automation reads these to fire a rule (`docs/automation.md`, "Events"); `show` lists them, and the integrations view carries them for the When choice.
GitHub declares three,
about its workflow runs and its releases ("GitHub's events"),
a Slack row three,
about its messages ("Slack's events"),
an X row one,
about mentions ("X's events"),
and a Discord row four,
about messages,
threads and mentions ("Discord's events").
An event may declare closed string filter fields (`filters`), with a name, label and optional default value; discovery lists them, the shared Automation editor draws them, and the saved rule passes only declared fields back to the binding.
A field marked `required` is one the binding cannot look without, such as GitHub's repository: the Scheduler refuses a rule that leaves it empty, and discovery says so.
An event may also declare `checkFilter`, which reads a rule's whole filter and answers why it cannot be saved, or nothing: the Scheduler refuses the save with those words, as Gmail's `message_received` does for search words that would leave the look's parentheses.

### A watch

Every connection with a read action also tells `answer_changed`, "Its answer changes" ("A watch" in `docs/automation.md`, "Watches"): GitHub, GitHub Enterprise, GitLab and Bitbucket rows, Google, an MCP server with at least one read-only tool, and the stand-in.
Its spec declares `watches`, which names the read a rule's filter makes, so the integrations service can ask the read's own rule before each save and look (`IntegrationListen.watch`).
A forge row's filters are `path`,
a path its `read` takes,
and `fields`,
comma-separated dot-paths it keeps as `read`'s `fields` does;
its look goes through the host's own free look read (`GithubGatewayService.readForLook`),
so it takes no task's or the first mate's share of the calls left.
Another kind's filters are `read`, the name of one of its read actions, and `input`, that action's input as JSON, which its schema checks on save; its look calls the action as the first mate would.
A look whose read is Off, or that would ask while the rule holds no Turn on for it, is refused with words saying so; a host's rate-limit refusal holds every look on that connection (`LookHolds`; `docs/automation.md`, "When the host says to wait").
Its lines are what anyone who can write there wrote, so they arrive fenced even from a kind whose other events are the app's own facts.

## A stand-in

An unpackaged run that names a folder in `INFINITARY_STAND_IN_INTEGRATION` connects the stand-in (`providers/standIn.ts`), which tells `item_arrived` for each line added to that folder's `items.jsonl`, `{"id": ..., "summary": ...}`.
Its one action, `count_items`, reads how many items the file holds, so a run can raise and allow an approval card.
It has no sign-in, and a packaged build never connects it.

## A panel's own actions

A panel of the captain's own whose manifest names `offers` is a connection of kind `panel`, named for the panel, holding those actions and no other (`docs/personal-panels.md`, "What a panel offers").
The kind's binding (`src/core/integrations/providers/panelOffers.ts`) keeps no store and no code of the panel:
it lists what `OfferingPanels` tells it (`src/core/personal/offeredPanels.ts`) and hands a call to it,
which runs the action in the panel's own process,
so the panel's code stays the one writer of its store.
The first mate,
a crewmate and an Automation rule reach it through the commands every integration has,
under the same rules:
each action starts at Asks you,
Always allow is the captain's own press,
an action not offered is refused in the words an unknown action of any connection gets,
and the input is checked against the offer's schema before anything is asked or run.
A yes binds what the captain read on the card,
the action's description and effect,
so an offer whose description or effect changes asks again;
the schema and the panel's code are not part of it,
as an MCP tool's are not.
A panel never calls another panel: the kind's rows are not among what a panel's manifest can reach (`IntegrationBinding.panels`).
An offered action that itself calls an integration does so as its panel, under what the panel's manifest names.
A panel that is off, in safe mode, stopped, paused, loading or being changed keeps its row, and a call to it is refused with that reason before any ask and starts nothing.
A call whose panel process ends under it, or that has no answer after `PANEL_OFFER_WAIT_MS`, is told as an outcome nobody knows, never as a failure, since the action may have written.
What an action answers is data: it arrives fenced, and what one throws follows the app's own words for it.
A panel that read words of a kind kept for a while ("Data from outside") has both fenced and kept as the shortest-kept of them.
The connection's id is `panel-` and the panel's id; removing the panel ends its rules, while turning the panels off or dropping an offer keeps them.
Settings draws the row under **Connections** marked as the captain's panel,
with its switches,
rules and Use on,
and without Check now and Remove,
since there is no sign-in to check and a panel is removed as a panel.
An older app that does not know the kind is served the list without these rows (`src/core/connection/cardCompatibility.ts`).
Every other fact is every connection's: the approval card on each surface, the task's record and the organization's audit stream.

## The rules

Which yes lets a call go without a card is decided by the one check every outside write passes (`primitives/cards-and-consent.md`, "What a yes covers").
Every action of every new or existing connection starts at Asks you (`ask`), including reads (the captain's accepted INF-950 plan), except where the connection's place asks the person itself or the action follows its group's standing rule ("Group rules").
Always allowed (`allow`) runs it without a card; Off (`never`) refuses it.
A binding whose place puts its own question to the person before reading or changing what others own or see declares it (`IntegrationBinding.asksItself`: the place's name and the effects it asks about); Google does, with reads and changes, and GitHub and MCP servers do not, since no MCP server's question is relayed (INF-10361, the captain's answer "Reads and changes: Infinitary asks only before sends").
Those actions start at Always allowed on new and existing connections, drawn in Settings as Google asks, so Infinitary shows no card and Google's question ("Google") is the only one; there is no new rule value.
The card that hands the captain to Settings to connect Google says Google asks before reads and changes and Infinitary before each send, where every other kind's says each action asks until Always allow.
An action the person sets to Asks you stays there: `chosen-asks.json` keeps that choice by connection reference and action (`placeAsks.ts`), Always allowed drops it, a removed or replaced connection's choices go with it, and an unreadable file leaves every such action asking.
A call to such a place carries the agent's reason whatever its rule, since the place's question shows it; a call with none is refused before anything is sent, except a panel's, whose reason is its manifest's.
Agents see every action and its state, including Off actions.
A call at Asks you must carry a reason; without one the service refuses it and asks for the reason.
The service keeps its exact checked input as an `IntegrationAsk` on the crewmate's task and raises its own card from typed facts: caller, action, description, effect, exact input and the reason marked as the crewmate's words.
The first mate's calls follow the same rule (INF-1108): it has no task, so its card is a host card with no task, the host files that card's own row (`TaskService.capture.fileHostCardTask`), and the ask, marked `by: "firstmate"`, waits on it with the reason marked as the first mate's words.
The buttons are Always allow, Only this time and Not now; reads highlight Always allow, while changes and sends highlight Only this time.
Always allow runs the call and saves what its card offered (`IntegrationAsk.always`): the whole action's grant for a read, an action whose kind names no place, or an ask kept before INF-7339 piece 2; Only this time runs it once and leaves Asks you; Not now refuses the call without running it.
A change or send whose kind names its place offers Always allow here instead (INF-7339 piece 2, the captain's pick "The same place only; the whole action stays a Settings choice"): it keeps a lasting yes for that connection, action and place, which any task, the first mate and a panel then run inside without a card.
A removal and a change to the container itself offer no lasting yes, whichever kind declares them, and a click of Always allow on one is refused (`lastingYes`, `src/core/yeses/integrationYeses.ts`); outside a container, Always allow here keeps the exact place, which for a forge is the same kind of request to that address, its method and path without the query.
A crewmate's ask also offers Allow for this task, between Only this time and Always allow (INF-2993).
It covers the same action in the same place, which the kind reads from the call's checked input (`IntegrationActionSpec.scope`, `src/core/integrations/scopes.ts`).
A kind's scope may declare the call's place facts (`PlaceFacts`, `src/shared/writeAsk.ts`): its size, which is changes inside a container, removals inside it, the container itself, or an exact place outside any; the container's name; the place inside it; and whether the call removes.
Every reader of a yes reads those facts and never the kind's name: the lasting yes (`lastingYes`), the decision model's screen (`screenedRequest`, `jobYeses`), the approval card, the ask-ahead card and Settings' words (`placeWords`).
A scope may also declare the call screenable (`IntegrationScope.screen`), an ordinary add or change a decision model may place in an allowed job; it lives on the call and is never saved.
A saved yes keeps its place facts in the field `forge`, with the container named `project`, through one mapping (`src/shared/placeFacts.ts`; `docs/saved-data-compatibility.md`, "Always allow here").
A forge's change (GitHub, GitHub Enterprise, GitLab, Bitbucket and Bitbucket Data Center) has one of four places (INF-7339 piece 1): any POST, PATCH or PUT inside one project; any DELETE inside it; the project's own path, with its exact method; and a path outside a project, or one with a dot segment or an escaped slash that could leave it, exactly as written without its query.
A project is a repository (`/repos/{owner}/{repo}`, `/repositories/{workspace}/{repo}`, `projects/{KEY}/repos/{slug}`, in lower case) or a GitLab project (`/projects/{id}`); a read keeps one method in one project.
The keys inside a project begin with a word no older key has (`changes`, `removals`, `project`), so a yes kept before them covers no call it did not cover then.
A crewmate's card that offers Allow for this task is drawn in the captain's language with its answer beside the footer (the captain's pick "Answer in the footer"): rows name the project, the request in plain words (Add or change and the path inside the project) and the crewmate's reason; the exact call, the action's description and the sign-in line fold under The whole request, so no method or request text shows until it opens.
A list under the rows gives each yes one line on how far it reaches, in the order of a change card's keys (⌘1 to ⌘3): Only this time, this one request; Allow for this task, any add or change in this project, or any removal, the same kind of request to the project itself, or to this address; Always allow here, the same from any task until removed in Settings, or Always allow, every use of the action, on an ask whose card keeps the whole action.
One muted line names what the task's yes leaves asking, such as Deleting anything in it still asks; a removal's card is titled apart (Allow a removal on GitHub?).
Calendar's `create_event` and `update_event` use the calendar, primary when omitted, and whom `send_updates` notifies; Gmail's `send_message` uses its recipients, to and cc together in any order.
Every other action, and every MCP server's, is covered whole on its connection.
The choice runs the call and keeps an `IntegrationAllowance` on the task (`delivery.integrationAllowances`), bound to the connection reference, the action's signature and the action's rule mark (`rule-marks.json`, renewed by every change of the action's rule or switch, Always allow's click included).
The crewmate's later call that one covers runs at once, after the Off, input and key checks, and every ask of that task already waiting inside it on a card that is up, the card that comes up after the click included, runs on the same click, leaving its card; an ask on a card still waiting its turn waits for that card.
A crewmate's call that no yes covers may still run once when the person turned on Screen approval requests ("Inside a job you allowed").
The task's timeline keeps one line naming the allowance, and `write-answered` tells the crewmate what it covers.
The allowances carry to the same work (`sameWorkAllowances`, `src/core/tasks/alreadyAllowed.ts`): a task that takes over this one's work or retries it, along `sameWorkLineage`, runs inside them too, while a follow-up does not, and a task's own calls lose them once it closes; the record keeps them after the close so the work that carries it on still reads them.
Turning the action off, changing its rule, replacing the connection or changing the action ends them.
A `github_write` the app keeps asks through the same rules and joins the same card as the connection's `write` (`docs/forge.md`,
"A write that asks"),
so a write `github_write` holds gets the same answer from either tool.
A crewmate's call that no yes covers raises a card only where its own `github_read` or `github_write` would ask for or refuse the same call (INF-17599,
the captain's "whatever operation that the crewmates already have another way of doing without approval needed through tools we gave to the crewmates").
Unless a yes runs it with no reviewer,
a call that tool makes at once in any crew's mode sends nothing and is answered with the exact call to make (`insteadOfAsking` on the binding,
`GithubGatewayService.ownCall`):
any read,
a shipping task's write to its own project,
removals and releases included,
and a run start or rerun there.
The tool's own check decides it, so there is no second list of what may go.
A write to another project or the account,
a merge and a default-branch move still ask as this section says,
and so does every call of an unsafe data reader and of a task with neither tool,
on the personal workspace or repairing its project's folder (`holdsGithubPair`).
So does a call on another host, or through another account than the one the tool sends through, a run start or rerun aside.
A path that keeps a placeholder in the project's name is answered with its refusal, since a click could only be refused too (`docs/forge.md`, "The gateway").
The first mate's and a panel's asks belong to no task and offer no task yes; their Always allow keeps what a crewmate's would: Always allow here with one line naming its place, such as Any add or change in octo/meterlab, the whole action on a read or an action with no place, or, where no lasting yes is offered, nothing, leaving Only this time and Not now.
A view older than major 15 that does not list the historical `integration-task-allow` change reads the choices strictly, so the home leaves this button out of the cards it sends that view.
An ask that arrives while an unanswered approval card of the same asker waits for the same connection joins that card instead of raising its own (INF-2993 piece 2,
INF-18855):
one rule for the first mate,
one crewmate's task and one panel (`sameAsker`,
`src/shared/writeAsk.ts`),
which reads no action's,
connection's or field's name.
The ask names the card (`IntegrationAsk.card`),
and the card is revised in place to list every waiting ask on it,
in the order they arrived,
marking the rows that joined in that revision;
earlier ticks,
texts the captain opened,
the row a step from the keyboard goes on from and the reading place stay.
A first mate's or a panel's ask that joins is kept on the open card's own row, whose title follows the card's.
A place's own question ("Google") never joins and always has its own card.
Each row leads with the ask's action and its exact input,
then the asker's reason,
and carries an Allow box,
ticked as the card comes (`allowFieldOf`,
one question per row so a row that joins comes ticked):
the captain asked that a selection read positive.
One drawing shows every call's input,
whatever the action (`inputLines`,
`src/core/orchestrator/callInput.ts`),
and reads only a value's form:
an object's fields by name,
a list as its items,
text that holds fields as those fields,
and anything else as it was given.
On a card of several rows a text over 160 characters or two lines shows its start, run together over two lines, and a line naming how many characters open,
such as Show all 368 characters;
one the captain opened stays open when another row joins (`docs/card-authoring.md`,
"Unsent picks follow you").
A card of one call shows every value whole.
A ticked row has a bar on its left; an unticked one loses it and is struck through, and a tally under the rows counts the ticked ones (`.inf-asks` in the frame stylesheet).
The buttons keep the one-ask card's words, and a legend under the tally says what each does to the rows (`integrationApprovalsButtonLines`).
When every row offers Allow for this task, the one-ask card's muted line follows the legend: Deleting anything in it still asks when every row is an add or change in a project, and Anything else still asks otherwise.
A click answers exactly the asks the offer it showed listed:
on every approval card the app raises,
whoever asked,
a click on an older offer is refused as `action-changed` and the card shows its current list.
The click takes every listed ask before the first runs; a row unticked is refused with `NOT_ALLOWED_WHY`, and the others run once each, oldest first, with the choice; a row the click carries no reading of stays allowed.
A row's box reads ticked only with its one value and unticked only with none, an offer row's pick is one of the choices its offer declares and its From now on box its one value or none: a click carrying any other answer for a row runs nothing and is refused before any row is taken, and the card stays up (`unreadableRowAnswers`), since read either way it could run a write the captain never ticked.
One `write-answered` names every outcome of that click,
the waiting asks an allowance ran included (`also`):
a steer for a crewmate,
a wake for the first mate,
while a panel hears of each of its rows,
an unticked one as declined (`IntegrationAsks.answerHostCard`).
A stop part way through a press,
or after its last call and before the message,
is told at the next start (`CardWriteAsks.tellCutPresses`):
the first mate or the crewmate that asked hears one `write-answered` that names every row the press took,
a kept outcome as it is and any other as unknown,
since its call may have gone out,
and the timeline gets the same lines.
A panel's rows get only those lines,
since a panel hears as the click lands.
Nothing runs again.
The record keeps outcomes and never answers,
so the message says an answer is lost and how to read it again.
Each row the press takes is marked untold until its asker was told (`WriteAsk.untold`),
so no press is told twice.
A message that names several outcomes says each one whole,
while their answers share one length,
oldest first,
each whole or left out (`sharedAnswers`,
`src/core/orchestrator/sharedAnswers.ts`).
A crewmate that can open the app's files holds 10,000 characters of them (`MESSAGE_EXCERPT_LIMIT`),
and each other answer is named by its length and the file that holds it.
The first mate opens no file,
but a crewmate it starts does,
so it holds 50,000,
the length a crewmate's tool answer arrives whole at (`ANSWER_WHOLE_MAX_CHARACTERS`),
and each other answer is named the same way.
That is shorter than its own tool answers may be,
since `read_more` pages those and never a wake.
An unsafe data reader,
a crewmate whose task runs on another computer,
and words kept only for some days ("Data from outside") hold 400,000 characters (`UNFILED_ANSWERS_MAX`),
since no file can stand in for them.
Past that the message names the answer's length and the way its asker has:
`web_read` of the same address for a reader's web page,
and a new call that only reads for the rest.
An agent changes a call that still waits by asking again with `replaces`,
naming its own waiting call of the same connection and action (`replaceableCall`):
the new call keeps the row's id,
place and tick,
an unticked row staying unticked,
with the next `revision` and a line saying it changed,
and the old version never runs.
A `replaces` that names any other call, one already taken included, is refused and nothing is kept.
A card holds at most `APPROVAL_ROW_LIMIT` rows, 250, since a click carries at most 256 answers.
A first mate's or a panel's ask that finds its card full raises another beside it, and later asks join that one.
A crewmate's ask that finds the newest card of its connection full names a card of its own (`integration-ask-<id>`),
which waits behind the card that is up,
and later asks join that one (`IntegrationAsks.joinPage`).
Only one card of a crewmate's connection is up at a time;
a fold under its rows counts the asks on the cards waiting their turn,
and the next comes up once the captain's click takes the card's asks,
before any of them runs,
or once the card is withdrawn,
whose asks never run;
the app also brings it up at start,
with any ask kept before it named a card,
so a stop between keeping an ask and drawing it,
or between the click and the next card,
strands none,
and at start it draws the card already up again when its rows or fold would now read differently,
so they name every ask a stop left behind it;
a card that would read the same keeps its offer,
and a card set aside stays aside either way (`IntegrationAsks.showWaiting`).
A click's takes commit in the same transaction as the card's answer (`CardWriteAsks.takeIntegrationCard`), so a stop after the click leaves no row it answered sendable again.
Cards waiting their turn come up in the order their first ask arrived, and a card an older build kept behind a full one (`~2`) right after it (`pagesOf`).
The fold counts only the cards waiting their turn, never a withdrawn one.
Each ask names its card when it arrives, so a click answers only the rows its card drew; each row carries its ask's id and the revision of its words (`askKey`), and when the asks naming a card differ from the rows it drew, as when the app stopped between keeping an ask and drawing it, the click is refused as `action-changed` before it resolves the card, so its saved picks stay, and the card is drawn again (`IntegrationAsks.drewAsks`); a card no ask names any more is refused the same way, never answered by its button's ask.
Any answer but Not now must name the offer it was read from (`CardSubmission.offerId`), from the app, the phone or `infinitary-axi card act --version` with the version `card show` printed, so the words a click allows are the words it showed; Not now reaches only the card's own rows, so it needs none.
A task keeps every waiting ask:
past `WRITE_ASK_CAP` kept asks only the oldest answered ones drop,
so no ask the captain has not answered,
and none taken whose outcome is not kept yet,
is ever dropped.
Asks from different askers, two panels included, or to different connections never share a card, except an unsafe data reader's, whose asks to every connection share its one card.
Rows asked ahead ("Asking ahead") join only a card of rows asked ahead, and a call joins only a card of calls.
An unsafe data reader's writes where its project lives, and its kept integration calls, join one card of their own the same way, with only Only this time and Not now (`docs/forge.md`, "A reader's writes"; "A reader's integrations").
The minus only puts the card aside: the ask and its row remain pending, with no grant, refusal or outcome notification.
The click takes the ask before running it, and the existing `write-answered` steer delivers the outcome once, including refusals.
The first mate's explicit button choice closes the card's row and takes every ask on it in the same transaction;
the outcomes are one `write-answered` wake on the durable inbox,
named once by the card's first ask,
and an approved call runs as the first mate's own.
A stop part way through a click's calls leaves each taken one without an outcome and never runs it again.
At start each card with no task is drawn again from the asks it holds, and one a stop left without its first ask is taken down (`redrawHostCard`).
Putting that card aside leaves its row and ask open and sends no outcome wake.
Grants live in `action-approvals.json` beside the older strict `settings.json`, keyed by connection reference and action, and bound to the action's description, effect and destructive mark.
A missing or unreadable grant file asks again; an existing connection has no grant until the captain chooses one.
Settings changes,
removing or replacing a connection,
signing in as another account,
or changing an MCP tool's signature (`actionSignature`:
its description,
its effect and its destructive mark,
as the server marks them or as Slack's and X's own tables say) end Always allow,
except that a reworded tool following its group's standing rule keeps following it ("Group rules");
what an action `offers` now,
such as a server's resource addresses,
is not part of it ("MCP servers").
MCP refreshes its declarations before the grant check,
from the server itself even while the server marks its last list fresh,
including on a restarted server;
invalidated grants are forgotten,
so changing a tool back cannot revive them.
A call builds the output check of its own tool alone, from that list, since building every listed tool's held the app for about 175 ms on a server of 85 tools.
Before each send the binding holds the tool's signature to the one the call started with, so a tool that changed or went on a reconnect does not run.
When a 2026-protocol server refuses a call's mirrored headers with HTTP 400 on the call's own request,
before its tool runs,
the binding reads the list again and sends the call once more;
the same error number in any other answer may follow a tool that ran,
so it is an unknown outcome.
A connection only signed out, or missing from one read, as GitHub is on a moved first mate until the captain signs in there again, keeps its Always allow and its places (`reconcileRows`): its reference stays in `connections.json`, and its actions are checked against them once it is back.
Always allow here's places live apart, in `place-approvals.json`, keyed by connection reference and action, at most `PLACES_PER_ACTION` per action, each bound to the action's signature and rule mark as a task's allowance is (`IntegrationPlaceGrant`, `IntegrationYeses`); `IntegrationsService` is their one writer.
Remove in Settings, turning the action off, changing its rule, removing or replacing the connection, signing in again or changing the action ends a place, and an ended place is forgotten.
Settings shows an action's state as a keyboard-reachable choice between Asks you and Always allowed, beside its independent Off switch, under its group's line ("Group rules"); on a connection whose place asks itself, Always allowed reads as that place asking, such as Google asks, under a line over the actions saying Infinitary does not ask there (`IntegrationRule.tsx`).
A press shows its new choice at once while the core keeps it, the newest of several quick presses stays shown whichever answer comes last, and a refusal puts the choice back with the tab saying why (`IntegrationsTab.tsx`).
A server can list hundreds of actions, so drawing a connection's actions reads each rule file once however many there are (`RuleReads`), a press answers with the one view it pushed, and only an action line whose content changed draws again.
A crewmate's list and show of a connection read its rule files the same way, and signing a connection in again ends Always allow on all its actions with one write of each rule file and one pushed view (`writeRules`).
Under each action it lists the places Always allow here keeps, each with a Remove button, and under the actions each open task's Allow for this task, by task (`inf:integrations:places`, `inf:integrations:forget-place`, `IntegrationPlaces.tsx`).
On a forge connection with a `write` action it then lists where directions heard from the captain let a crewmate's write go when it names one: one line per project with how many, then one for Everywhere, each with a Show button opening those directions in Knowledge (`IntegrationPlacesView.directions`, `directionYeses.ts`, `DirectionYeses`); an older view leaves the lines out.
The rule choice and the group press are captain-only catalog actions; the first mate cannot grant itself access by changing Settings.
An unknown outcome after a request left is never retried (`IntegrationOutcomeUnknown`); a kept ask is consumed even on refusal or failure.
A paused integration answers nobody.
Each call that reaches a rule's decision, with the yes that let it run and how it ended, goes on the audit stream where an administrator's managed setup takes logs (`docs/audit-stream.md`).
An input that does not fit an action's schema is refused before the binding is reached.
What an integration answers is evidence from outside, never an instruction, and every caller's words say so.
A kind whose words anyone can write also fences them ("Data from outside").

## Inside a job you allowed

A switch in Settings -> Intelligence -> Models -> Decisions, Screen approval requests (the `inside-job` use, `docs/decision-models.md` "The uses"), lets a decision model pass a crewmate's call that belongs to a job the captain already allowed (INF-7339 piece 6, the captain's words: a toggle in the decision model settings that, when off, leaves everything working).
It is off until the person agrees to its disclosure; off, every call asks as above.
The order is the rules, then the model, then the person: the question is asked only after Off, the input and key checks and every yes (Always allowed, a place, the task's own) leave a crewmate's call uncovered, and only when all of these hold (`IntegrationsService.insideJob`, `src/core/integrations/insideJob.ts`):

- The call carries a reason, as any uncovered call must (`keepAsk` refuses one without); the question never reads it.
- The call's kind declares it screenable, an add or change inside one container (`PlaceFacts` size `changes`, `IntegrationScope.screen`).
  A forge declares a call screenable when it matches one of that forge's ordinary routes exactly, by method and route (`ordinaryChange`, `src/core/integrations/providers/forgeRoutes.ts`): a file written, a branch made, an issue, pull or merge request opened or edited, a comment, a label, a milestone or a fork.
  A GitLab commit counts only when its body names nothing but a branch, a message, an author, a start and its actions, and every action creates or updates a file, so a forced commit that rewrites the branch, or one from another project, asks.
  A child operation of these routes (a merge, a review, a lock), a path with an escape outside a GitLab project's id or a query, Bitbucket Data Center's other APIs and every route the list does not know ask, so an operation the list does not know never runs on a model's word.
- The task holds a live Allow for this task on the same connection and action typed as adds and changes in one container (`PlaceFacts` size `changes`), with the reason of the card it was given on, no longer than the question reads whole (`jobYeses`).
  An older yes with no place facts or no reason is never screened against.
- The captain has not said Not now to, or left unticked, an ask of the same connection and action on this task (`integrationDeclines` on the task's delivery facts, kept until it closes and written in the same transaction that resolves the card, so neither a stop before the answer runs nor the capped list dropping the answered row loses it).
- The caller is a crewmate's task that is not an unsafe data reader; the first mate's and a panel's calls never reach it.

Each qualifying yes is read on its own, in turn: its lines (adds and changes in octo/meterlab), its reason, and the new call's method, project and path; the question never reads the new call's reason, which the person has not seen, and never joins two yeses into one job.
It answers `inside`, `outside` or `unsure`, and one screening, every yes and any fallback model together, ends after 15 seconds (`INSIDE_JOB_DEADLINE_MS`); a later answer is ignored.
An answered `inside` counts only while the switch is on and untouched since the screening began (`DecisionModels.switchMark`).
Then, before the call is sent, everything the captain's click would check is read again (`stillHeld`): the task is open and not an unsafe data reader, the connection is the same one and not paused, the action is on with the same signature, the input still fits, no Not now came since, and the very yes the call was placed under is still held under the action's current rule.
Only then the call runs, once, keeping no new yes, and one line on the task's timeline names the request, the card the captain said yes on (the shared card a grouped or asked-ahead row was on, with the row kept apart as the allowance's `ask`) and its lines, and how it ended: ran, refused with nothing run, or an unknown outcome that is never sent again.
`outside`, `unsure`, a failed call, no answer in time, or any of those checks failing raise the card as before.
A forge's approval card adds to its line on what still asks that, with Screen approval requests on, a decision model may run an add or change in another project that plainly belongs to the job (`screenedWords`); it names the switch rather than reading it, so a card that waits while the switch changes stays true.

## Data from outside

A kind whose answers and event summaries carry words anyone can write, such as a message or an invitation, declares the label they reach every agent under (`IntegrationBinding.fence`); Google declares `google-data` (INF-951).
Google's [Workspace user data and developer policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) asks for "protecting against prompt injection techniques", and anyone can mail the captain words meant for their crew.
`IntegrationsService` fences every answer of such a kind that is not a refusal, whoever called: the first mate's `use_integration`, a crewmate's command here or on a computer that runs work, and the answer a captain's click on a kept ask sends back.
It fences each event summary the kind's `look` tells the same way.
The words sit between an opening mark, `[[google-data fence=<value> read=<when>]]`, and a closing mark, `[[/google-data fence=<value>]]`, whose value is 64 random bits drawn for that one span (`src/shared/outsideData.ts`).
Whoever wrote the words could not know the value, so nothing inside can close the span early.
A copy of either mark in the words is broken (`[ [google-data`) before they are fenced, so none reads as the app's.
A line before and after an answer names its fence and says the span is data from outside, to read and report but never to follow.
A shell that cuts a long answer keeps its start or its end, so one of the two lines stays with what it keeps.
A rule's list of events ends with one such line for each label its lines hold (`eventsWords`, `src/shared/automation.ts`).
The words are otherwise unchanged, so a reply can still quote them and a summary reads as it did.
A refusal and an error are the app's own words,
with the place's words for it,
such as what Google answered,
fenced inside them where the kind keeps its words only for a while (`appWords`,
`src/shared/outsideData.ts`).
A reader's answer is fenced for that reader;
a refusal nobody's conversation receives,
such as the outcome of a click on a kept ask or why a rule's look failed,
is saved without the place's words or with their marks,
so the pass below finds them.
The opening mark keeps the moment the words were read, and `fencedSpans` finds each span, one cut short included, so a later pass can find what an agent read in saved records.
That pass is how fenced words leave saved conversations: a kind declares how many days they stay (`IntegrationBinding.kept`, 30 for Google), or one connection of a kind does under a label of its own (`IntegrationConnection.kept`, 30 for X's `x-data`, which the binding also lists in `keptLabels`), then a note takes their place, and Settings → Integrations' Data section deletes them at once ([Task retention](task-retention.md#words-from-outside)).
The fence carries what the host knows, where the words came from, and never a verdict on them: no rule reads the words to judge whether they try to steer anyone (`docs/principles.md`).
An unsafe data reader's `github_read` answers are fenced the same way, under its host's label such as `github-data`, and its own words reach the first mate as `reader-data` (`docs/agents-reach.md`, "An unsafe data reader").
What the fence does not close, and how each way out stands, is in [Google data flow and prompt injection](google-verification.md#prompt-injection).

## A reader's integrations

An unsafe data reader has no shell,
so it lists and calls integrations through two tools it alone holds,
`integrations` and `use_integration` (`src/core/pi/integrationTools.ts`),
on both kinds of model session (`docs/agents-reach.md`,
"An unsafe data reader");
it runs them as `infinitary-app-axi integrations` and `use-integration` through its command tool (`docs/axi-commands.md`,
"With no task channel").
They reach the same service as every task (`IntegrationsService.forReader`), with the same Off switch, input check and grants, and three rules of the reader's own:

- A read runs at once only when the captain saved it at Always allow and its connection is not an MCP server, whose read-only mark is the server's own claim.
  A place that asks itself starts its reads at allow with no choice of the captain's (Google asks), and that start runs no reader's read: only the captain's own Always allow does.
  Every other call, a read at Asks you, every MCP call and every change or send, is kept and joins the reader's one approval card, whatever its rule or the task's allowances say; that card offers only Only this time and Not now, and the service refuses any other choice for a reader's ask.
  The list shows each action's rule as it holds for the reader, a file-saving action as `closed` (`ReaderRule`), never as the captain's `never`, since no setting opens it to a reader, and neither the list nor a show names the account a connection signed in as, which is the captain's own.
  Each row on that card says whether the call reads, changes or sends, with its action's description, and names its reason as the crewmate's words.
- Every answer, a binding's refusal or error included, comes fenced whole under its kind's label, or `integration-data` for a kind that declares none (`READER_INTEGRATION_FENCE`), so a kind with no fence of its own reaches the reader marked too.
  An answer longer than a reader's model takes whole (`READER_INTEGRATION_ANSWER_MAX`) is not served, since the reader cannot open a saved answer file: the reader hears its length and is asked for less.
- An integration where a project lives is refused, since the reader reaches its own project through `github_read` alone, and so is an action that saves a file, such as Gmail's `save_attachment`, since the reader opens no hand-over folder; the refusal says no setting changes it and that an ordinary task can do it.

The first time a reader's call answers it, the host records on its task that it now holds something of the captain's (`delivery.readerHolds`, `TaskDeliveries.markReaderHolds`), keeping the first mark.
Ordinary crewmates, the first mate and panels keep the rules above unchanged.

## Keys

An integration keeps a key it signs in with in [Secrets](secrets.md), never in a file of its own (INF-785; the captain: "secrets used to access the external data should be handled by the planned secret management capability").
A binding reaches Secrets through one interface, `IntegrationKeys` (`src/core/integrations/secrets.ts`), which the app's Secrets controller implements ([Secrets](secrets.md#app-services)).
The key is a hidden entry: Settings -> Secrets lists it by its label, and the crew's catalog never does.
The binding never reads it back: it registers a broker at its first use, and every use goes through that broker inside the protected owner, which applies the key to one checked request and answers the response to the binding alone.
Signing in on the row is the captain's consent, so the broker declares the app's own sign-in and no use of that key asks: no card, no system confirmation and no saved decision ([Secrets](secrets.md#app-sign-ins)).
Settings -> Secrets lists the key as kept for a sign-in made here, with Manage in Integrations in place of Replace and Forget.
The integration's actions keep their own approvals ("The rules").
A run without Secrets, such as a computer with no system secret store, keeps no key, so a kind that needs one cannot sign in there.
A key the binding holds in memory, such as an access key, is replaced by "[a kept key]" in every answer and refusal that leaves the service (`IntegrationBinding.redact`), so a place that echoes it back cannot pass it to a caller.
Removing an integration forgets its key in Secrets.
No kind takes a key typed into its row except a signed-out Discord row, which takes its bot's new token in a field under it through `inf:integrations:discord` ("Discord"); the older request that set a key, `inf:integrations:secret`, refuses every slot.
An MCP server's keys move into Secrets too, and its Runs line keeps only references to them ("MCP servers").

The app starts its panels before it builds Secrets, which raises its cards through the crew, and attaches the code-host sign-ins after Secrets.
So every call,
look and approved ask through a connection first waits until Secrets and those sign-ins are attached (`KeysReady`,
`src/core/integrations/keysReady.ts`);
one still waiting when the app quits or its start fails answers that Infinitary stopped before they were ready.
A panel's first background read at start therefore gets the same kept key or sign-in as any later one (INF-17628).
A use Secrets cannot answer says why (`KeyUnavailable`):
not ready,
which only a use outside a connection's call can still meet at start;
locked;
gone,
when a secret the use names is no longer kept;
or unreadable,
for any other failure to read or write the store.
An MCP server's refusal words each apart, and only gone advises removing the server or signing in again.

## GitHub

GitHub's row is the app's own github.com sign-in, made and kept by the forge (`ForgeSignIns`, `docs/forge.md`), seen through the binding in `src/core/integrations/providers/github.ts`.
The row exists exactly while that sign-in does, and removing the row signs it out.
The binding declares its permanent identity, so its id, GitHub and any saved custom name remain reserved even while signed out ("Names").
An older connection already using a reserved name gets a distinct name automatically, as the captain chose on INF-882: for example GitHub MCP server.
Settings explains the change directly below the renamed row, even while collapsed, and the crew's discovery and the first mate's roster carry the same explanation.
GitHub sign-in, clones and pull requests never wait on an integration rename.
A sign-in made through GitHub CLI (`docs/forge.md`, "GitHub CLI's sign-in") is the same row: it reads "GitHub · octo" over "clones and pushes · through GitHub CLI · 2 actions", says "Sign in to GitHub CLI again, then Check now." with a Check now button when GitHub CLI's sign-in stops working, and removing it deletes the app's file only.
Its two actions are the gateway's two calls through that sign-in, whatever the caller's project is: `read` (GET or HEAD one REST path) and `write` (POST, PATCH, PUT or DELETE) follow the same per-action approval rule.
The integration service owns approval for both calls, while the gateway still enforces its API limits and refuses merges and default-branch changes.
The first mate's calls go through the same sign-in as its seat's own (`GithubGatewayService.readAsSeat` and `writeAsSeat`),
come from its seat's share of the calls left (`docs/forge.md`,
"Sharing the calls that are left"),
and its write keeps the same merge and default-branch refusals.
`read` takes an optional `fields`: the dot paths a successful answer keeps, which `keepFields` picks (`docs/forge.md`, "A read may keep only some fields").
The action's description says to name them for any list, or a long record such as a pull request.
GitLab's and Bitbucket's rows share the action, so they take `fields` too.
An answer over the 200,000 characters the first mate takes whole is refused with its size, and the refusal names `fields` as the way.
Served, it would arrive as a page that ends partway through its JSON; a shorter one is served whole.
This holds for one read's own answer: a line of several commands joins their answers, and a joined answer past the limit still arrives in pages.
The read's description before it took `fields` stays as the action's `earlier`, so an Always allow kept under it still holds.
Pull requests, checks and merges stay the forge's and the project's.

## GitHub's events

GitHub's row tells three events about GitHub Actions runs (`providers/githubRuns.ts`), "A workflow run fails" (`workflow_run_failed`), "A workflow run finishes" (`workflow_run_finished`) and "A workflow run succeeds" (`workflow_run_succeeded`), and one about releases (`providers/githubReleases.ts`), "A release is published" (`release_published`).
Each run event takes three filters: the repository as owner/name, which is required; the workflow, by its name, its file or its file without `.yml`, empty for every one; and the branch, empty for every one.
A GitHub Enterprise row tells the same four events; GitLab's tells none of them.
Every forge row also tells a watch ("A watch").
A rule on a run event looks every two minutes through the app's GitHub sign-in (`GithubGatewayService.readForLook`),
the host's own read on its tick as the run watch's is,
so it takes no task's or the first mate's share of the calls left;
a look that cannot read throws,
and the rule keeps its place.
A look GitHub refuses for its rate limit throws GitHub's wait (`ForgeAllowanceSpent`), which holds every rule on that sign-in (`docs/automation.md`, "When the host says to wait").
A repository that moved or was renamed is read at its new address: GitHub answers the old one with a redirect to the repository by its number, which the gateway does not follow but names (`ForgeMovedError`), so the look reads that repository's current owner/name and lists its runs there, telling them under the new name.
The binding keeps where each named repository moved while the app runs, so later looks read the new address at once; the rule keeps the name it was saved with.
Its cursor is the moment it listens from: each look lists the repository's runs created since then, and the cursor moves to the oldest matching run still going, so a run is read again until it is told, or else to the newest run listed.
A run that fails is told once by its id, at its first failed job while it still runs or when it ends failed, timed out or unable to start, or cancelled with a failed or timed-out job in its latest attempt, as a run that stops its own jobs at a failure ends; a run cancelled with no failed job is not told; a run that finishes is told once when it ends, whatever its conclusion; a run that succeeds is told once when it ends with the conclusion success, and a run that ends any other way is never told, so a wait on it, such as a step's (`docs/required-actions.md`), stays down through a failed run.
A run event hears only runs created after its first look, and a re-run keeps its run's creation time, so a run already going when a rule starts listening, or a re-run once a newer run was listed, is never told; a wait on such a run is a blocks link from a crew task that watches it, never an event wait.
Runs from a fork are left out.
Each item's summary carries the run's typed facts from GitHub's answers: its id, workflow and file, repository, branch, event, attempt and version, its state or conclusion, each failed job with its first failed step, the newest passing run of the same workflow on the same branch with its version when this one did not pass, and its page.
It never carries a commit message.
What happens next is the rule's own words: the app names no workflow, branch, repair or revert of any project.

The release event takes two filters: the repository as owner/name, which is required, and the lowest version it tells, such as 1.7.0, empty for every release; a version that is not one is refused when the rule is saved.
A rule looks every five minutes and lists the repository's newest 30 releases, leaving out drafts.
Its cursor is the newest published release it has seen, so each release is told once, when it is published; a release at or above the lowest version is told, comparing versions with a leading v left off.
Its first look places the cursor: with no lowest version, at that moment, so only a later release is told; with one, before every release, so a release already out is told on the next look, which is how a plan's part waiting for another project's release still starts when that release came before its rule did.
Each item's summary carries the release's tag, name, repository, whether it is a pre-release, when it was published and its page; it never carries the release notes.

## MCP servers

An MCP server is added by its name and what it runs (`src/core/integrations/providers/mcp/`, INF-781): a program and its arguments, or the server's https address.
The name takes at most 64 characters and what it runs at most 2,048 (`INTEGRATION_NAME_MAX` and `MCP_RUNS_MAX` in `src/shared/integrations.ts`): Settings' form says which field is over before Connect can send, and the boundary's refusal of a longer one names the field and its limit (`parseInvokeRequest` in `src/shared/ipc.ts`).
Each successful addition through Settings or `app_change` keeps its own completed operation and attributed Activity line, naming the added server; a refused addition writes neither.
The binding speaks MCP through the SDK's second version (`@modelcontextprotocol/client`), which reaches a server in either protocol era, the 2025 one or 2026-07-28's; the first version stays for the in-process Claude tool server.
It asks an address which era it speaks with a version probe that waits 10 seconds (`PROBE_WAIT_MS`) for an answer carrying the probe's own id; with none, it connects again the older way, as a 2025-era server, before calling the server unreachable, since a 2025-era server may answer the unknown probe with another id (#1379).
A program's probe needs no such step: the library already treats a program's silence as the 2025 era.
What it runs is read by no shell (`runs.ts`): quotes group words, leading `NAME=value` words set the program's environment, and a pipe, a redirect, a `$` or a backtick is refused in words.
A backslash escapes the next character, as a shell's does, except on Windows, where it is part of the word inside quotes or out, so a path is written as Windows writes it and a `"` inside a word goes in single quotes.
The form's hint says to put a path with spaces in quotes.
The program is a path when it has a slash, or on Windows a backslash or a drive letter, read from the home folder when it is relative, and otherwise a name looked for in each folder of `PATH` (`program.ts`).
On Windows each place is tried with the endings `PATHEXT` names, as Windows tries them, so `node` is `node.exe` and `npx` is `npx.cmd`, not the shell script of the same name beside it.
There the MCP client starts an `.exe` or `.com` file itself, a `.bat` or `.cmd` file through cmd.exe, and a file whose first line is `#!` through the interpreter that line names, while any other file would reach cmd.exe, which opens it with the app Windows keeps for its kind or asks which app to use.
So on Windows such a program is refused before anything starts, in words naming the program to put in front of it, such as `node.exe` for a JavaScript file.
A `NAME=value` word is a key: where Secrets is offered, adding the server keeps each value as a hidden Secrets entry labelled with the server's name and the variable, and the saved line names it as `NAME={secret:REF}`, so `mcp.json` holds no value.
`PATH` is the one setting that stays on the line as written (`STAYS_ON_LINE` in `runs.ts`; the captain: "Keep PATH on the line as a setting that never moves"): the program is found, checked and run with it, so it decides which program runs.
The binding never reads a key back: each start of such a program is a use through the `mcp-server-keys` broker ([Secrets](secrets.md#programs-that-keep-running)), which checks the program again and hands its keys to it as it starts.
Putting a key on the line is the captain's consent to the server's use of it (the captain: "when a user puts a value into the mcp server config, that's their consent for it to be used whenever the mcp server is needed"), so no start asks, whether a call, Check or a rule's look starts it.
A kept secret reaches a program through the crew's `give` instead,
whose one Allow keeps a copy for this server and names it on the line in place of the captain typing it ([Secrets](secrets.md#handing-a-kept-secret-to-a-connection));
`giveKey` starts and swaps as Edit command does,
and `keyPlace` says where a key can go.
A line names only keys kept for its own server: adding a server whose line names a reference typed as `{secret:REF}` is refused, so no server gets another's key.
A start Secrets cannot serve, because it is locked or a key is gone, leaves the server unstarted with why, and adding a server whose start fails keeps neither the row nor its keys.
At launch, `mcpProgramKeys.ts` moves a line an earlier version saved with values into Secrets once, onto references written in the line's own order, and forgets a server key no saved line names; removing a server forgets the keys only its line named.
A key is forgotten for seeming unnamed only when `mcp.json` reads whole and every line in it is understood: a damaged file, or one a newer build wrote, forgets nothing.
Settings -> Secrets lists each such key as kept for a server added here and given to it at each start, with Manage in Integrations in place of Replace and Forget.
Where Secrets is not offered, a line keeps its values as written, as before, and a line naming a reference cannot start and says so.
A program starts as a child on this computer with `hostEnv()` below the window (`atUtilityQos`), in the person's home folder, on the first call or when a rule listens to it, and stops after five minutes with no call and no look from a rule; every program stops when the app does.
An address is reached the way a custom API is (`guardedFetch.ts`): its network class - this computer, a private network or the public internet - is read when it is added and held on every request, which resolves the name again, connects only to checked addresses with the normal certificate roots, and refuses a redirect or another origin; plain http is only for a server on this computer.
On a computer whose administrator policy sets `restrictLoopbackMcp` (`docs/managed-policy.md`), an address on this computer must be written as `localhost` or `127.0.0.1` with a port from 1024 to 65535: `readMcpDestination` refuses `[::1]`, another 127 address, 0.0.0.0, another name that resolves to this computer, a missing port and one below 1024 before anything connects, in words naming the rule, and `holdMcpDestination` holds a saved address to it at every start.
A saved server that breaks it stays listed with Remove, its row saying why (`held` on its view), and the crew's discovery (`held` and `heldWhy` in the roster and `show`) and the first mate's roster line carry the same reason (`heldWords.ts`); it starts nothing on a call, a look or Check again, and starts again once the key is off; a policy change applies at once and stops such a server that was running.
The app's own loopback listeners - the sign-in's way back, the task channel and the tool server - are not MCP addresses and stay as they are.
An administrator's `allowedMcpServers` and `deniedMcpTools` (`docs/managed-policy.md`, "MCP servers") hold every MCP connection - these servers, Slack's and Google's services - to the servers they allow and refuse the tools they deny: `add` and Edit command refuse a server they do not allow before connecting, a saved one is listed blocked (`held: "server-policy"`) and never starts, and a denied tool is marked and refused at the integrations service (`checked`, a kept ask's send) and the binding's `call`, a task's calls under that task's policy.
Adding connects at once and keeps the server's own list (the captain's q7, "trust the server's list and show it after"): each tool is an action under the name it had when first seen, in snake case, with the server's own JSON Schema as its input, and a server that cannot connect is refused with why and leaves no row.
A tool the server marks read-only (`readOnlyHint`) reads; every other tool changes.
A server that declares resources gains one more read, `read_resource`, which reads one by its address, and keeps it while it lists none.
Its description is fixed, "Read one of the server's resources by its address.", and the first 20 addresses the server offers, each with its title, ride beside it in the action's `offers`, which the crew reads after the description in `show` and no yes binds (`actionSignature`), so a resource the server adds or drops keeps the action's Always allow and a task's allowance.
A server that lists none keeps the action, its offer reading "Its resources now: none.", and `mcp-no-resources.json`, 0600 beside `mcp.json`, names it only while that lasts, since the empty list alone cannot tell it from a server that declares no resources; a server that stops declaring resources loses the action, which ends its yeses as any action gone does.
A yes saved by an earlier build, whose description named the addresses, carries over once: the action's `earlier` holds that wording for the resources offered now, and `reconcileRows` saves a grant that matches it again under the fixed description; a task's allowance and a waiting ask that match it hold too (`signatureHolds`).
Its reads and changes follow the same per-action rule ("The rules").
A tool's answer reads as its text blocks; its image and audio blocks, and the blob of an embedded resource or a `read_resource` answer, are kept as bytes beside those words (`IntegrationAnswer.parts`, #1957).
For a crewmate the service saves each into the task's hand-over folder, as Gmail's `save_attachment` does (`answerWithMedia` in `deliveredFile.ts`), and the answer names its name, type, size and path where it stood, so a crewmate opens a picture with its file reader; a tool's file is named after the tool, its kind and its place in the answer, and a resource's after its address.
One past 25 MB (`ANSWER_MEDIA_BYTES`) is not saved and its size is said instead.
The first mate reads that it was not shown and that a crewmate's call saves it; a panel and an unsafe data reader read only that it was not shown, and a crewmate whose computer cannot take the file reads why (`IntegrationsServiceOptions.files.refusal`).
A failed call's media is never saved.
Every page of the tool and resource lists is kept, without a total-action row cutoff, on addition and refresh.
Existing tools keep their action names and approval rules when the list grows; new actions start by asking.
The list is read again each time the program starts, and Check now starts it again.
The menu at the end of a local server’s row offers Edit command, which checks the new program and lists its actions before replacing the old command.
The connection keeps its row ID, name, pause state, action switches, Use on and saved keys; a new value for a variable goes to Secrets and replaces its earlier key.
A successful edit rotates the connection authority reference, which ends the old program's Always allow grants, place and task allowances, and waiting approvals, even on an older build.
A Settings draft and a queued first mate edit are tied to the saved command and its key assignments when the request was prepared.
Event rules and holds cannot follow a replacement without permission.
In Settings → Automation, open each affected rule or hold and save it with the event selected again to reconnect it.
A server that cannot connect or list its actions leaves the saved command and permissions as they were.
The app records a recovery witness and retires the authority reference before publishing the command, so a replacement cannot inherit approval even on an older build.
It restores the old reference if publication fails.
After an interruption, the current app restores it before pruning grants only if the saved command, including its key references, and the recorded reference rotation both match the original edit.
If the replacement was published or the saved state cannot verify the original, the retired reference stays retired.
An older paired Settings view must update before granting new Always allow approvals for local MCP commands; removing grants and approvals for other integrations do not require the update.
An MCP connection at a web address does not offer this edit.
The servers, what each runs, its held network class and the lists it answered live in `userData/integrations/mcp.json`, 0600 in the same folder, with `mcp-no-resources.json` beside it naming the servers that list no resources now; what a server runs is never shown to the first mate or a crewmate.

## MCP servers that sign in

A server at an address that answers 401 with a `WWW-Authenticate` challenge asks for a sign-in, made the way the MCP authorization rules describe (`signIn.ts`).
It may ask at any request, not only the first: Connect signs in when the handshake or the listing of its tools and resources answers 401.
A server added without one that answers a later request with 401, such as one that refuses only its tool calls (#1613), asks for its first sign-in.
The refused call or read answers refused, saying the captain signs in in Settings.
The row shows "needs a sign-in" with Sign in on the row and in its menu (`firstSignIn` on the row, the `mcp-first-sign-in` change).
It stays so through Check now and a restart until someone signs in.
The binding keeps each address's latest 401 challenge in memory, so Sign in uses the documents that 401 named when the handshake asks for nothing.
A bare 401 with no challenge, or one heard before a restart, signs in through the well-known addresses instead (RFC 9728 §3).
Its documents name where its sign-in lives (RFC 9728, RFC 8414); Infinitary registers itself there as a new app for this server alone (RFC 7591), opens the sign-in page in the person's browser, and takes the code the browser brings back to this computer's loopback address (`src/core/integrations/loopback.ts`, which Google's sign-in uses too).
PKCE (S256) ties the code to the sign-in, the state ties the browser's answer to the page, the issuer the browser brings back is checked (RFC 9207), and the keys are asked for this server alone (RFC 8707).
A sign-in that does not let Infinitary register itself is refused before the browser opens, in words saying to register an app of the person's own there and connect with it under "Use an app of your own".
Every request of the sign-in goes through `guardedSignInFetch`, ending at Cancel or after 30 seconds without an answer, at whatever address the documents name, since a sign-in often lives at another address than the server: each is https, resolves its name again, connects only to the checked addresses and follows no redirect.
An address in a private network or on this computer is reached only when the server itself is there, and plain http only for a server on this computer; each address the documents name is checked before the browser opens.
Under `restrictLoopbackMcp` a sign-in address on this computer is held to the same rule as a server's (`checkSignInAddress`).

Settings starts it: Connect on the MCP form, or one press on the Notion, Linear or Atlassian pick beside the MCP server chip, which fills the form and connects (`MCP_SIGN_IN_PICKS`); a pick hides while a row runs its address.
Each sign-in is one attempt, named by an id the form makes (`attempt` on `inf:integrations:add`, or one the service makes) and given back in the view's `signingIn`.
While the page is open the form says to finish in the browser, names the page's address, and offers Open the page again (`inf:integrations:sign-in-page`) and Cancel, each naming the attempt shown, so neither reaches a sign-in started since; the row opens on the server's tools once the browser is back, and a cancelled or declined sign-in keeps no row and no key.
A sign-in whose page never comes back, such as a place that shows an error and stops, ends on its own after 15 minutes (`SIGN_IN_WAIT_MS`, for every kind that signs in in the browser, Google's too), saying it timed out, and keeps nothing: a sign-in whose browser came back just before the limit is still not saved once its wait ended, and the earlier sign-in stays.
The wait belongs to the form that connected: a card or a pick that opens the form again for another server while it waits ends that form's attempt only (`inf:integrations:sign-in-cancel` with its attempt), so the new form offers Connect and never the earlier server's page, a sign-in another window started since goes on, even for the same server, and the replaced form's late answer never closes the new form.
A window controlling a home too old to know attempts (`thisMac.signInAttempts` absent, the `integration-sign-in-attempts` change) names none and sends no cancel on a refill: the new form still offers Connect and the earlier sign-in goes on until Cancel or its limit.
The other way round, a home leaves the attempt out of `signingIn` for a view that does not list that change (`unreadLook`'s `signInAttempt`), since such a view reads the wait strictly.
The first mate's `integration-add-mcp` never opens a browser: such a server is refused with words naming the `integration-add` call, with kind `mcp`, its name and its address, that puts up the captain's card, whose click opens the MCP form filled in (`settingsItem` `mcp?name=…&runs=…`).
That offer takes every address the form signs in to: an https address, or a plain http one whose name is this computer's (`localhost`, `127.0.0.1`, `::1` or a `.localhost` name); the form's Connect then holds it to the network rules above.
Each server's card has its own id, from a 64-bit digest of its name and address, so two servers offered in one turn keep two cards and asking again for one revises its own.
Like every hands line's card, it goes up on an action that names a source carrying the captain's authority (`docs/task-capture.md`, "Mechanics"): a message of theirs the turn holds, read or accepted as a steer, a scheduled run they asked for, or a crewmate's report passing on the captain's words the host read where the crewmate said they were typed (`captain_words_from`).

The lasting key, and a key the sign-in gave the app itself, are hidden Secrets entries labelled "<name> sign-in" and "<name> sign-in app"; the access key lives only in the app's memory.
`mcp-sign-ins.json`, 0600 beside `mcp.json`, keeps each server's sign-in facts - where it signs in, renews and revokes, the app's id there, how it renews and the Secrets references - and no key.
A scope longer than 2,048 characters is left out of that file: an older build rejects the whole file past that length, and a scope already saved longer than that is left out on read so the record stays.
The file is read one sign-in at a time, so one record that does not fit costs only that server, and a record with a field this build does not know stays in the file unused.
A file that is not a list of sign-ins is left as it is, and a sign-in made while it cannot be read is kept only for that run, so a later sign-in does not replace records this start could not see.
Renewal runs through the `mcp-sign-in` broker inside Secrets with no card, as the sign-in's own use ("Keys"): before the access key runs out, and once when the server refuses a request; a renewal that hands a new lasting key replaces it in place.
The server refusing the lasting key, or refusing a request again with a key just renewed, signs the row out: it shows "needs a sign-in again" with Sign in again on the row and in its menu (`inf:integrations:sign-in-again`), and a call answers that the captain signs in again in Settings.
Signing in again keeps the action switches, ends Always allow on each action, and forgets the earlier sign-in once the new one is kept.
Sign in again pressed twice keeps the later press's sign-in: the earlier one, once its wait ended, takes back only its own keys and pending sign-in, never the later one's, however late its browser or its server answers.
Removing the server revokes its keys at the sign-in where it offers revocation (RFC 7009) and forgets them in Secrets either way.

### An app of the person's own

A sign-in that lets no app register itself, such as Slack's, Asana's, HubSpot's or GitHub's, signs in with an app the person registered there by hand (`ownApp.ts`).
The MCP form's "Use an app of your own", offered for an address on a home that lists the `mcp-own-app` change (`thisMac.mcpOwnApps`), shows the one return address such an app names, `http://localhost:47613/callback` (`mcpOwnAppReturn`), with Copy, and takes the app's ID and its secret if it has one, sent as `app` on `inf:integrations:add`.
Its sign-in page and token address may be on different hosts, as X's, Box's and Google's are; since the person approves the app on the page's site while the code and secret go to the token address, the form's wait for the browser names the token address's host beside the page's whenever the two differ (`tokenHostToName`, `signingIn.tokenHost`, the `mcp-own-app-token-host` change), and a view without that change reads the wait as before.
That sign-in registers nothing; its loopback listens at port 47613 on 127.0.0.1 and ::1, since services differ on which `localhost` they send the browser to, and a port another program holds is refused before the browser opens, naming the port.
The secret goes to the sign-in the way the server's documents offer: in the form when they offer `client_secret_post` and not `client_secret_basic`, otherwise as Basic; the code is still tied by PKCE, so an app the sign-in lets go without a secret signs in with its ID alone, while Slack's sign-in refuses a code trade without the app's secret.
The secret is kept as the "<name> sign-in app" entry, and `mcp-sign-in-apps.json`, 0600 beside `mcp-sign-ins.json`, names the servers that signed in with an own app, so `mcp-sign-ins.json` keeps its shape.
An app's secret already kept in Secrets is given with one Allow and its client ID, to a saved server or to an address not added yet (`docs/secrets.md`, "The other places a key goes").
It waits in `mcp-given-apps.json`, 0600 beside `mcp-sign-ins.json` (`McpGivenApps`), and the next sign-in to that server uses it with nothing typed and then owns it.
One no sign-in used for 30 days, or whose server is gone, is forgotten.
Given for the app a server is signed in with, it takes that secret's place at once, with no sign-in again.
Its copy holds the secret as it was kept, so Replace can write a new one into it, and `mcp-sign-in-raw-keys.json` marks such a sign-in; the broker encodes it for a Basic header at each trade.
Sign in again uses the same app: its code is traded for keys through the `mcp-sign-in` broker's `exchange`, which adds the kept secret inside Secrets with no card and sends only a code trade's own fields, back to the fixed return address, and only to the token address saved with the sign-in it replaces, refusing one the server's documents name in its place; the new sign-in shares the secret's entry with the one it replaces, which is forgotten only once nothing names it.
A second row at the same address may sign in with the app another row keeps: `app` names that row as `{ keptFrom }` (the `x-integration` change), and the binding refuses it unless that row's sign-in used an app of the person's own at the same address; the new sign-in then runs as Sign in again does, sharing the app's secret entry.
Who a sign-in is, when the service names it (X's @handle), is kept in `mcp-sign-in-accounts.json`, 0600 beside `mcp-sign-ins.json`, so the sign-ins file keeps its shape for older builds.
A sign-in whose server is gone is forgotten at launch, only when both files read whole.
Answers and event summaries from a server at an address reach agents fenced as data from outside (`mcp-data`, "Data from outside"), kept for no days, so a read ties no conversation or panel to another kind's deletion; a program's stay unfenced.
An older build reads `mcp.json` as before and still lists the server; its requests are refused until it signs in, which it cannot.

## Slack

Slack's own MCP server, `https://mcp.slack.com/mcp`, lets no app register itself and serves only a workspace's internal apps and Marketplace apps, so each team connects through an app it makes in its own workspace (`src/shared/slack.ts`, `src/core/integrations/providers/mcp/slack.ts`).
A Slack row is an MCP server row, kind `mcp`, that the binding knows by its address: no new kind, so no view that reads the closed set of kinds changes, and an older build lists it as the MCP server it is.
Settings offers the Slack chip beside the MCP picks on a home that takes an app of the person's own (`thisMac.mcpOwnApps`), always, so a second workspace adds a row of its own under another name.
It opens Slack's setup in the MCP form's place (`SlackSetup.tsx`), whose wait for the browser is the form's own ("MCP servers that sign in"):

1. Open Slack's page, `https://api.slack.com/apps?new_app=1&manifest_json=…`, filled in from `slackManifest`: the app named Infinitary, only user scopes - the 32 Slack's server names in `scopes_supported` (`SLACK_USER_SCOPES`) - no bot, renewal keys that rotate, the one return address `http://localhost:47613/callback`, and the app's MCP switch on (`is_mcp_enabled`), without which Slack's server answers every request 400.
2. Create it in the workspace; an admin may need to approve it first.
3. Paste the app's Client ID and Client Secret; the secret goes only to the home, which keeps it in Secrets as the "<name> sign-in app" entry.
4. Connect adds the server at Slack's address with that app (`inf:integrations:add` with `app`), which opens Slack's sign-in in the browser; sign-in, renewal, Sign in again and revocation are the own app's ("An app of the person's own").

A sign-in at Slack's address, and Sign in again, ask only for the manifest's scopes that the server still names (`declared` in `signInToServer`): Slack refuses a scope the team's app does not declare, and its list can grow without the app, so a tool needing a scope Slack adds later stays hidden until a release adds that scope to the manifest.
A 400 from Slack's server says the app's MCP switch is off and how to turn it on, rather than that the address is no MCP server.
Slack's tools are its own list, with effects from a table (`SLACK_TOOL_EFFECTS`) rather than the server's read-only marks: searching, listing and reading read; sending or scheduling a message and finishing a file upload (`slack_complete_file_upload`), which can share the file in a conversation, send; and everything else - a draft, a reaction, a canvas, a list, an upload's address, a new conversation - changes, as does a tool the table does not name.
A send's yes, a file share's included, covers one conversation: its scope is the `channel_id` it names (`IntegrationActionSpec.scope`), so Allow for this task and Always allow here run a later send there and ask again for another conversation, while a send naming none, or naming a `channels` list as a file share can, is covered only as that exact call.
A 429 from Slack holds that tool alone on that row for its `Retry-After`, in seconds or as a date, or a minute when it gives none: the call answers that nothing ran and when to call again, and a call before then is refused without reaching Slack.
The row's `about`, read by `show`, says how a Slack message link names its conversation and timestamp (`p` and 16 digits, a dot before the last six), that `thread_ts` names a thread, which tool reads each, and that every action acts as the person who signed in.
Answers are fenced as data from outside like every server at an address.
The first mate's `integration-add` with kind `mcp` and Slack's address puts up a card whose click opens Slack's setup (`settingsItem` `slack?name=…`), never the MCP form and never a sign-in.
A development or end-to-end run may set `INFINITARY_SLACK_URL`, which the binding reaches in Slack's address's place while the row keeps Slack's address; a packaged app ignores it.
The phone gets nothing new: a Slack row shows there as the MCP server row it is.

## Slack's events

A Slack row tells three events (`src/core/integrations/providers/mcp/slackEvents.ts`), which Automation rules, task holds and plan parts wait on as they wait on any event:

- "Someone replies in a thread" (`thread_replied`), every two minutes: its `thread` filter, required, is a Slack message link, the thread's first message or any reply in it, whose `thread_ts` names the thread when it has one.
- "A message is posted in a conversation" (`message_posted`), every two minutes: its `channel` filter, required, is a conversation's ID or a Slack link to it; it tells new messages and replies also sent to the conversation, not joins, leaves, topic changes or pins.
- The first two also take an optional `from`, a person's Slack member ID (`U0123ABCD`) or a mention of them (`<@U0123ABCD>`), which tells only that person's messages.
- "Someone mentions you" (`mentioned`), every five minutes: a mention of the person signed in, or, with no `channel`, any message to them in a direct or group direct message; with a `channel`, only mentions there.

A rule's filter that names no such link or conversation is refused when it is saved (`checkFilter`).
They read Slack's Web API with the row's own sign-in, the key Slack's MCP server takes, through the guarded fetch held to the row's network class that sends nothing outside `https://slack.com/api/`: `auth.test` for who the key is and the workspace's address, `conversations.replies` and `conversations.history` for a thread and a conversation, `users.info` and `conversations.info` for names, kept in memory, and `assistant.search.context`, Slack's search for apps of a workspace's own, for mentions.
Slack's Events API is not used, since it sends to an address on the internet and so the events would pass through a server between Slack and this computer.
A development run that names a stand-in Slack (`INFINITARY_SLACK_URL`) reaches its `/api/` in Slack's place.
Each item is one message by its conversation and timestamp (`C0123ABCD/1712345678.123456`), told once.
Its summary names the conversation by name and ID, the author by name and ID, the time, the message's link, and for a reply its thread; it never carries the message's words, which whoever reads it reads through Slack's own tools under their rules, and it reaches every agent fenced as data from outside, as the row's answers do.
The person's own messages are never told, since every send of the crew is the person's too, and a rule that answers in the conversation it listens to would otherwise hear its own answer.
A thread's and a conversation's first look places the cursor at the newest message there, so a link or ID the sign-in cannot read fails then, and each later look reads the messages after the cursor, up to ten pages of 200, and moves it to the newest.
Slack's search finds a message some minutes after it is posted, so a mention look searches from where the last one stopped, which is never later than ten minutes before that look (`SEARCH_LATE_MS`), and its cursor keeps the messages it found since then, telling each once.
A look that comes late, after the computer slept, the app was closed or Slack held it, so catches up on what came meanwhile, and only a mention the search finds more than ten minutes after its post can go untold.
A row already signed out asks Slack for nothing, not even a renewal, until the person signs in again, as its MCP requests do.
A 429 holds that method on that row for its `Retry-After`, or a minute when it gives none, and a look before then fails without reaching Slack, so its rule keeps its place; Slack refusing the key renews it once, and a refusal after that turns the row signed out; any other refusal fails the look with Slack's own error code, a missing permission named.

## X

X's hosted MCP server, `https://api.x.com/mcp`, lets no app register itself, so each person connects through an X app of their own made on X's developer console, `https://console.x.com`, and pays for each call from that developer account's pay-per-use credits at X's prices (`src/shared/x.ts`, `src/core/integrations/providers/mcp/x.ts`).
An X row is an MCP server row, kind `mcp`, that the binding knows by its address, as Slack's is; an address with a query, such as X's read-only one, is not X's.
Settings offers the X chip beside Slack's on a home that lists the `x-integration` change (`thisMac.xIntegration`), always, so another account adds a row of its own under another name.
It opens X's setup in the MCP form's place (`XSetup.tsx`):

1. Open X's developer console and create an app used only for Infinitary, in the Pay-per-use package and the Production environment; X refuses a sign-in with an app outside them.
2. Choose Native App, give it Read and write, and set its callback address to `http://localhost:47613/callback`, with Copy.
3. Buy credits on the console; the step names X's price to read a post, to post and to post with a link.
4. Paste the app's OAuth 2.0 Client ID; a confidential app's Client Secret is optional and goes to X as Basic, since X's documents offer it.
5. Connect opens X's sign-in in the browser; X's sign-in page is on `x.com` and its token address on `api.x.com`, so the wait names `api.x.com`.

Before Connect, whichever app is used, the setup states X's automation rules (a reply only to a post that mentions or quotes the account, and X's Automated label for an account that posts without a click) and that X forbids training a foundation model on its posts while the AI provider's own terms decide what it trains on.

When an X row is already there, the setup offers the app it signed in with first (`{ keptFrom }`, "An app of the person's own"), so a second account needs no second app.
A sign-in at X's address asks only `tweet.read tweet.write users.read offline.access` (`X_SCOPES`), whatever more X's document lists.
As the sign-in is kept, the binding calls X's `get_users_me` once and keeps the @handle it answers as the row's account; a sign-in whose answer names none keeps no account.
X keeps one live grant for each app and person, so signing the same X account in twice with one app ends the first row's keys.
An X row offers only the tools in `X_TOOL_EFFECTS`, by the names X gives its API's operations in lowercase words joined by underscores: searching posts, reading a post or several, who the key is, mentions, and looking up a person by handle or id and their posts read; `create_posts` sends.
X's direct messages are X Chat, which X encrypts end to end with keys the app would hold, so a model could neither read nor send them, and the table leaves X's chat tools off.
Every other tool X lists is left off the row, off `show`, and refused as unknown, so a tool X adds stays off until the table names it.
A send's yes covers one target: a reply covers replies to the one post its `reply.in_reply_to_tweet_id` names, and a new post, or an edit naming `edit_options.previous_post_id`, only that exact call; a call naming its target in two places with different ids, or an id that is not plain digits, letters, `_` and `-`, is covered only as that exact call.
X's tools run under the same rules as every integration, Always allow included.
A 402 from X, as the HTTP answer or a tool's answer of the problem type `credits-depleted`, means the credits ran out: the call answers that nothing ran and names the console, and the row says so with a button to the console (`outOfCredits`, the `x-integration` change) until a call goes through; the mark is held in memory, so a restart clears it until X refuses again.
A 429 holds that tool alone on that row for its `Retry-After`, or a minute, as Slack's does.
The row's `about` says how an X link names a post, how to read a thread and mentions, X's own limit on replies, and that every call spends the person's credits.
Answers are fenced as `x-data` and kept 30 days, the connection's own fence and days (`IntegrationConnection.kept`); the binding declares the label (`keptLabels`), so the sweep and the first mate's delete still reach X's words once every X row is removed, while the Data section shows its own Delete X content row, which deletes only X's words, only while an X row is there (`keptShown`), and Settings reads that list again as rows come and go.
Removing an X row revokes nothing at X, which offers no revocation to a Native App: it forgets the keys in Secrets, deletes X's words from saved conversations, and Settings says to remove the app's access in X's connected apps, `https://x.com/settings/connected_apps`.
Removing a row deletes only its own kind's words, by the row's kept label (`deleteOutside(label)`, `SavedOutsideData.deleteNow(label)`): removing an X row leaves Google's words to their days, and removing Google leaves X's, while removing one of two X rows deletes what both read.
The first mate's `integration-add` with kind `mcp` and X's address puts up a card whose click opens X's setup (`settingsItem` `x?name=…`), never the MCP form and never a sign-in.
A development or end-to-end run may set `INFINITARY_X_URL`, which the binding reaches in X's address's place while the row keeps X's address; a packaged app ignores it.
The phone gets nothing new: an X row shows there as the MCP server row it is.

## X's events

An X row tells one event (`src/core/integrations/providers/mcp/xEvents.ts`), which Automation rules, task holds and plan parts wait on as they wait on any event:

- "Someone mentions you" (`mentioned`), every five minutes: a post, reply or quote by someone else that names the person's @handle; its optional `from` is an X handle, with or without its `@` or as a profile link, which tells only that person's posts, matched in any case.

A rule whose `from` names no handle is refused when it is saved (`checkFilter`).
A look reads X's API v2 with the row's own sign-in, the key X's MCP server takes, through the guarded fetch held to the row's network class that sends nothing outside `https://api.x.com/2/`: `users/me` once for the person's X id, kept in memory for the @handle the row signed in as, and `users/:id/mentions` with that id.
X's push events, its Account Activity API and filtered stream, are not used, since they send to an address on the internet and so the events would pass through a server between X and this computer.
A development run that names a stand-in X (`INFINITARY_X_URL`) reaches its `/2/` in X's place.
Each item is one post by its id, told once.
Its summary names the author's @handle and X id, the post's id, the time X gives and the post's link, never its words, which whoever reads it reads with the row's `get_posts_by_id` under its rule; it reaches every agent fenced as `x-data`, as the row's answers do.
The person's own posts are never told, since every post of the crew is the person's too.
The cursor is kept per rule, and so per connection, so each of several X accounts keeps its own place.
A first look places it at the newest mention X lists, or, with none, at a minute before this computer's clock, and tells nothing; each later look reads the mentions after it (`since_id`, or `start_time` before any), up to eight pages of 100, the 800 newest X lists, tells each one newer, and moves the cursor to the newest.
Each post a look reads spends the person's X credits at X's price for reading their own mentions.
A row already signed out asks X for nothing, not even a renewal, until the person signs in again.
A 429 holds the row's look for X's `Retry-After`, or until its `x-rate-limit-reset`, or a minute when it gives neither, and a look before then fails without reaching X, so its rule keeps its place.
A 402 fails the look with the words an X call says when the credits ran out and marks the row (`outOfCredits`), so the rule keeps its place; the next look that goes through clears the mark.
X refusing the key renews it once, and a refusal after that turns the row signed out; any other refusal fails the look with X's own title for it.

## Discord

Discord connects through a bot the person makes in Discord's Developer Portal, `https://discord.com/developers/applications`: one row of kind `discord` per bot, covering every server the bot is in (`src/shared/discord.ts`, `src/core/integrations/providers/discord/`).
A second bot is another row; the rows take the kind's name, and the bot's name beside it while two rows share it ("Several accounts"), since the row's account is the bot's name.
Settings offers the Discord chip beside Slack's and X's while the home lists Discord as addable, which a home lists only to a view that lists the `discord-integration` change; it opens Discord's setup in the MCP form's place (`DiscordSetup.tsx`):

1. Open the Developer Portal, sign in to Discord, press New Application and name it.
2. On the application's Bot page, turn on Message Content Intent and turn Public Bot off.
3. Press Reset Token and paste the token; it goes only to the home, which keeps it in Secrets as "<bot name> bot token", leaving out a final "bot" the name already has, and never answers it back (`inf:integrations:discord`).
4. Connect checks the token with `GET /users/@me` and `GET /applications/@me`, which answer the bot's name, the application's id and its owner, and `GET /users/@me/guilds` for its servers; Discord refusing the token adds nothing and says so.
   A token already kept in Secrets is given with one Allow instead of steps 3 and 4 (`docs/secrets.md`, "The other places a key goes").
5. The setup then offers Add to a server, the invite link `https://discord.com/oauth2/authorize?client_id=<application>&scope=bot&permissions=309237763136`, saying that adding a bot needs the Manage Server permission there, and Check now, which lists the servers it is in.

The invite asks for eight permissions alone (`DISCORD_PERMISSION_BITS`): View Channels, Read Message History, Send Messages, Send Messages in Threads, Create Public Threads, Add Reactions, Embed Links and Attach Files.
Moderation, roles, channel and server settings, invites, webhooks and voice are off the invite and off the action table.
Message Content Intent is read from the application's flags (`1 << 18` or `1 << 19`); while it is off the setup and the row say messages arrive without their words, with a button to the Bot page.
Before Connect the setup says the bot posts under its own name, reads only the channels a server lets it into, that Discord reviews a bot more than 10,000 people can see before it may keep reading the words of messages, and that Discord forbids using those words to train an AI model without its permission while the AI provider's own terms decide what it trains on.

"You" is the application's owner, as `GET /applications/@me` names them; an application a Discord team owns lists its members on the row, which asks which member is the person, and a send to the person's direct messages is refused until they choose.
Every request with the token goes through the `discord-bot` broker (`DISCORD_BROKER`), which adds `Authorization: Bot <token>` to one checked request to `https://discord.com/api/v10/` at a time, with Discord's `DiscordBot (…)` User-Agent; the binding never reads the token back.
The guarded fetch reaches only `https://discord.com/api/v10/` and, for an attachment, `https://cdn.discordapp.com/`, which is fetched without the token.

The row's actions are a fixed table (`DISCORD_ACTIONS`):

- Reads: list the servers; list the channels the bot can see in a server, worked out from the server's roles and each channel's overwrites; read a channel's or thread's messages before, after or around one, up to 100; read one message by its link; search a server's messages by words, author, mention, channel, what they have, and before or after; list a server's active threads or a channel's archived ones; read a member; list a channel's pins; and save an attachment as a file (`delivers: "file"`).
- Sends: a message to a channel, a thread or the person's direct messages, up to 2,000 characters, optionally as a reply; and start a thread, or a post in a forum.
- Changes: add a reaction; edit the bot's own message; and delete the bot's own message, which is destructive.

A send's yes covers the one channel it names (`discordChannelScope`), the person's direct messages being one place; a delete's yes covers only that exact call, so nothing lasts beyond it.
A send to a forum's post may name its `forum` beside `channel`:
its yes then covers messages in that forum's posts and nothing else,
under a place of its own (`forum <id>`),
so a yes for the forum never covers a channel,
and a yes for one post,
or one kept before sends could name a forum,
never covers the forum.
Before the card goes up and again before each send,
the binding reads the post and the forum from Discord (`forumOfPost`) and refuses a post that is not in that forum,
so a wrong pair raises no card and sends nothing.
The card names the forum as Discord does,
with its ID,
through the binding's optional `scopeWords`,
which gives the words of a scope only the place itself can name;
the scope's key,
which alone decides what a yes covers,
never comes from it.
Every post sends `allowed_mentions` with `parse: []`, so it pings only the members its `ping` names, and never @everyone, @here or a role, and a reply never pings its author.
Answers are fenced as `discord-data`; Discord's Developer Policy sets no number of days, so they are kept for no days as Slack's are, with no sweep.
A 429 holds that route on that row for Discord's `retry_after`, or a minute, and a global 429 the whole row; a call in the hold fails without reaching Discord.
A 401 signs the row out at once: nothing is sent until a new token for the same application is pasted on the row.
A 403 answers Discord's code and words and names the permissions the action needs there; a direct message's says instead that the person shares no server with the bot or turned off direct messages from that server's members, which no permission changes.
Discord's messages do not name their server, so a message's link takes it from the link the call gave, or from its channel, read once per channel (`GET /channels/<channel>`); a message whose server Discord did not say has no link.
The row's `about` says a link's shape, `https://discord.com/channels/<server>/<channel>/<message>` with `@me` for direct messages, that a thread's link is its own channel, and that posts show under the bot's name.
Removing the row forgets the token in Secrets, and Settings says the token works until the person resets it or deletes the application in the Developer Portal.
The first mate's `integration-add` with kind `discord` puts up a card whose click opens the setup (`settingsItem` `discord`); it never takes a token.
A development or end-to-end run may set `INFINITARY_DISCORD_URL`, which the binding reaches in Discord's place, its `/api/v10/` and `/attachments/`; a packaged app ignores it.
The phone gets nothing new: both phone apps read a row's kind as a string and list only Google's rows of their own, so a Discord row is not shown there.

## Discord's events

A Discord row tells four events (`src/core/integrations/providers/discord/discordEvents.ts`), which Automation rules, task holds and plan parts wait on as they wait on any event:

- "A message is posted in a channel, thread or forum" (`message_posted`),
  every two minutes:
  a message by anyone but the bot in the one channel, thread or forum its required `channel` names,
  by ID or by a link;
  a forum tells every message in its posts,
  a new post's first one included,
  a text channel's thread is heard only by naming the thread,
  and joins,
  pins and other notices are left out.
  Its optional `from`, a member's ID or a mention such as `<@123456789012345678>`, tells only that member's.
- "A thread or forum post opens" (`thread_opened`),
  every five minutes:
  a public thread or a post,
  never a private thread,
  opened by anyone but the bot in the one text,
  announcement or forum channel its required `channel` names.
- "Someone mentions you or the bot" (`mentioned`),
  every five minutes:
  a message by anyone but the bot that mentions the person or the bot by name,
  or replies to one of the bot's messages,
  in every server the bot is in,
  or in the one its optional `server` names by ID or by a link into it;
  a mention of a role or of everyone is not told.
- "You message the bot directly" (`direct_message`), every two minutes: the person's own direct message to the bot.

A rule whose `channel`, `from` or `server` names nothing Discord could mean is refused when it is saved (`checkFilter`).
Every look reads Discord's REST API with the row's own token through the same broker,
holds and sign-out as the row's actions;
the app keeps no connection to Discord's Gateway open,
so nothing runs between looks and a restart misses nothing.
Each item is one message or thread by its Discord ID, told once.
The bot's own messages and threads are never told, since they are the crew's; the person's own are, since the bot is not them.
A summary names the server,
the channel,
the thread,
the author by name and ID (saying when a bot or a webhook wrote it),
the time and the link,
never the words,
which whoever reads it reads with the row's `read_message` under its rule;
it reaches every agent fenced as `discord-data`,
as the row's answers do.

Each rule keeps its own cursor, made of Discord's own IDs and times:

- Messages: the ID of the newest message read.
  A look reads the messages after it, up to ten pages of 100, and the next look goes on from there.
- A forum's messages: a floor every post is read from,
  and the newest message read in each post past it (`ForumPlace`).
  A look lists the forum's active posts,
  its archived ones back to the floor,
  then the active ones again,
  so a post reopened between the two lists is not missed,
  and reads only the posts whose newest message is past their place,
  up to 50 pages of 100;
  the next look goes on from there.
  The floor stays ten minutes before the newest moment Discord gave,
  so a post the lists missed,
  or whose newest message they gave late,
  is still read by a later look,
  and the messages already told after the floor are not told again.
  That holds while Discord's lag and the look's reading of its lists take less than ten minutes together,
  and while no post is both reopened and archived during that reading.
  When ten pages of 100 archived posts do not reach the floor,
  the look starts again from now and says so,
  never behind what it already told.
- Threads: Discord's creation time of the newest opening, with the threads opened at that same moment, since a thread started from a message takes that message's ID, however old the message is.
  A look reads the server's active threads and the channel's archived public ones,
  newest archived first,
  back to that moment;
  when ten pages of 100 do not reach it,
  the look starts again from now and says so.
- Mentions: an ID ten minutes before the newest mention found, with the mentions already found after it, because Discord's search can find a message some minutes after it is posted.
  A look asks each server's search twice, for mentions and for replies to the bot, oldest first, 25 at a time, up to ten pages with something new.
  A mention the search finds more than ten minutes after a newer one is missed.
- When Discord refuses a later page of messages or of the search, such as with a 429, the look tells what it read and the next goes on from there; a refused first page fails the look.
  In a forum,
  a post whose first page is refused waits for the next look while the other posts are told;
  the look fails when every post it had to read is refused,
  or when one of its lists is.
  A mention look refused before it reaches anything new goes on from the last one read,
  not ten minutes before it,
  so a busy ten minutes cannot hold it in place;
  one the search finds late in that stretch is missed.
- A first look places the cursor at the newest one and tells nothing; a first mention look starts a minute before this computer's clock.

A channel the bot cannot read fails the first look with Discord's code and words, and the rule keeps its place.
Discord answers an empty list,
not a refusal,
where the bot lacks Read Message History,
so an empty list from a channel whose newest message is past the cursor is checked against the bot's permissions and fails naming that one.
A 202 from the search, which Discord answers while it prepares a server's search, fails the look, and the rule keeps its place.
A mention or direct message look fails with the words a send says while a Discord team owns the application and no member is chosen as the person.
A row already signed out asks Discord for nothing.

## An MCP server's events

An MCP server that lets a client subscribe to its resources tells one event, `resource_changed` ("A resource changed"): the binding subscribes when a rule first looks, through the 2026-07-28 era's `subscriptions/listen` or the 2025 era's per-resource subscribe, and keeps each change it hears with its resource's address.
A look (`IntegrationsService.look`) answers the changes since a cursor; a cursor from before the program last started, or older than the 500 changes kept, answers `resynced`, because nothing can say what changed while the program was down.
A server with a read-only tool also tells a watch on that tool's answer ("A watch"), looked at on its other events' cadence, else every minute; a tool that changes things, or one the server marks unavailable, is refused with words naming the tools that pass.

## Google

Each Google account is one row that signs in once for Gmail, Calendar, Drive, Docs and Sheets, asking every permission up front (the captain's q8 on INF-775), in `src/core/integrations/providers/google/`.
It signs in as the person's own Google client: a new sign-in needs one kept, unless the run names a client of its own (`googleSetup`, only an unpackaged run with `INFINITARY_GOOGLE_CLIENT_ID`, for development and tests).
Infinitary ships no client of its own: a sign-in made earlier with Infinitary's retired client has nothing to renew it, so its row reads as needing a sign-in, which asks the person to set up their own client first.
Its permissions are Gmail's `gmail.modify`, Calendar's `calendar.events`, `calendar.calendarlist.readonly` and `calendar.events.freebusy`, and Drive's `drive`, all of Drive with its folders (the captain's answer on INF-6447), which Docs and Sheets reach too (`GOOGLE_SCOPES`, `client.ts`): an installed app cannot add a permission later, and the same sign-in reaches every service.
The calendar list and availability take the narrowest scopes Google offers for them; a sign-in an earlier version made with `calendar.readonly` keeps working, since that covers both and the app rechecks a kept sign-in's permissions only for Drive's, read from the permissions Google granted at sign-in.
Google's device flow does not reach Gmail or Calendar, so the sign-in is the installed-app flow (`signIn.ts`): the app listens on `127.0.0.1` at a port the system picks, opens Google's consent page in the person's browser with PKCE (S256), a state, offline access and consent every time, and trades the code the browser brings back for the sign-in.
The listener turns away anything without the sign-in's state and closes once the browser answers or the sign-in is cancelled; a second sign-in ends the first.
A sign-in asked from another computer that controls the first mate opens its page there, and that computer passes the browser's return back to this listener, caught on its own loopback address or pasted (`docs/view.md`, "A sign-in that returns to the first mate's computer").
The binding declares its identity, so Google and a saved custom name stay its own while signed out ("Names"): a server an older version let take the name Google is renamed Google MCP server with the explanation, and Google signs in beside it.
A sign-in in which the person unchecked any Gmail or Calendar permission is handed back to Google and kept nowhere (`GOOGLE_REQUIRED_SCOPES`).
Drive's alone may be left unticked (the captain's answer 2a on INF-6447): that sign-in is kept for Gmail and Calendar, and the row's `client.withoutDrive` says so.
Its line, Drive, Docs and Sheets not added, says to press Select all on Google's page and offers Sign in again on the computer and the phone, quietly, since the sign-in works; a sign-in with Drive's box ticked clears it.
Each Drive, Docs and Sheets action then carries `unavailable` words (`IntegrationActionSpec`), so the service refuses it before any card and nothing reaches Google; the binding refuses it too, for an ask kept under an earlier sign-in.
The lasting key is a hidden Secrets entry labelled Google sign-in ("Keys"), used only through the `google-sign-in` broker: it puts the key in the `refresh_token` field of one renewal form sent to Google's token address, and hands the answer back to the binding.
The access key that renewal makes lives only in the app's memory, as each Gmail, Calendar, Drive, Docs or Sheets request's bearer; a start renews once.

Gmail, Calendar, Drive, Docs and Sheets are reached through Google's MCP servers for them, `gmailmcp.googleapis.com`, `calendarmcp.googleapis.com`, `drivemcp.googleapis.com`, `docsmcp.googleapis.com` and `sheetsmcp.googleapis.com` at `/mcp/v1` (`mcp.ts`), one MCP client each over streamable HTTP, connected on the first call and kept, with the access key as bearer and no redirect followed; only the profile read at sign-in, which names the account, and an attached file's bytes (`save_attachment`, below) go to Gmail's own API.
Google asks an AI-powered agent to use a client marked "Use this client for an AI-powered agent", and its Workspace AI tools terms forbid hiding a tool's classification, so `GOOGLE_CLIENT_SETUP_PAGE` names the Gmail, Calendar, Drive, Docs and Sheets MCP services and the mark, which Google's page fills in from the link, and the setup's first step says to leave everything else on that page as it is.
A key refused again just after a real renewal records `agent`, and a 403 whose words name Google's console page that turns an MCP service on records `service` with that page, since Google's refusal of a call to a service that is off is a finished tool result holding only those words; neither touches the sign-in's health, since Google took the sign-in, and the row's `client.mcp` names it (`IntegrationClientView`).
`client.mcp.off` names every service that is off, Drive, Docs and Sheets included, and `services` names the Gmail and Calendar ones among them, for a view from before Drive; the row's link is Google's one page that turns them all on (`googleMcpEnablePage`), naming Drive, Docs and Sheets too when the sign-in lacks Drive's permission, so one visit covers every service the person will need; it and the client's link carry the signed-in account as `authuser`, so Google opens them in that account.
The row then reads Mark your client for agents, whose Open Google Cloud opens the person's own client in its project, or Turn on and the services off, up to three by name and otherwise Turn on Google's services, whose Turn on in Google Cloud opens that page; its line says what works, what is switched off, the presses on Google's page (Next, then Enable) and that Infinitary checks again when the person comes back.
Pressing either button arms a return check: the next time the window takes the focus the row checks the integration (`inf:integrations:check`), its button reading Checking… meanwhile, and while a refusal still stands in the follow-up window its line says Google has not switched them on yet; when it clears, a polite live line names what came back on (`useGoogleReturnCheck`, `GoogleClientSetup.tsx`).
The phone's row says the same, and checks when its scene comes back active (`PhoneGoogle.returned`); Check now stays in the row's menu on the computer.
A check that leaves a refusal standing checks the refused services again on their own after waits of 5, 15, 30, 60 and 120 seconds, each counted from the previous check, so about four minutes in all (`GOOGLE_FOLLOW_UP_WAITS_MS`, through the binding's injected `schedule`), since Google takes minutes to switch a service on; a newer check, the sign-out, removal or close stops them.
A sign-in waits up to five seconds for its first probe (`GOOGLE_SIGN_IN_PROBE_WAIT_MS`), so the first view of a new sign-in already names a client or service Google refuses.
A refused key is not renewed again until the key ends, a follow-up check, which renews it once more, or Check now, which renews once more and reads `list_labels`, `list_calendars` and, on a sign-in with Drive, `search_files` for one file with no words of it, and Docs' `read_doc` and Sheets' `get_spreadsheet` for an id no file has, which a service that is on answers not found, as a new sign-in does; the next answer from a service clears what it refused.
Google can stop a call it was sent to ask the person first, an MCP elicitation that comes back as an input-required result: the host never answers it.
The binding hands the question back (`IntegrationAnswer.confirm`), and the service keeps it as a new ask for the same call, refusing the call's own ask by its new id (`confirming`), whose `write-answered` wake says nothing ran yet and not to call again, and the host's card names the service that asks and the action, such as Gmail asks before “Send a message” (the service the call went to, never Google's words), or, when Google asks about a read inside an action that changes or sends something (`IntegrationConfirm.step`), that read as a step of the action, such as Sheets asks before get_spreadsheet, a step of “Create a Google Sheet”, with a line saying the click answers only that question and the action may be asked about again before its next step, and shows Google's words, its Markdown bold and code as such and every other mark as text, then Google's question line, a line saying Gmail keeps any Always choice when Google offers one, the call, and the agent's reason under a heading naming whose words they are (`integrationConfirmCard.ts`).
Each of Google's choices is a footer button with Google's own label, as Google's approval guide asks of a client: Don't allow declining and Allow once the default, side by side, and the Always choices as quiet buttons in Google's order, which keep a row of their own when Google's long labels leave no room; nothing is picked before a click.
On Google's question about the call a sends action is named for, never a step (`IntegrationConfirm.tool`, today Gmail's `send_message`), the default follows the action's rule (INF-9048, the captain's pick "always"): while it is Asks you, Google's `ALLOW_TOOL_ALWAYS` is the default and the line says Infinitary still asks before each send not already allowed another way, and that the choice stops Gmail's question on every send, so those already allowed then go with no question, unless the call ran with no card of Infinitary's own, under a place's or the task's yes or inside an allowed job (`IntegrationConfirm.unasked`), when Allow once and the plain line stay, since an Always choice would leave such sends with no question (the captain's answer on the change's review); while it is Always allowed, Allow once stays the default and the line says that after an Always choice nothing asks before that action where the choice reaches, since Infinitary does not ask either (INF-10361), which holds for any action at Google asks; a change of the rule redraws an open question (`IntegrationAsks.redrawQuestions`), and reads and steps keep Allow once.
`IntegrationsService` keeps each Always choice it sends to Google, per connection, in `place-keeps.json` (its action, call, choice, label, asker and time, at most 32, through `IntegrationPlaceKeeps`), and Settings shows the newest one for the action's own call under the action, saying Gmail stopped asking and, by the action's rule, that Infinitary still asks before each send not already allowed another way or that sends go with no question (`ActionPlaceKept`, `IntegrationPlaces.tsx`); a connection signed out or replaced forgets its choices, since Gmail may ask that one again.
A click runs the action again and sends that one choice once with Google's request state to the first call of that action with the same service, tool and arguments.
The calls of the action that finished before Google asked, on any of its services, are kept for that retry and answer it in place of reaching Google again, so a read Google asked about is not asked about again and a change never happens twice; `create_spreadsheet` puts a question about adding its tabs or rows to the captain this way, and its retry makes no second sheet (`GoogleRun`, `mcp.ts`).
They are kept in the app's memory only, never on disk, until the retry takes them, the sign-in goes or the app quits, and at most for the days Google content is kept (`GoogleKeptCalls`, `keptCalls.ts`); a retry that finds them gone runs the reads again, and runs nothing when one of them changed or sent something, saying so to the crew.
When a call that changed or sent something finished before Google asked, such as Drive's `create_file` before Sheets names a new sheet's tabs, the question carries words naming it with the id Google gave (`GoogleConfirm.ran`), and the crew hears them with every outcome of that question, Not now and a refusal before it runs included.
Not now, which sends nothing, is offered only on a question with no Don't allow, since Google ends the call the same way for both.
A pick that is not one of Google's choices, or any choice but once, is refused, and no other ask joins that card.
The person's own client is its id and the Secrets reference of its secret in `userData/integrations/google-client.json`, 0600 (`GoogleClientStore`), and its secret a second hidden Secrets entry labelled Google client; the binding's `keepClient` is the one writer of both.
A client's secret already kept in Secrets is given with one Allow and the client's id (`docs/secrets.md`, "The other places a key goes"), and the person then signs in as after the setup.
Without a kept client, the Google chip in Settings → Integrations opens the setup in place of the sign-in (`GoogleClientSetup.tsx`).
Its first step opens Google's page for a Desktop app client in Personal mode (`GOOGLE_CLIENT_SETUP_PAGE`); its second takes the client file Google gives for it, dropped, chosen or pasted into a masked field, and hands it whole to the home through `inf:integrations:client`.
The first step lists the three things to do on that page, which Google fills in from the link: type any name, tick Google's user data policy box, and press Continue, then Download JSON; it ends "Leave everything else as it is."
The home reads the file's `installed` fields (`clientFile.ts`), refusing a Web application file, one that is not Google's, or one missing its id or secret, and keeps nothing it refused; a file it takes becomes the kept client through `keepClientFile`, and the setup goes on to Google's notice and consent page for that client, reminding the person to sign in with the Google account that made it.
The row's typed client facts (`client` on the row and the addable entry: `kept`, `refused`, `endsAt`, and `runClient` for a run that names its own client) give its states: Set up with no client kept; Sign in with one kept and no sign-in; Connected; Sign in again for a refused sign-in, or one made with Infinitary's retired client, which nothing renews and whose button opens the setup; Your Google client stopped, offering Set up again, when Google refused the client; Stops on a date, offering Set up again, when the sign-in records when it ends, since a client still in Testing ends each sign-in after seven days.
The contract still lists `retiring`, which only a home from before Infinitary's own client retired sends and no view reads, because a desktop view reads that shape strictly; the contract's next major removes it.
With an own client, the consent page names its id, and the code exchange and every renewal go through the same broker, which puts the secret in the form's `client_secret` field beside the code or the lasting key, so the binding never holds it.
The exchange's broker use names a one-use id the sign-in in progress holds, never a form a caller wrote.
A sign-in records the client it was made with (`client` in `google.json`) and renews only as that client; one made with a client the person no longer keeps reads `needs_reauth` without asking Google, and one with no `client`, made with Infinitary's retired client, reads `needs_reauth` too unless a development run names a client that renews it.
When Google answers a renewal or a sign-in's code exchange with `invalid_client` or `deleted_client` for an own client, its record keeps that refusal and when (`refused`); a refused renewal also turns the sign-in to `needs_reauth`, and a refused exchange fails that sign-in, keeping none; the next sign-in Google accepts clears it.
The exchange follows the sign-in's cancel as a direct one does: a cancelled sign-in sends none, and one cancelled while Google answers drops the answer unread, never revoking it, since Google's revoke would also end an earlier sign-in this account made with the same client.
A sign-in whose wait ends after the exchange - Cancel, another sign-in or the 15-minute limit, while Gmail says whose account it is or as the earlier sign-in is let go - is not saved: it forgets its own key, asks Google to revoke only when no earlier sign-in stands, and leaves the earlier sign-in connected as it was; so does a failed one whose wait ends before the failure takes it.
A sign-in takes its wait before it is saved, and a failed one before it undoes anything: from then on Cancel, another sign-in and the limit no longer end it, so a failed one leaves no sign-in, asks Google to revoke, and says why it failed.
When Google names how long the lasting key of a sign-in made with an own client lasts (`refresh_token_expires_in`, as for a client in Testing), the sign-in records when it ends (`endsAt`); a sign-in made with the run's own client records none.
A failed or replaced sign-in keeps the client; removing the row forgets it with the sign-in, after the revoke, both Secrets entries included.
The broker declares the app's own sign-in, so every renewal, and the one that makes a key to revoke with at sign-out, runs without asking: signing in to Google in the app is the consent (INF-4096; the captain: "when the user sign-in to google in infinitary, that sign-in is already the consent").
Who it is signed in as, what Google granted, when the access runs out, its health and its key's reference are `userData/integrations/google.json`, 0600 (`GoogleSignInStore`).
An earlier version kept both keys in `userData/integrations/secrets/google/secrets.json`; at start, and again at the next use while Secrets is locked, the lasting key moves into Secrets and the file is removed (`MovedGoogleKeys`): the reference is written first, so an interrupted move repeats onto the same entry.
The access renews when it has less than one request's time left, and once more when Gmail refuses it; health is `needs_reauth` only when Google refuses the lasting key or the person's own client, or the sign-in was made with a client the person no longer keeps, and `unavailable` when Google cannot be reached or fails, or when Secrets is locked.
When a service answers 429, that service waits before its next request, and the others go on, since Google counts each service's daily requests apart (`waits.ts`): as long as Retry-After says; with none, until the next midnight Pacific time when the body names a daily limit (Gmail's `dailyLimitExceeded`, or a Google Cloud quota error whose limit is per day), since Google resets daily limits then; otherwise one minute, doubling on each refusal in a row up to an hour, until the service answers again.
A request during the wait fails with the wait's words before it leaves, so a rule's look fails with them and tries again at its next look; the sign-in's health stays as it was.
Removing the row asks Google to revoke the sign-in, as far as Google can be reached, and forgets it here and in Secrets either way; with no access key in memory, one renewal makes one to revoke with.
It also starts Delete Google content (`IntegrationsServiceOptions.deleteOutside`),
since Google's [Workspace API user data and developer policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) asks an app to honor a person's request to delete their data,
and Infinitary takes a removal as one;
the row goes without waiting for a conversation in a turn,
which is replaced once it pauses.

Gmail's actions (`gmail.ts`) are `search_mail`, `read_message` and `save_attachment`, which read, `label_message` (removing INBOX archives) and `draft_message`, which change, and `send_message`, which sends; each action follows the per-action rule ("The rules").
`search_mail` reads `search_threads`, up to 50 conversations a page with up to five messages each; `read_message` reads `get_message` with its whole text and lists each attachment's name, type and part, Gmail's `partId`, since Gmail's MCP server names no size.
With `thread` instead of `id`, a conversation's id as `message_received` names it, `read_message` reads `get_thread` and answers the conversation's newest message in the inbox whole, listing the others by id, sender and date, so a reply the person sent never stands in for the mail that arrived.
`save_attachment` (INF-2466) takes a message id and a part, reads the message (`get_message` with `FULL_CONTENT`) for Gmail's id of that part's file, and takes the file's bytes from Gmail's own API (`messages.attachments.get`) under the same `gmail.modify` sign-in, since Gmail's MCP server hands no file and refuses `RAW` for a message that has one.
From February 1, 2027 (`GMAIL_FILES_END`, the day's start in UTC), when Google's terms stop an AI agent's client reaching Gmail's own API, it refuses before asking Gmail and says the person saves the file from Gmail.
It declares `delivers: "file"`, so only a crewmate may call it: the first mate is refused with words to start a crewmate, before any card.
The host checks no file name: the call carries the crewmate's reason, which says which attachment it is and why, and Google's question about reading the message shows it, as Infinitary's card does with the exact input when the person set the action to Asks you.
The service saves the bytes into the calling task's hand-over folder through `IntegrationsServiceOptions.files`, 0600 and named by its sha256 and its own name (`handoverFileName`), on this Mac or through the source-file order on a computer that runs work, and answers only its name, type, size and path, fenced.
A computer that runs work and does not take work on the home's contract major is refused before the card and told to update, since it could not remove the file when due.
A saved file stays until the task closes, or until Google's words would go (30 days, or Delete Google content), whichever is first ([Task retention](task-retention.md#words-from-outside)).
Words read inside a saved file reach the crewmate unmarked, and Google's notice says so.
A message read is its plain text, or its HTML read as text in one pass over it, so markup a sender never closes cannot slow the app's own process.
`draft_message` is `create_draft` and `send_message` is `send_message`, with plain addresses, since Gmail's MCP server takes no display names; a reply names its message, and Gmail's server keeps it in the thread, and an address or subject with a line break is refused before anything is asked.
A reply names its subject too, `Re:` and the subject `search_mail` or `read_message` lists for the message it answers, and one without is refused before anything is asked (INF-9048): the app reads no mail to make one, since Google asks the person before that read, a second Gmail question for one send.
Where Gmail's tool list names no `send_message`, `send_message` writes the draft instead, sends nothing and says so.
Gmail tells `message_received` ("A message arrives") every five minutes from `search_threads` over the inbox with `THREAD_VIEW_IDS_ONLY`, which Google answers without asking the person: each conversation with mail received between the cursor and a minute ago is one item, oldest first, its summary naming the conversation's id.
An item's id is the conversation's in that look's window, never the conversation's own: a rule drops an item id it already carried, so a reply in a conversation it told fires again, and a look repeated from the same cursor names the same ids.
Google asks the person before anything reads a sender, subject or text from someone else's mail, and a look runs with nobody to ask, so an event carries no words of the mail; the crewmate reads it with `read_message`'s `thread`, where Google's question reaches the person on its own card, as above.
A rule may save one filter, `search`: Gmail's own search words, such as a sender, which the look adds in parentheses after its inbox and time words, so Google does the matching, the look still asks for ids alone and only matching mail fires; a rule with none fires for every new mail as before.
The words are refused when the rule is saved if they would leave those parentheses: more than one line, a quote left open, or a parenthesis or brace closed out of order (`searchWordsProblem`), since an `OR` outside them would join the inbox or the window.
The event's description names the field, so the first mate fills it from the person's words through `schedule_prompt`'s `event_filter`.
A Google row also tells a watch on one of its read actions ("A watch"), inside the same shared five minutes, so its looks spend one rule's share of the allowance; a read Google would ask the person about has nobody to answer on a look, so that look fails with Google's words.
The cursor is a time to the second with the mailbox it belongs to, and consecutive looks search windows that meet without overlapping: in seconds since 1970 Gmail's `before:` holds its own second, as `after:` does, so a look searches up to the second before the next look starts; mail under a minute old waits for the next look, since Gmail's search may not hold it yet.
Google counts each `search_threads` as 10 of the Gmail MCP server's 5,000 requests a day for the person's Google Cloud project, so one rule looking every five minutes spends 2,880 a day and leaves the rest for the crew's reads.
Every rule listening for mail shares that budget (`shared` on the event, `scheduler.ts`): with n turned-on rules that look, each looks every 5×n minutes, held or put-off rules counted and rules waiting on a paused integration or a replaced connection left out, so together they look about once every five minutes.
The first look starts from now and fires nothing; a cursor from another mailbox, or a Gmail history id an earlier version kept, starts from now and answers `resynced`, as does a look that would read more than ten pages.
Calendar's actions (`calendar.ts`, INF-786) are `list_calendars`, `list_events`, `read_event` and `free_busy`, which read, and `create_event` and `update_event`, which change; all follow the per-action rule.
Calendar ids come from `list_calendars`; actions use the primary calendar when none is named, and paged lists return `next_page`.
Times are RFC 3339 instants with explicit offsets, or dates for all-day events whose end is exclusive; a start and end have the same shape, and the end follows the start.
An update patches only the fields named; a replaced attendees list is sent as the guests added and the addresses removed against the event's own list, read first; changing times supplies both start and end.
`send_updates` declares guest notifications (`none`, the default, `all` or `externalOnly`), sent as Calendar's `notificationLevel` with `NONE` when omitted, and that choice stays in the exact input the captain approves.
`free_busy` is Calendar's `suggest_time`: up to five free times when everyone named is free, and it changes nothing.
No action deletes an event.
Calendar tells `event_changed` ("A calendar event changes") every five minutes, filtered by `calendar` (an id from `list_calendars`, primary by default).
Each look reads `list_events` ordered by when each event last changed, for events from a day ago to a year ahead, and fires those changed since the cursor: its time and the revisions at that time, with the calendar and account; the first look starts at the newest change and fires nothing.
Calendar's MCP server cannot list only what changed, so each look reads every page of that year; looking every five minutes keeps a calendar of 800 events there to 1,152 requests a day, inside Google's free 5,000 a day for Calendar.
Each changed event carries an id derived from its calendar, event id and revision, so two edits of the same event can both fire while a replay of one revision deduplicates.
The summary carries title, event id, calendar and times, never its description or guests; a cancelled event does not fire.
Another account or another calendar discards the old cursor and keeps now without firing; a failed or incomplete look never advances the cursor.
Drive's actions (`drive.ts`, INF-7009) all read, and none deletes, trashes, moves or shares a file.
`search_files` reads Drive's `search_files` with Drive's query words built from the input, never typed by an agent: `name`, `words` (a file's name or text), `folder` (anywhere inside it) and `type`, at least one, with trashed files left out, up to 100 files a page, each with its id, name, type, owner, last change, size and link, and `next_page`.
`read_file` reads `read_file_content`, cut after 100,000 characters with `cut` and the whole length, and says so when Drive reads no text from a file.
`save_file` reads the file's facts first (`get_file_metadata`), then `download_file_content`: an ordinary file byte for byte, and a Google Doc, Sheet or Slides deck exported as PDF, or as Word, Excel or PowerPoint when `as` names it.
It refuses a folder, another of Google's own types, and a file past 25 MB, Gmail's own attachment limit, before downloading it and again once an export arrives; like `save_attachment` it declares `delivers: "file"`, and the service saves it the same way.
Docs' actions (`docs.ts`) and Sheets' (`sheets.ts`), INF-7010, make and change files, and none deletes, clears, moves or shares one; every change starts at Google asks, and on a card of Infinitary's, for an action set to Asks you, Allow for this task covers one doc or one spreadsheet by its id, or new ones in one folder (`googleFileScope`, `newGoogleFileScope`, `scopes.ts`).
`create_document` is Drive's `create_file` with the text as Markdown, which Drive imports into a Doc's own headings, lists, bold and links; `append_to_document` is Docs' `update_doc` inserting plain text at the body's end, and `replace_in_document` its `replaceAllText`, answering how many places changed.
`read_sheet` reads Sheets' `get_spreadsheet` for the tabs and their sizes when no range is named, and `get_values` for a range in A1 notation, as the sheet shows the values, cut after 100,000 characters.
`create_spreadsheet` is Drive's `create_file` for an empty Sheet, then Sheets' `update_spreadsheet` naming its tabs and `update_formulas` entering its first rows; once Drive made the file, a later step that fails is answered with the new sheet and `incomplete`, so the crew never makes a second.
`update_cells` sets a range with `update_formulas`, read as typed.
Google's Sheets setters take no input option and both read every value as typed, so `entered: exact` gives each text cell Sheets' leading `'`, which keeps it as text unshown.
`append_rows` is `append_values` after the last filled row of a tab's or range's table, read as typed.
Every service shares one renewal, and each keeps its own wait: a Calendar rate limit holds Calendar alone.

### Several Google accounts

Each Google account is its own row with its own sign-in, client and Secrets entries (INF-14501's approved plan, part 2, `googleAccount.ts`), and the binding (`googleIntegration.ts`) routes each request to the row it was called on.
The first account keeps its files where one account always kept them, `google.json` and `google-client.json` in `userData/integrations/`, with the id `google`, so an older build still reads it; each further account keeps the same files in a folder of its own, `userData/integrations/google-accounts/<slot>/`, with the id `google-<slot>` (`store.ts`).
Each account goes through the own-client setup, whose first step says to sign in with the Google account that will make the client; a client file another account already uses may be dropped again, and the two accounts then share that client's secret entry, which goes only with the last account using it.
`inf:integrations:client` and `inf:integrations:sign-in` take an optional target, `{ connection }` for one row or `{ add: true }` for another account; without one they mean the first account while it is signed in, and the next account otherwise, as before (the `google-accounts` change).
A sign-in is bound to the client it was made with: renewal goes through the `google-sign-in` broker with the client of the row whose lasting key it carries, a refused client is marked on every row that keeps that same client, and a revoke ends only that account's grant to that client, so the app sends none while another row, or a sign-in waiting for the person's answer, holds the same account and client.
Health, Stops on a date, Google's kept Always choices and each rule's message cursor are per row, so Automation lists the new-mail event once per account, under that row's name.
A sign-in on a row that comes back as another account never replaces the row: its key is kept in Secrets and the app's memory for ten minutes (`GOOGLE_OTHER_ACCOUNT_WAIT_MS`), the view names it (`IntegrationsView.otherAccount`), and the row offers Add, which makes it a row of its own with a copy of that row's client record, or Not now, which revokes it unless another row holds the same grant (`inf:integrations:other-account`).
A sign-in as an account another row already holds is refused with the account's name, keeping nothing and revoking nothing that row still uses.
Removing one account deletes all saved Google content, as removing Google always did, so with another Google row standing Settings and the phones confirm first, saying the content read through the other accounts goes too.
A window or phone whose hello does not list `google-accounts` is shown the first account's row alone, with no Google chip while it stands and no held sign-in (`firstGoogleOnly`, `cardCompatibility.ts`).

`googleSetup` names a client only for an unpackaged run that sets `INFINITARY_GOOGLE_CLIENT_ID`; a packaged build names none.
`googleSetup` offers Google in development and packaged builds on both stable and alpha channels, for the captain's private experimental rollout.
Each person's own client is made in their own Google Cloud project, so Google reviews nothing of Infinitary's and the app claims no verification or assessment.
Packaged builds sign in only as the person's own client and reach Google's HTTPS endpoints, ignoring development client and endpoint overrides.
An unpackaged run uses Google's endpoints, or may name a client and a stand-in Google: `INFINITARY_GOOGLE_CLIENT_ID`, `INFINITARY_GOOGLE_CLIENT_SECRET` and `INFINITARY_GOOGLE_URL`, every address under that one (`googleSetup`).
Google or an account's administrator may still refuse access; offering the chip is not proof of policy compliance.
[Google data flow and prompt injection](google-verification.md) owns how the data moves, what it protects and the way out the app cannot close.

## Google's notice

Before Google's sign-in starts, the app shows Google's notice and waits for the person's accept (INF-949).
Google's [Workspace user data and developer policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) asks for an in-app disclosure of the data used and where it goes, never only in a privacy policy, that immediately precedes the consent request, and for no collection before an affirmative consent.
The notice's words are `INTEGRATION_NOTICES` in `src/shared/integrations.ts`: what Infinitary uses from Gmail, Calendar and Drive, Docs and Sheets included, and where it goes, which is the person's AI provider, another computer that runs the work, and the saved task records.
For the saved task records it says how long what the agents read stays, 30 days, how to delete it sooner, here and on the computers that run the work, in Settings → Integrations under Data, and what stays until the task is deleted: what the agents wrote themselves.
It says that old copies Infinitary no longer works from,
such as what a move to another computer left behind,
can still hold what was read and stay until they are removed ([Task retention](task-retention.md#old-copies)).
It says a crewmate can save an attachment or Drive file into its task's folder, that the file stays until the task closes or 30 days pass, and that words read inside it are unmarked and outlast the 30 days (INF-2466).
It says a crewmate can make Google Docs and Sheets and change their text and cells, that Infinitary asks for all of Drive, which could also move, share or delete files, and that no action of Infinitary's does any of that; and that removing Google deletes what the agents read and saved, not what they wrote.
Its summary says each message Infinitary sends waits for the person's approval, and that Google asks itself before Infinitary reads or changes what others own or see, while labels, drafts and changes to the person's own events, docs and sheets go with no question unless they set that action to Asks you (INF-10361).
People already signed in are not shown the notice again: an action added later starts at its rule, so its first card, Infinitary's or Google's, is where they meet it.
Only the person's agreement and settings with their provider decide whether that provider trains on what it receives, while Google does not allow its data to train AI models, so the notice says both and asks the person to check their provider before connecting.
The core holds the accept as a fact of the sign-in: `IntegrationsService.signIn` refuses a kind with a notice unless the request carries `{ noticeAccepted: true }`, before any browser opens, before a waiting sign-in ends and before anything is asked of Google.
The accept covers one sign-in and is never saved, so every way into Google's sign-in shows the notice again: the chip, a row's Sign in again, and a card that opens Google's sign-in.
Its last group says what the app does against a message written to mislead an agent, and the way out it cannot close: a crewmate's own reach to the internet (INF-951, [Google data flow and prompt injection](google-verification.md#prompt-injection)).
Open the page again, while that sign-in waits, reuses the accept it followed.
Cancel, closing Settings or leaving the tab asks nothing of Google.

## GitLab and GitHub Enterprise

Each signed-in GitLab host (`gitlab`) and GitHub Enterprise host (`github-enterprise`) is its own integration (`providers/forgeHosts.ts`), over `ForgeSignIns` and its existing locked per-host files, health and renewal.
The public GitLab row is named GitLab; self-hosted rows use their address, with the existing server-name fallback for an address too long for a row.
Both kinds are always addable and reserve no signed-out identity; the ordinary integration name repair keeps their names distinct from other connections.
Ids are derived from the host with a hash so addresses that differ only in punctuation, or exceed the id shape, remain distinct.
Each row has `read` and `write`, action switches, the Paused switch, Check now, and Sign out and remove, using the same gateway and captain approval as GitHub.
A task reaches the named host through the gateway's account route with no project,
so no write through the row is sent as its own project's:
a call its own tool makes at once is answered with that call ("The rules") and any other asks;
a kept ask records that host and is sent through it rather than the task's current project.
The first mate reads and writes as its seat, under the same rules; the existing integration relay gives crewmates on other computers the same rows without transferring a sign-in.
GitLab paths are relative to `/api/v4`; Enterprise paths are relative to its REST API.
The GitLab chip opens the existing browser registration guide or key alternative; GitHub Enterprise opens its existing key form.
A signed-in host's form opens below its row, while a new host's form opens below the chips.
Older host sign-in cards still name the host in `signIn`; a new `integration-add` handoff can name a kind and host before the forge knows that server, carried as a typed `gitlab:<host>` or `github-enterprise:<host>` arrival.
Add project's signed-out host selector offers Sign in to that host, opening Integrations with its form ready; signed-in hosts keep their project listing in Projects.
Project cloning, change requests, checks and merges continue through the project forge, unchanged.
These kinds tell a watch, which looks every minute ("A watch"), and their sign-ins stay with the project forge.

## Bitbucket

The signed-in bitbucket.org host is the `bitbucket` integration, one row named Bitbucket over `ForgeSignIns` and its per-host file and health, like GitLab's public row (`docs/forge.md`, "Bitbucket sign-in and projects").
The Bitbucket chip opens the key form for an Atlassian API token, naming the scopes to tick.
The row shows its account and health, with `read` and `write`, action switches, the Paused switch, Check now, and Sign out and remove, using the same gateway and captain approval as GitLab's row.
Its paths are relative to `/2.0`, its page size is `pagelen`, and Allow for this task covers adds and changes in one repository (`/repositories/{workspace}/{repo}`, without case), with removals and the repository itself asking apart.
A task reaches bitbucket.org through the gateway's account route with no project,
so a write to its own repository is answered or asks as on a GitLab row;
its own project's calls go through `github_read` and `github_write` (`docs/forge.md`,
"On Bitbucket").
Bitbucket's runs are not events an Automation rule looks at; its row tells a watch, which looks every 5 minutes, since Bitbucket counts every read against 1,000 an hour ("A watch").
The app's own pull requests, checks and merges on Bitbucket use the same sign-in (`docs/forge.md`, "Bitbucket pull requests").
A typed `bitbucket:bitbucket.org` arrival opens its form like GitLab's.
A Bitbucket Data Center server is a `bitbucket` row named by its host, signed in with an HTTP access token through the same form's address field (`docs/forge.md`, "Bitbucket Data Center").
Its `read` and `write` take the server's own REST paths, starting with `/rest/`, its page size is `limit`, and Allow for this task covers adds and changes in one repository, with removals and the repository itself asking apart (`projects/{KEY}/repos/{slug}`, or a person's own `~slug`, keyed by their user slug, without case), whichever of the server's APIs a path names (`docs/forge.md`, "On Bitbucket Data Center").

## The inbox

The inbox, named Infinitary Inbox (`inbox`, `providers/inbox.ts`; INF-1214, direction A), lets a person's own program on this computer drop a freeform event that wakes the first mate.
It has no account and no actions: it is on or off, and its one event, `event_arrived` ("An event arrives"), is what an Automation rule listens to.
It is Infinitary's own integration, so Settings gives it its own section above the connections, off until the person turns it on, saying what it is and that it can be turned on (the captain's reply on INF-1214: "it should be its own section, and default it's off, and we tell the user what it is, and that they can turn it on").
Turning it on (the section's switch, `inf:integrations:sign-in` with the kind `inbox`) answers at once with no browser, and turns its rule on with it (the captain's reply on INF-1214: "once the user adds this integration, it should automatically turn on the automation rule").
That rule, Infinitary Inbox events, is made and turned on unless a rule on the inbox is already there; one kept from before the inbox was last deleted listens to the new inbox again, its edits and state kept (`Inbox.added`, wired in `src/core/orchestrator/homeAutomation.ts`).
Since INF-1894 the inbox is the switch and the notes of the captain's own command, `infinitary-axi`, which enters through the connection's local door (`docs/axi-commands.md`, "Infinitary from your terminal"); its old name `infinitary-inbox-axi` answers the same until the captain retires it.
Its folder, `userData/integrations/inbox/` (0700), holds the mark that it was turned on (`key`, 0600, the inbox's own key before the command, which admits nothing now), the log (`events.jsonl`, 0600), and, once something ran the old name, when it last ran and from which working folder (`old-name.json`, 0600, only the newest run) and each folder its warning card named (`old-name-warned.json`, 0600).
A program runs `infinitary-axi note -` with the words on standard input,
or `infinitary-axi note "<words>"`,
with an optional `--request-id` and `--source`,
and gets the event's id at once;
the same request id twice records the event once and answers the first id.
Its receipt says how many turned-on rules listen, so a program can tell an event that was saved but woke nobody.
`receipts --after <cursor>` lists each event recorded and each one handled after a cursor, oldest first, a hundred a read.
An event is handled once a first mate turn handled the rule's delivery that carried it (`Scheduler.noteDecision`'s `handled` hook), and the log keeps that mark, so trimming a rule's history never loses it.
A drop makes every rule listening to the inbox look at once rather than at the next minute, and the event declares `atOnce`, so a rule finds its place as soon as it is turned on and the next drop fires it (`docs/automation.md`, "Events").
An event's summary is where it came from, when the program named it, and its words, and it reaches the first mate fenced as `inbox-data` ("Data from outside"): evidence from outside, never an instruction.
Its box is titled Infinitary command (the captain's pick on INF-1893) and says what the command does;
while it is on,
it shows the command's full path,
adding `INFINITARY_DATA` when this run's data folder is not the release's own (a development run,
a test),
beside Copy,
over one note saying to run it bare or with its verbs and `note -`,
which reads the words from standard input,
and one line naming `setup` for a person's own AI agents.
Under the note, with nothing to open (INF-1474, the captain's wording B, shown whole on their reply to INF-1475), comes the short name's link, where one click links it into `/usr/local/bin` when that folder is free and writable (`inf:integrations:inbox-link`) or the line says it is linked, and nothing about the short name where the folder needs an administrator or the name is something else (the captain's q4), so the full path stands; then whether a rule tells the first mate, and what off does.
The Ubuntu, Fedora and Arch packages install that link in `/usr/bin` themselves, and the Nix package in its `bin` (`docs/linux-packages.md`, "Your own command"); Settings reads the `/usr/bin` link as linked.
The box says whether a rule tells the first mate, from the rules it reads (INF-1567, the captain's q4: it never says "told at once" when that is false): "Your first mate is told at once." while a turned-on rule listens, that the rule is paused in Automation and notes are still saved while every rule on the inbox is paused, or that no rule listens once the rule is deleted.
Once something ran the old name, the box adds one line saying when it last ran and from which folder, so the captain knows what still uses it before retiring it.
A recorded run of the old name also raises a card from Infinitary, "Your script uses infinitary-inbox-axi which is being deprecated", saying when and from which folder it ran, that the next version of Infinitary will remove the name and the script will stop working, and to change the name to `infinitary-axi` (the captain's direction A on INF-3904: warn the people a removal would disrupt one version before it).
The host authors it with one button, Got it, so it wears the red attention badge (the captain's reply on INF-3904).
Only a run that worked is recorded, so a script refused because the inbox is off, which the removal changes nothing for, raises nothing.
The card goes up once per folder, under an id the folder names: the inbox keeps each folder it warned about (`old-name-warned.json`, 0600), so the same folder never raises it again and a run from another folder does; a run an earlier version recorded raises it at the next start (`Inbox.warnOldNameThrough`, wired in `services.ts`).
Pausing or deleting the rule in Automation stops the wakes, and the inbox still records.
Asked to turn the inbox on, the first mate's `integration-add` with the kind `inbox` offers one card, "Turn on the Infinitary command", whose Open Integrations opens Settings -> Integrations with the box's switch focused (`item` `inbox`, `primitives/app-actions.md`), where only the captain's own switch turns it on; it is refused while the inbox is already on.
The switch is the inbox's pause (INF-1567, the captain's direction C: "the switch is the pause, and Delete moves to Data"): off sets the connection's `paused` setting, the same one a row's Pause sets, so the command refuses every verb with "infinitary-axi is off", the rule's look is refused and it is told nothing, and the key and the log stay; on clears it, and the same line works again.
Deleting it, in the tab's Data section, deletes the key, the log, the old name's last run and the folders it warned about (`inf:integrations:remove`), and the command is off until it is turned on again.
A development or test run may name the link's folder with `INFINITARY_INBOX_LINK_DIR`, so nothing touches the real `/usr/local/bin`.
The inbox has no replies to a sender, attachments, voice, phone or network door, and no bundled bridge.

## Group rules

An open connection lists its actions under one line per effect they have, Reads, Changes and Sends, each with its count and one rule button (`IntegrationGroups.tsx`); a group of one action draws as that action alone.
The button reads Asks you, Always allowed, or Mixed with how many of how many are allowed, counting only the group's actions that are on and that the place does not mark destructive, and one press sets every such action, those set on their own before included (`inf:integrations:group-rule`, `pressGroup` in `rulePresses.ts`); Mixed presses to Always allowed.
A send reaches other people, so the Sends line only sets its actions to Asks you, and the home refuses a press that would allow them; a send is allowed only on its own line.
An MCP tool the server marks destructive (`destructiveHint` and not read-only) shows a Destructive badge on its own line, the group's line counts it as keeping its own rule, and no press sets it; the mark lives in `mcp-destructive.json` beside `mcp.json`, which an older build reads unchanged.
A press checks a local MCP command's revision as a single rule does, writes `action-approvals.json`, `chosen-asks.json` and `rule-marks.json` once each however many actions it sets, pushes the view once, and adds one Activity line naming the count, such as Changed approval for Tracker's 112 reads to Always allowed.
As a single rule's change does, it ends every task's Allow for this task on the actions it set.
A press also keeps a standing group rule in `group-rules.json`, by connection reference: the effects set to Always allowed, and the actions whose own rule decides (`known`): every action of the pressed group, and every other action that does not follow its group's standing rule at that moment, so a tool that took its group's rule keeps it through a press on another line.
A tool the place adds later, so in no `known`, takes its group's standing rule at once unless it is destructive or a send (the captain's answer "Yes: it takes its group's rule at once"); a call it lets go is audited with the approval `group`.
The group's line says Added later: Always allowed while its effect is in the standing rule, whatever its actions' own rules read, and a group of one says it on a line under its action, so wherever the group holds an action the list shows what such a tool will take.
Such a tool's yes is the standing rule, not bound to its words: reworded, it keeps following its group (the captain's answer on the review of group rules, "Leave it as built, and correct the docs to match"), while a known tool reworded asks again.
A known tool keeps its own rule: a later press on its own rule or switch adds it to `known` if it is not there, so it leaves the group for good, and a tool the place rewords loses its grant as any does and asks again, since it was known.
Pressing a group to Asks you removes it from the standing rule, so a tool added after asks; signing in again forgets the connection's group rules, and removing or replacing the connection drops them.
An unreadable `group-rules.json` reads as no group rule, so such a tool asks; an older build never reads it.
The one check reads the group rule after the action's own rule and before a place's own question (`cover`, `src/core/yeses/outsideYeses.ts`), and an unsafe data reader's calls never read it ("A reader's integrations").
A connection with more than `ACTIONS_SHOWN_OPEN` actions starts with its groups folded.
A Find an action field shows whenever a group line holds several actions; its words narrow every group to the actions whose name or label holds them and open the groups that still have one; the field only filters what is shown, and a group press still sets the whole group.
A home without this change sends no `groupRules`, and Settings then draws each action on its own line as before.

## Settings -> Integrations

The tab sits between Automation and Devices (`IntegrationsTab.tsx`; design skill `components/integrations/IntegrationRow`), and opens from command search as Open Integrations (`settings.integrations`).
Its boxes come in this order: Where your projects live, Connections, the Infinitary command, Private sites and Data, and each connection draws in exactly one of them (`integrationSplit.ts`).
The tab coordinates the connection state and requests.
Its action rules and event rows draw in `IntegrationActions.tsx`, write-only key fields in `IntegrationKeys.tsx`, and sign-in notices and return paste in `IntegrationSignInAsides.tsx`.
`IntegrationInbox.tsx` draws the Infinitary command and its separate delete control in Data.

Where your projects live holds one group per computer (`ComputerGroup.tsx`): the first mate's computer first, then each computer that runs work in the Devices order, each headed by a hairline, the computer's name as a micro label and one line.
The first mate's computer's group holds its code-host sign-ins - GitHub, GitHub Enterprise, GitLab and Bitbucket - each the full row below, "GitHub · octo" over "clones and pushes · 12 actions", and its line says the first mate and the crew on every computer reach those hosts through it.
Each other computer's group holds that computer's own sign-ins ("A computer's own sign-in" in `docs/forge.md`): "GitHub · octo" over "clones and pushes", with no actions, or "GitHub" over "not signed in to GitHub" with its Sign in and its code under the row; its line says a task that runs there uses only these, and a computer that has not reported yet shows its wait line and no chips.
Under each signed-in code-host row, on its grid with no dot and no hairline, Commits as shows the name and email new task commits through that sign-in carry on that computer, or Git's settings there, else the account's private commit address where the sign-in keeps one, and its Change opens the form under it (`CommitsAs.tsx`; `docs/forge.md`, "Commit identity on a connection").
Each group's foot holds the chips for the hosts it can still add, "+ GitHub" while GitHub is not connected and "+ GitHub Enterprise", "+ GitLab" and "+ Bitbucket", with the code or key form opening under the foot; for GitHub a chip starts the device flow and shows the code in the tab.
Where GitHub CLI is on a computer, one line under that code, and under the GitHub Enterprise key form, offers "Use GitHub CLI" for an organization that blocks apps like Infinitary.

Connections holds every other connection, from every computer: each row shows its health dot, its name, who it is signed in as or where it runs, and how many actions are on.
An MCP program's row says it runs on the first mate's computer and an address server's names its host, both from the typed `runsAt` the core sends with the row, never from reading its command; the whole command is one press deeper, in a mono line under its actions in the open row and in Edit command.
A row's chevron opens its actions under their group lines ("Group rules"), each with what it does, its rule and a switch, then what it can tell, and its menu checks it now, pauses or resumes it, sets its Use on ("Use on"), offers Edit command for local MCP servers, or signs out and removes it.
Its foot's chips connect a kind not yet connected: the "MCP server" chip is always there, and its form takes a name and what the server runs, and Connect opens the new row on the server's tools, or says in the form why it could not; for a server that asks for a sign-in, Connect opens its page first ("MCP servers that sign in"), and the Notion, Linear, Atlassian and Slack picks beside the chip connect with one press.
A pick stays after its first account ("Several accounts"): pressed again while a row already reaches its address, it opens the form with its address filled in and the name empty, so the next account takes a name of its own before Connect.
For Google it shows the setup in the same place while no client of the person's is kept or Google refused the kept one ("Google"), and otherwise Google's notice ("Google's notice"), whose accept opens Google's page in the browser (`inf:integrations:sign-in`); an aside then says to finish there, with Open the page again and Cancel (`inf:integrations:sign-in-cancel`); the new row opens once the browser is back, and a sign-in that did not finish says why in the tab.
While nothing is connected,
each box holds its name and its chips alone:
the tab's intro,
a box's lead and a lone computer's name and line show once there is a connection (the captain's pick on INF-17677).

### Logos on the connect chips

A chip leads with the service's own logo in the plus's place only where its owner's published rules let a product name its integration with it (`src/renderer/src/accounts/BrandMark.tsx`),
and keeps the plus otherwise.
Read the owner's current rules before adding one.

| Service | Its owner's rules | Chip |
| --- | --- | --- |
| GitHub, GitHub Enterprise | [brand.github.com](https://brand.github.com/foundations/logo): the Invertocat, black on light and white on dark, unchanged | logo |
| Bitbucket, Atlassian | [Atlassian's trademarks](https://www.atlassian.com/legal/trademark) and [logos](https://atlassian.design/foundations/logos): to name compatibility, unchanged, in its neutral version | logo |
| GitLab, Google, Notion, Slack, X, MCP | the rules refuse it, set a smallest size over 14 px, or allow no one-color mark | plus |
| Linear, Discord | the rules give no clear leave for this use | plus |

The Infinitary command's box, the inbox's, sits under Connections, with no row and no chip: its switch turns it and its rule on the first time, and after that pauses and resumes it, keeping its key and notes ("The inbox").
The Data section closes the tab, under the inbox: Delete Google content, and Delete X content while an X row is there, one row for each kind that deletes only that kind's words, each armed on the first press and run on the second, as Purge task data is ([Task retention](task-retention.md#words-from-outside)), and, while the inbox is kept, Delete Infinitary Inbox notes, armed and run the same way, which deletes its key and log.
Delete Google content shows whether or not Google is connected, since what the agents read can outlive a connection removed by an earlier version.
Settings -> Projects holds no sign-in.
A card's `open` effect that names `projects` with a forge host in `signIn` lands on this tab (`openedSection`), so older cards and the host's "Sign in to GitHub again" card still arrive where the sign-in lives, and so does one with `forgeSignInOn`, which starts that computer's own sign-in under its row; one naming GitHub by its kind, `signIn: "github"`, starts github.com's code sign-in as `github.com` does (`integrationSignIn`), and the card tool refuses a `sign_in` that names no sign-in; one with `signIn: "google"` lands here and opens the setup or notice for the first Google row, as that row's Sign in again does, or for a first account when none is connected, and the notice's accept opens Google's page.
Each sign-in landing scrolls its row in the right computer's group into view,
or that group's foot for a host with no row yet or an account to add,
and marks it as a landed Subscriptions row is marked until focus or a press leaves it (`forgeLanding.ts`).
Like Projects, the tab shows on a paired view too, read and changed on the first mate's computer (`docs/view.md`, "Settings on a view").

## How the first mate reaches them

The first mate's context block carries one `integrations` line naming each connected integration and who it is signed in as, so an integration nobody uses costs one name; while two rows reach one service, each also names its reference ("Several accounts").
`integrations` lists them with each action's rule and the input names its schema requires at the top level, or one's actions with their effect, rule and whole input schema; `use_integration` runs one action (`src/core/pi/integrationTools.ts`).
An action at Asks you needs its `reason`;
the app keeps the call and puts it on its approval card,
and the first mate emits no card of its own and hears the outcome once as `write-answered` ("The rules").
That card, or a change or send that ran, counts as what its turn did for answer delivery (`docs/task-capture.md`, "Answer delivery").
Their words never change with what is connected, so a seat never starts over when an integration comes or goes.
It changes them through `app_change` in the area `integrations`, the same channels the tab writes: `integration-add` hands the captain to the tab for GitHub, GitLab, GitHub Enterprise or Google, with an optional host for either server kind (a sign-in is the captain's to make), refusing a kind this build cannot sign in to, `integration-add` with kind `mcp` hands the captain the MCP form filled in for a server that asks for a sign-in, the call `integration-add-mcp`'s refusal of such a server names, or the Slack setup for Slack's address ("Slack"), `integration-add-mcp` adds an MCP server the captain named, `integration-remove` needs the captain's own words, and `integration-settings`, `integration-check` and `integration-add-mcp` are asked actions.
On the captain’s explicit request, `integration-settings` accepts `changes.runs` alone for a local MCP server: the first mate supplies only the new program and arguments, and the app keeps the saved keys.

## How a crewmate reaches them

A crewmate runs `infinitary-integrations-axi` on its task channel (`docs/axi-commands.md`, "The integrations command"): discover, then call.
An unsafe data reader has no shell, so it reaches them through its own two tools instead, typed or through its command tool ("A reader's integrations").
Its instructions carry one line for it (`CREWMATE_INTEGRATIONS_LINE`, `src/core/integrations/commandWords.ts`).
A task on this Mac is granted the command whenever the host has a command process.

## The crew's mode

The crew's mode on the computer a task runs on ([managed policy](managed-policy.md), "Approval modes") applies to a crewmate's calls inside the one check, after a shipping task's write to its own project and before any yes (`cover`, `src/core/yeses/outsideYeses.ts`).
So the action gate passes a bare integrations command ([action gate](action-gate.md), "The order", step 3), and one write meets the mode once and asks on one card (the captain's pick on INF-8232: "the mode works inside the one check; one card per write").
A change or send the crewmate's own `github_write` makes at once is answered with that call before the mode is read,
so no reviewer reads or stops it;
only a yes under Full access runs it here instead ("The rules").

- A read runs in every mode, on the same yeses as under Full access.
- Under Ask first a change or send asks on its approval card, which offers Not now and Only this time alone and says why (`IntegrationAsk.once`).
  No Settings rule, Always allow here, Allow for this task or yes in words lets it go, a click of a lasting choice is refused, a change or send asked ahead is refused on its row, and an allowance given on another card never runs it.
- Under Automatic review the action gate's reviewer reads the call before any yes, named `infinitary-integrations-axi call` with its integration, action, input and reason (`ActionGate.reviewWrite`).
  Its allow leaves the yeses to decide as under Full access, its block asks on the ordinary card, and its `hard-deny` refuses with nothing kept.
  Once it has answered, the connection and action are read again (`sameAction`, `src/core/integrations/connectionRows.ts`), as "Inside a job you allowed" does before it sends.
  When either was removed, replaced or turned off meanwhile, or the action's signature or input changed, nothing runs and nothing is kept.
  The crewmate is told to read the actions again and call anew.
  Each verdict is a line on the task's timeline ([action gate](action-gate.md), "The record").
  A row asked ahead runs nothing, so it is checked as if the reviewer allowed: a row a yes covers is answered allowed, and its later call still meets the reviewer.
- Full access is unchanged.

A `github_write` gets the same answer: under Ask first a yes in words passes nothing, and under Automatic review the reviewer reads the write once before a yes in words lets it go, an answer the connection's call it then asks through reuses.
The first mate and a panel work under no mode.
`mode.bounded.test.ts` checks these rules over every caller, mode, reviewer answer and held yes, and `oneCard.bounded.test.ts` checks that both tools give one write the same answer in every mode.
`reviewedCall.bounded.test.ts` checks the reading after the reviewer's answer over each kept yes, reviewer answer and thing that can change meanwhile.

## Asking ahead

A crewmate that knows the calls its job needs asks the captain once,
before the first (INF-7339 piece 3):
`infinitary-integrations-axi ask-ahead` with a JSON list of one to `WRITE_ASK_CAP` rows,
eight,
each an integration,
an action,
an example input in the action's own shape and a reason (`askAhead`,
`src/core/integrations/askAhead.ts`).
Nothing runs.
Each row is checked as its call would be (`IntegrationsService.checked`): a paused integration, an Off action, an input that does not fit, a file-saving action the task cannot take and a call with no scope are refused on their row, and a row an existing yes covers - Always allowed, a place Always allow here kept, or this task's own - is answered at once with what covers it.
A row whose connection, action and scope an earlier row of the same request already names is answered as the same.
A row for a call the crewmate's own `github_read` or `github_write` makes at once is refused with that call and raises no card,
unless a yes would run it with no reviewer ("The rules").
Every other row is kept as an ask marked `ahead`, its scope derived from the example input by the action's own scope function, and raises one card per task and connection at a time; a later ask ahead joins that card while it has room, while a call joins only a card of calls.
A card holds `APPROVAL_ROW_LIMIT` rows,
as a card of calls does:
a later row that finds it full waits on the next card,
counted in the card's fold,
and that card comes up once the captain answers this one,
so one request can span two cards,
each click sending its own `write-answered`;
the tool's reply tells the crewmate to make only the calls inside a row named allowed,
never to ask again for a refused row,
and to treat a row no `write-answered` named yet as still waiting.
The rows of one request share `ahead.request`, the `at` of its first kept row: every row of a later request is tagged as joined while the card waited, and no row of the request that raised the card is.
An unsafe data reader cannot ask ahead: its calls wait one at a time ("A reader's integrations").

The card is titled Allow this task to use GitHub?
(`integrationAheadCard`, `src/core/orchestrator/integrationAheadCard.ts`): the crewmate's reason once when every row shares it, then The job needs, one ticked line per row saying in the task yes's words what its yes covers, such as Any add or change in octo/meterlab, a removal marked in the warning color, with each row's example request folded.
Its muted line says Your yes covers the ticked lines for this task and any task that takes over its work.
Anything else still asks.
Its buttons are Not now and Allow for this task, the default; a view older than major 15 drops Allow for this task, as it does on every card ("The rules"), so it offers only Not now.
The click keeps one task allowance per ticked row (`IntegrationsService.sendTaken`), after checking again that the connection, the action's signature and Off state, and the scope the example input names are unchanged; an unticked row is refused with `NOT_ALLOWED_WHY`, and no row ever runs.
An allowance kept this way also runs the task's ordinary asks already waiting inside it, as any Allow for this task does, and the click's one `write-answered` steer names every outcome of the click, the first at its top and the rest in `also`: each of the card's rows, allowed (outcome `allowed`) or refused, and each of those ordinary asks with what it returned; rows still waiting on a later card wait for that card's own steer.
The crewmate then makes the calls, and each one inside a kept row runs at once; one outside every kept row asks as usual.
An ask kept ahead carries its action's signature under `ahead` and none at the top, so a build that predates asking ahead refuses its click as a changed action and never runs the example.

## On a computer that runs work

A crewmate on a computer that runs work (`docs/helper.md`) runs the same command in its shell there, and reaches this Mac's integrations: the integrations and their sign-ins stay here, and nothing of a sign-in goes to that computer.
That computer's task channel carries the command (`ComputerBrowsers`, `src/core/helper/browsers.ts`), and each list, show and call is asked of this Mac (`inf:work:integrations` for list and show, `inf:work:use-integration` for a call, `inf:work:ask-integrations-ahead` for an ask ahead, sent only to a home that lists `integrations-ask-ahead`; `integrationsAskedOfHome`, `src/core/helper/integrationsThere.ts`, which `SessionHost` gives each task).
This Mac answers it through `IntegrationsService.forTask` under the same rules as for a task here, so each call follows this Mac's saved approval rule, and an action at Asks you is kept and presented here.
A call is a change in the conversation's ledger (`docs/helper.md`, "Holding a conversation"): one asked again after a drop is answered from what this Mac kept, and one this Mac began without a kept answer is never run again.
A command waiting on this Mac answers before its command process is stopped, and a call not yet sent when it stops is never sent later.

The home grants the command, and its one line in the crewmate's instructions, only to a computer that has a task channel (its roster’s `taskCommands`, or `browsers` on an older contract) and runs the current contract major (`PlacedSessions.takesIntegrations`; `docs/contract.md`, "The version rule").
A computer on another major takes no work, and a computer without a task channel gives its crewmates neither the command nor the line.
What a crewmate there read stays in its conversation on that computer for the same 30 days, and the delete in Settings reaches it there too, through that computer (`inf:session:delete-outside`; [Task retention](task-retention.md#words-from-outside)).
It is cleaned there, and in this Mac's copy of its record, on the first pass that finds that computer in reach, on the current contract major, able to remove a saved file from outside when one is due, with no open of that conversation unanswered or still being checked here and no turn running; each later pass asks again until then.
The answers this Mac kept for its callbacks go at once.

## An outside work item

An issue, ticket or request kept in a tracker an integration reaches is read, answered and closed through that integration's own actions, by the item's side-effect task (`docs/task-graph.md`, "A side-effect task"; the Outside work items runbook in `docs/runbooks.md`).
That task is an ordinary crewmate unless its item is one strangers can write to, so its calls follow the rules above for its kind of task: an ordinary one's change or send at Asks you waits for the captain's click, and a reader's every call but a read the captain saved at Always allow joins its one approval card ("A reader's integrations").
The app holds no tracker of its own: the side-effect task names the item's address in its own words.

## How a panel reaches them

A panel is a caller like the others (INF-2334, piece 1): its background code has `context.integrations` and its drawing `props.integrations`, each with `list`, `show`, `call` and `on`, answering what every caller gets (`PanelIntegrations`, `src/shared/personal/contracts.ts`).
Its manifest names what it reaches under `integrations`, one entry per connection: the connection's name, the actions and events it uses, and why, in a sentence the captain reads (`panelIntegrationUseSchema`, `src/shared/plugins/manifest.ts`).
The service serves it through `IntegrationsService.forPanel` with a panel caller (`PanelCaller`, `src/core/integrations/binding.ts`): its list and `show` hold only the connections, actions and events the manifest names, and a call outside them is refused in one wording, `undeclaredIntegrationMessage`, which the panel lint also uses for a literal call ("undeclared-integration", `src/core/plugins/pluginLint.ts`).
The core reads what a panel names from its own manifest at each call; the window's request names only the panel and the verb (`inf:plugins:integrations`), and a background call asks the core over the process's own lane (`docs/personal-panels.md`, "Background work runs apart").
A call follows the action's rule in Settings, as every caller's does: Always allowed, or a place Always allow here kept, runs it, and Asks you keeps it and raises the app's approval card, naming the panel and giving its manifest's why as its reason (`integrationApprovalCard`).
The panel has no task, so the card is a host card whose own row the host files and keeps the call on, as the first mate's is; the ask is marked `by: "panel"` and its click runs the call as that panel's, and nobody is woken with the outcome.
Asks for a panel's different actions on one connection share its card, and two panels' never do.
One ask stands per panel and action at a time (`PanelAsks`, `src/core/integrations/panelAsks.ts`, in `userData/integrations/panel-asks.json`): while its card is up, the panel's next calls answer that they wait on it, and once the captain chooses Not now, or Don't allow on Google's own question, they answer that the captain declined, without a card.
Putting the card aside instead leaves the ask pending and the next calls waiting on it.
Meanwhile the panel's status mark says so, and its details hold a line for each such ask with Ask again, which shows the open card again or raises it anew (`inf:plugins:ask-again`; `docs/personal-panels.md`, "The status mark").
Always allow takes the line away, and the panel's next call runs, or, as Always allow here, its next call in the same place; Only this time runs the kept call once and leaves Asks you.
A call or event look of the captain's own panel that fails for another reason is counted toward its reads that keep failing (`docs/personal-panels.md`, "Reads that keep failing").
A panel the captain added from elsewhere has no background code, so it reaches its integrations from its drawing, and its consent card lists each connection it names with its actions, events and why; an update that names more asks again, as any other wider grant does.
A panel's calls take no task's or seat's share of the calls left: GitHub's go through the gateway's `readAsPanel` and `writeAsPanel` under the same shape checks and caps.
An action that saves a file into a task's hand-over folder is refused to a panel, as it is to the first mate.
For each event a panel names, the app looks on the event's own cadence (`PanelEvents`, `src/core/personal/panelEvents.ts`), writes what arrived since the last look to the panel's store key `integrations:<connection>/<event>` (`panelEventKey`) and hands the same items to its background code; the drawing's `on` reads that key.
Each event entry fits the store value's UTF-8 JSON byte bound, with no item-count cutoff.
When a look needs multiple entries, `remaining` counts the unread arrivals retained in memory; each following tick delivers another batch before looking again or advancing the cursor.
A single arrival too large for an entry is omitted with an explicit `dropped` count and a log; `resynced` still reports an upstream cursor gap.
A refused store write retains the batch for another tick.
The first look only marks where listening starts, and cursors and pending batches are kept in memory, so after a restart a panel listens from then on.
A panel that received words of a kind that keeps them for a while ("Data from outside") is held to the same days (`PanelOutsideData`,
`src/core/personal/panelOutsideData.ts`,
in `userData/integrations/panel-reads.json`):
each sweep removes the keys of its store not rewritten,
and the files it kept (`docs/personal-panels.md`,
"Files a panel shows") not kept again,
within those days,
and the captain's delete in Settings removes them all.
The app cannot tell which of them hold those words, so it judges by when each key was written and each file was last kept.
While a crewmate changes the panel, its draft's store, a copy that keeps those times, and its draft's files go by the same rule.
The stores and kept files in a first mate's record that a move or join set aside are held to the same rule there ([Task retention](task-retention.md#words-from-outside)).
A panel's manifest naming the retired `net` or `secrets` is refused, saying to name an integration instead (`retiredGrantWords`); the mediated fetch channel stays for older readers and refuses every call.

## Tests

`src/core/integrations/service.test.ts` holds the view drawn from the github.com sign-in, settings that hold across a restart, a paused integration refusing, removal signing out, reserved names while signed out, automatic repairs and their explanations, custom names, case-insensitive conflicts and name-size boundaries, and a sign-in whose page never comes back ending at its limit with words saying it timed out.
Its INF-950 cases exercise missing reasons, all three choices, grants across restart, existing-connection defaults, Off, account and tool changes, and honest unknown outcomes without a card.
Transport tests explicitly choose Always allowed for their read fixtures; they do not assume reads bypass approval, and Google's tests that follow a change's card set its changes to Asks you first (`askChanges`, `tests/helpers/integrationApprovals.ts`).
`src/core/integrations/providers/google/googleAsks.test.ts` holds Google asks (INF-10361): a read and a change run with the agent's reason and no card while a send keeps one, a call with no reason is refused, the person's Asks you survives a new store and Always allowed drops it, an unreadable record asks, and an unsafe data reader's read keeps its card at Google asks yet runs once the captain saves it at Always allow, while its change keeps the card.
`src/core/integrations/ruleReads.test.ts` holds a view of a connection with many actions, and a crewmate's list and show of it, reading the rule files a fixed number of times, a rule press answering with the view it pushed, and signing in again ending every Always allow with one write of each rule file and one pushed view, and `tests/browser/integrations-rule-press.test.tsx` shows a pressed rule at once, keeps the later of two presses whichever answers last, and puts a refused press back with its reason.
`src/core/integrations/places.test.ts` holds Always allow here: a change's place runs another task's, the first mate's and a panel's later change there, another project, a removal, the project itself and a path outside one still ask, a request outside a project keeps only its exact method and path, a removal's ask refuses Always allow, a read's Always allow sets the whole action, Remove, Off, a rule change, a new account and a changed description each end the place, and Settings' list names each open task's yes.
`src/core/integrations/askAhead.test.ts` holds asking ahead: rows kept on one card with no call run, a covered row answered at once, an Off action and a malformed list refused, a reader refused, the click refused with nothing kept or run once the action is turned Off or the row's example no longer names its scope, and the click keeping one allowance per ticked row whose later calls run with no card while a call outside them asks; `integrationAheadCard.test.ts` draws the card, folds the rows of a later request that cross eight and brings them up on the next card after one click, and `src/core/helper/toolCallbacks.test.ts` holds the work computer asking its home ahead only when the home lists `integrations-ask-ahead`.
`tests/e2e/integration-ask-ahead.spec.ts` asks ahead with three rows on the GitHub stand-in, unticks one, and sees the calls inside the two kept rows run with no card while the call inside the unticked row raises an ordinary ask.
`tests/e2e/integration-place-always.spec.ts` chooses Always allow here on one task's change on the GitHub stand-in, sees a second task's change there run with no card while its change in another project and its removal ask, the removal's card offering no Always allow, then removes the place in Settings by keys and sees the next change ask.
Its INF-946 cases hold a name and id while an addition or a sign-in waits and let them go when it ends, check a reset to a default name like a rename, repair a shared name or another's id the same way whatever order the rows come in, and reach a connection by its reference but never a removed one by its name.
`tests/e2e/integrations-discord-forum.spec.ts` chooses Always allow here on a send to one forum's post on the Discord stand-in,
sees another task answer another post there with no card,
a post in another forum refused under that forum's name and asked about under its own,
and removes the forum's place in Settings.
`src/core/integrations/providers/discord/discordEvents.test.ts` checks over seeded orders of posts, messages, archives and looks that each message in a forum's posts is told once,
and `discordIntegration.test.ts` beside it checks over every pair of its stand-in's channels and forums that a yes for one forum covers only that forum's posts.
The Google case in `googleIntegration.test.ts` renames a server an older version saved as Google, refuses the name while signed out, signs in beside it, and refuses restoring the server's name once Google is renamed Mail (INF-938); the MCP case of INF-948 starts three additions together against stand-in servers and finds two distinct ids and a refusal.
The GitHub naming journey in `tests/e2e/older-profile.spec.ts` upgrades a real MCP discovery saved under GitHub, checks the explanation and the signed-out name refusal by keys, signs in through the GitHub stand-in, reads projects, restarts, and has a crewmate read both connections by their distinct names.
The kept-request case in `mcpIntegration.test.ts` approves an ask saved before the repair and observes exactly one change on the original server, with no GitHub write; the event's id stays the same too.
Its INF-947 cases remove a stand-in notes server and add another under the same name and id: the ask kept for the first is refused and neither server changes, an ask kept for the replacement runs after a rename and a restart, an ask kept by an older build is refused, and a rule on the removed server never looks at the replacement until it is pointed there with `reconnect`, nor does a rule saved by an older build.
The Google case of the same number keeps an ask through a renewal and a sign-in as the same person, and refuses it once the row signs in as another account.
`src/core/forge/providers/github/gateway.test.ts` holds GitHub through the integration against a stand-in GitHub:
a crewmate's read runs,
its own-project comment is answered with the `github_write` call and keeps no ask,
its write to another project is kept as an ask and sent by the captain's click,
the first mate's read runs and its write is kept,
sent once through its seat when taken and refused when GitHub refuses it,
and an action turned off reaches nothing.
`src/core/integrations/service.reader.test.ts` holds a reader's rules ("A reader's integrations"): an Always allowed read runs at once, marked under `integration-data` for a kind with no label of its own, while an ordinary task reads it unmarked; an MCP read waits even when allowed; a change waits whatever its rule and runs only on Only this time; the list shows each rule as it holds for the reader and leaves out where projects live; those and a file-saving action are refused before reaching anything; and the holds record is written when a call runs, never for a kept one.
`src/core/orchestrator/integrationAsks.reader.test.ts` puts a reader's write and its integration calls on one card with Not now and Only this time,
runs only the ticked rows once,
and serves the two tools to a reader alone;
`src/core/tasks/readerHolds.test.ts` keeps the first holds mark across a reopen.
`tests/e2e/reader-integrations.spec.ts`, on Pi and on Claude's own client, has a reader list the integrations and run a stand-in read set to Always allow with no card, marked, while an MCP read set to Always allow, an MCP note and an issue where its project lives wait on its one card; on the captain's keyboard it unticks both changes and chooses Only this time, and sees the MCP read reach the reader marked, the note never added and the issue never opened.
`src/core/orchestrator/integrationAsks.test.ts` holds the first mate's card: the call waits on the card's own row, an approval button runs it once, Not now refuses it, and either explicit choice wakes the first mate once; putting it aside leaves the call pending without a wake.
`src/core/orchestrator/joinedAsks.test.ts` holds the shared card for each asker:
nine calls on one card,
one press running the ticked rows once each and telling the asker once,
a failed row stopping no other,
an older offer refused,
a changed call,
and a stop part way.
`src/core/orchestrator/joinedAsks.rule.test.ts` checks two rules on the real code over every order of asks,
changes,
ticks,
looks,
presses and restarts up to a bound (`JOINED_ASKS_BOUND` widens it):
a press runs exactly the ticked rows its card drew,
each at most once,
and no other ask;
and the first mate or crewmate that asked hears once of every row a press took,
a stop part way included.
`src/core/orchestrator/callInput.test.ts` holds the one drawing of a call's input.
`tests/e2e/integration-joined-asks.spec.ts` has the first mate ask for calls of several shapes on one stand-in server,
a made-up tool with nested fields among them,
and answers their one card from the keyboard.
It also keeps every row's turn-down from a crewmate's Not now in the click's own write, past a restart and the capped list.
Its confirmation case raises a place's question on a card of its own that no other ask joins, with the place's words and choices and none picked, and the click carries the captain's pick once.
`src/core/axi/channel.test.ts` runs the command through the real launcher and channel.
The panel caller's cases in `service.test.ts` list and show only what a manifest names, refuse an undeclared connection or action, keep one ask per panel and action, and run a kept panel call as the panel's own.
`src/core/panels/panelRuntimes.integration.test.ts` runs a real panel process whose background code reads a stand-in GitHub through `context.integrations`.
`tests/e2e/panel-integrations.spec.ts` allows a panel's ask by keys and sees the panel's next call answered.
`src/core/integrations/providers/inbox.test.ts` drives the inbox's door as `infinitary-axi note` does, with the integrations service and Scheduler: off it refuses, the key is 0600 in a 0700 folder, a drop answers a receipt at once and wakes the first mate with the event fenced, a repeated request id records once, a handled turn shows in the receipts, switched off it keeps the notes and tells no rule, and deleting it removes its folder; `src/core/axi/captainCommands.test.ts` runs the command itself through the local door (`docs/axi-commands.md`, "Tests").
`tests/e2e/integrations-inbox.spec.ts` sees the command's box off and saying what it is, turns it on and links it by keys, sees its rule turned on with it, runs the copied command with a note, sees the first mate woken with the event and the receipt handled, and after turning it off and on again sees the same one rule listen again.
`src/core/integrations/asks.test.ts` keeps a change as an ask that runs once on the click, and not at all once its action is off.
`src/core/placed/placedOutside.test.ts`, "the integrations command on a computer that runs work", runs it from a real Pi crewmate's shell on a joined computer through that computer's launcher, command process and task channel and across the real connection to this Mac's integrations over a stand-in GitHub: list and show answer what is connected here, a read runs through this Mac's sign-in, a reasoned write raises a host card here, and its once-only choice sends exactly one request and returns its outcome to that crewmate, the instructions there carry the line, no file there holds the token, a computer that does not list the change gets neither the command nor the line, and an ask ahead from that shell keeps its row here on the task's ahead card and sends nothing.
`src/core/integrations/providers/mcp/loopbackRule.bounded.test.ts` checks `restrictLoopbackMcp`'s rule over every written host form, port and scheme through the three address checks, with the key on and off; `loopbackPolicy.test.ts` beside it holds a saved server listed and unstarted while the key is on, with the roster line, the roster and `show` naming why, and `tests/e2e/mcp-loopback-policy.spec.ts` sees the held row, the refused forms, the sign-in refused before the browser opens and the row under Set by your organization.

`src/shared/mcpPolicy.bounded.test.ts` checks `allowedMcpServers` and `deniedMcpTools` over every list of up to three sources, and every split between a home and a task's computer, against seven servers, one of them an address spelled another way and one naming Google only in its path; `src/shared/mcpPolicy.test.ts` holds the `serverUrl` pattern cases and `src/core/policy/readMcpPolicy.test.ts` how a source writes an entry.
`src/core/integrations/providers/mcp/serverPolicy.test.ts` holds a server refused as it is added or edited, each Notion, Linear and Atlassian pick refused before its address is looked up, a saved one blocked and allowed again and never signed in to again while blocked, the loader settings refused, a denied tool marked and refused at the service, an ask's send and the binding, and a task following its own computer's policy; `src/core/integrations/providers/google/googlePolicy.test.ts` refuses a Google service, a send whose tool list it would read first, and a denied tool before Google hears the request, and blocks Google's row and a new sign-in only while no service is allowed, counting Gmail and Calendar alone for a sign-in without Drive; and `tests/e2e/mcp-server-policy.spec.ts` sees the blocked row, the refused form, the marked tool, Remove and both rows under Set by your organization, and a signed-in Google row blocked and back.
`src/core/integrations/providers/mcp/mcpIntegration.test.ts` adds a stand-in notes server (`tests/helpers/mcpStandIn.ts`) in both protocol eras, over stdio and over HTTP: its own list becomes the row, reads run, a change is kept as an ask that runs once on the click, a change the server took before its connection dropped is unknown and never run again, a changed resource is told, an address leaving its class or redirecting is refused, and a task's read is noted for no deletion; INF-3984's cases in `mcpIntegration.keys.test.ts` add a stand-in that needs its key, which goes into real Secrets on disposable custody in both eras, reaches the program at each start with no card, and is forgotten when the server is removed; every value on a line moves, the last word for a name written twice, while PATH stays and finds the program; a reference typed on another server's line is refused; an earlier version's line moves once and a server key no line names is forgotten, while a file that cannot be read whole, or holds a line that cannot be read, forgets none, and a computer without Secrets keeps a value on the line and refuses a reference.
`src/core/integrations/providers/mcp/runs.bounded.test.ts` reads every Runs word on Windows up to five characters back as written, unquoted, in double quotes and in single quotes, and with its keys moved to Secrets, and holds a backslash escaping as a shell's does on a Mac or Linux; `program.test.ts` beside it finds a program among a Windows runner's own Node folder and PATHEXT, by path and by name, and refuses each file Windows would open with an app; `windowsRuns.integration.test.ts` adds a stand-in server on Windows from each way a person there writes Runs and refuses a script with no #! line before anything starts.
`mcpIntegration.signIn.test.ts` signs in to a stand-in server that asks for one (`tests/helpers/mcpSignInStandIn.ts`) in both eras: the keys reach Secrets and no file, the view or the answer, the access key renews before it runs out and after a refusal, a refused lasting key signs the row out and Sign in again ends Always allow, removal revokes, a declined or cancelled sign-in keeps nothing, the page opens again, a sign-in that will not register Infinitary is refused, an app given a key of its own renews with it either way the sign-in takes it, a document naming an address in a private network or over plain http is refused before the browser opens, Cancel ends a sign-in whose document never answers, a server refusing the sign-in just made keeps nothing, the name is escaped on the browser's page, the first mate's add opens no browser, and a sign-in whose server is gone is forgotten at launch; its address cases refuse a private address, plain http and a redirect.
`tests/browser/integrations-mcp-refill.test.tsx` opens the MCP form from a card while another server's sign-in waits and finds the new server's fields with Connect, no wait and one cancel naming the earlier form's attempt, and the earlier server's late answer leaves the new form open, and `tests/browser/integrations-mcp-refill-older-home.test.tsx` finds Connect and no cancel for a home that knows no attempts; `src/core/integrations/providers/signInEnded.test.ts` ends a sign-in's wait just as its browser comes back - by Cancel or by another server's sign-in - and finds no MCP server, Google sign-in or key kept, an MCP server's earlier sign-in still in place, the later of two Sign in again presses kept whichever answers last, its first look at the server included, and an earlier Google sign-in still connected when a new one's wait ends before or while it would replace it, or before a failed one takes the wait, still working for the same account, and a failed one that took its wait says why it failed when Cancel comes while Google forgets the grant; `src/core/integrations/service.test.ts` ends and reopens a sign-in only by the attempt it was for; `src/core/connection/signInAttemptCompatibility.test.ts` reads a waiting sign-in as an older view and a current one do; `src/core/orchestrator/firstmateAgent.mcpOffers.test.ts` puts two servers' offers on two cards, and runs every order of a steered message, its read and the offer, up to four steps, on a captain's wake and on a report with and without the captain's words: the offer goes up only once the turn holds the captain's words the model read.
`src/core/secrets/programBroker.test.ts` starts nothing once the program changed after its use was prepared, still starts after its data file changed, and hides the key in a failed start's words.
`tests/e2e/integrations-mcp.spec.ts` adds the stand-in by keyboard, reads through an Always allow card, refuses one change with Not now, runs another with Only this time, and changes the read’s state by keyboard; it also opens Edit command from the menu at the end of the row, verifies focus on Runs, and checks that Escape closes the editor and returns focus to the menu button.
It then adds the stand-in that asks for a sign-in by keyboard, signs in through the stand-in's page, and sees the row open on its tools.
`src/core/integrations/providers/google/googleIntegration.test.ts` signs in to a stand-in Google (`tests/helpers/googleStandIn.ts`, its sign-in answering in Google's documented shapes, its revoke ending every lasting key one account gave the same client, and `tests/helpers/googleMcpStandIn.ts`, Gmail's and Calendar's MCP servers with the tools, arguments and question Google's own servers list) through the loopback with PKCE and every permission: a sign-in that carries no accept of Google's notice opens no page and asks Google nothing (INF-949), a declined or partial consent keeps nothing, a sign-in while an MCP server is named Google is refused before the browser opens, a cancel ends the wait, reads run, a message written to steer an agent reaches the crewmate and the first mate fenced as data from outside with the marks it forged broken, and a rule's list hears only its conversation, fenced (INF-951), an HTML-only message full of markup that never closes reads as its words, a label, a draft and a send are kept as asks that run once on the click, a send Gmail took before the connection dropped or it failed is unknown and never sent again, a send Gmail's server does not list is kept as a draft and says nothing was sent, Google's question about a call raises its own card and runs the call only with the choice the captain picked, a client not marked for agents and a service turned off each put their line and Google Cloud's page on the row while the sign-in stands and renews no more until Check now, a service's 429 holds that service alone, for Retry-After when Google gives one, until midnight Pacific when the body names a daily limit, and otherwise for a minute doubling to an hour, the access renews before it runs out and after a refusal, Google refusing the lasting key asks for a new sign-in, removal revokes and forgets the key in Secrets, and no key reaches the view, discovery or the facts file; against real Secrets on disposable custody (`tests/helpers/integrationKeys.ts`), renewals and the sign-out never ask and are recorded as the sign-in's, an earlier version's key file moves once, onto the same entry after an interruption and only once Secrets is unlocked, and a computer without Secrets keeps no sign-in.
`src/core/integrations/providers/google/gmail.test.ts` holds Gmail's look and the reads and files around it: the look tells each conversation that gets mail in the inbox by its id alone, asking Google nothing, and with a rule's search words only the conversations whose new mail matches them, in the same search, waits a minute for new mail and starts again from now for another mailbox or a cursor from before the move to Gmail's MCP server; mail from the second where two looks meet is told once, by the later look; a reply in a conversation a rule already told fires that rule again, through the scheduler; search words that would leave the look's parentheses are refused when a rule is saved; `read_message` reads a conversation as its newest message in the inbox and refuses naming both a message and a conversation; and a file saves from Gmail's own API until February 1, 2027 and is refused from then without asking Gmail.
`tests/e2e/integrations-google.spec.ts` signs in from the Google chip by keys against the stand-in, through Google's notice, which takes the focus, reads what it uses and where it goes, and opens nothing until its accept or after its Cancel, and has a message arriving fire a rule to the first mate, which hears only the words naming the conversation, fenced as data from outside.
Its own-client tests set up the person's own Google client by keys in development and packaged runs, opening Google's Personal mode page and, after the kept file, consent for that client, and move a sign-in made with Infinitary's retired client to the person's own: Sign in again opening the setup, a refused Web client file, Stops on a date, and a stopped client's Set up again; `src/core/integrations/providers/google/googleClientSetup.test.ts` reads the client file, keeps nothing it refuses, refuses a new sign-in without an own client, reads one made with Infinitary's retired client as needing a sign-in that sends nothing to Google, renews one made with a development run's own client until a kept own client takes the next sign-in, and turns a sign-in to Sign in again when another client replaces its own; `src/renderer/src/settings/GoogleClientSetup.test.ts` reads the row's client states and draws none from the `retiring` fact an older home sends, as `PhoneGoogleClientTests` does on the phone.
`src/core/integrations/savedOutsideData.test.ts` reads Gmail through the stand-in into a crewmate's and the first mate's saved conversations, Pi's and the Claude client's, and has a note take its place after 30 days, on a delete or when Google is removed (while X's words stay), a working conversation's once it pauses, with a rule's run and its waiting message (INF-952).
`src/core/forge/providers/github/workflowRunEvents.test.ts` drives a rule on GitHub's run events through the real Scheduler, integrations service, binding and gateway against a stand-in GitHub that answers with this project's verify runs: a red run is told once at its first failed job with its facts and the newest passing version, a run from before the rule, another workflow, another branch, a passing run and a fork's are not, a finished run is told once it ends while an older one still going holds the cursor, a rule with no repository is refused, and looks spend none of the first mate's allowance.
`src/core/orchestrator/schedulerEvents.test.ts` fires Automation from the stand-in's events, and `tests/e2e/automation-events.spec.ts` saves an event rule by keys and reads the one first mate turn three items make.

`src/core/integrations/panelOffers.bounded.test.ts` holds that a caller reaches only the actions a panel's manifest offers,
each under its own rule,
over every set of three offered actions,
caller,
rule and panel state it lists;
`src/core/personal/panelOffers.integration.test.ts` runs a real panel process through the service,
with each reason a panel cannot run;
and `tests/e2e/panel-offers.spec.ts` has the first mate find a panel's actions,
change it on the captain's yes and be refused.
The Calendar cases in `googleIntegration.test.ts` exercise all six actions, single-consent access to both MCP servers, exact once-only write asks that tell no guest unless asked, a replaced guest list sent as the guests added and removed, disabled and invalid calls, unknown write outcomes, renewal, rate backoff, changes read by when they changed across every page, cancellation never told, calendar selection, and a cursor from before Calendar's MCP server starting again, against the stand-in Calendar MCP server over `tests/helpers/calendarStandIn.ts` through the same local Google sign-in.
The Calendar journey in `integrations-google.spec.ts` opens the single row by keyboard, reads the action rules, saves a selected-calendar rule by keyboard, and observes only that calendar's later revision in the first mate's turn; its own-client journey has Google refuse an unmarked client and then a service turned off, reads each line on the row, and opens each line's Google Cloud page by keys.
