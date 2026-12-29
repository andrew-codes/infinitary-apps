---
title: Integrations
description: Connect GitHub, GitLab, Bitbucket, Google and MCP servers so your first mate and crew can reach them, and choose what each one may do without asking you.
---

An integration is a connection to something outside your projects, such as GitHub, Gmail or a service of your own.
Each one is signed in as you.
Your first mate, your crew, your automations and your panels reach it the same way, through the same sign-in and the same rules.

<img class="picture-dark" src="/pictures/integrations-dark.webp" alt="Settings, Integrations section: Where your projects live, with the group of the computer where your first mate lives holding a GitHub sign-in, its Commits as row and buttons to add GitHub Enterprise, GitLab or Bitbucket, then another computer's group with its own GitHub sign-in, then Connections with a Notes server that runs on that computer and buttons to add Google, an MCP server, Notion, Linear, Atlassian or Slack." width="1100" height="665" />
<img class="picture-light" src="/pictures/integrations-light.webp" alt="Settings, Integrations section: Where your projects live, with the group of the computer where your first mate lives holding a GitHub sign-in, its Commits as row and buttons to add GitHub Enterprise, GitLab or Bitbucket, then another computer's group with its own GitHub sign-in, then Connections with a Notes server that runs on that computer and buttons to add Google, an MCP server, Notion, Linear, Atlassian or Slack." width="1100" height="665" />

## Where integrations live

Open **Settings**, then **Integrations**.
You can also search for **Open Integrations** in command search.

The tab has two lists.
**Where your projects live** has one group for each of your computers, your first mate's computer first.
Each group shows that computer's sign-ins to GitHub, GitLab, GitHub Enterprise or Bitbucket, and under each sign-in, **Commits as**: the name and email new task commits carry there.
**Connections** has everything else your first mate and crew reach, from every computer.
A panel you asked for that offers actions to your crew has a row there too (see [Panels](/panels/#let-your-crew-use-a-panel)).

Each row is one connection.
It shows the connection's name, who it is signed in as or where it runs, and how many of its actions are on.
Open a row to see its actions, and what it can tell your automations.

The menu at the end of a row has:

- **Paused**: while its switch is on, nobody reaches it.
- **Use on**: which projects' work may reach it (see [Use on](#use-on)).
- **Check now**, which checks that the connection still works.
- **Edit command**, available for a local MCP server.
- **Sign out and remove**, or **Remove** for an MCP server.

The buttons under each group and under **Connections** connect something new, such as **GitHub**, **Google** or **MCP server**.
You can also ask your first mate to connect something.
A sign-in is always yours to make, so your first mate brings you a card that opens this tab.

## GitHub, GitLab, GitHub Enterprise and Bitbucket

Your sign-in to where your projects live is kept here.
See [Projects](/projects/#your-github-gitlab-or-bitbucket-sign-in) for how Infinitary uses it to clone a project and offer its changes.

- **GitHub**: you enter a code on GitHub's page in your browser.
  If GitHub CLI is on the computer where your first mate lives and your organization blocks apps like Infinitary, **Use GitHub CLI** uses the sign-in GitHub CLI already holds.
  See [An organization that blocks Infinitary](/projects/#an-organization-that-blocks-infinitary) for what you see then, and the other way on.
- **GitLab**: you sign in in your browser or paste a key, on gitlab.com or on your own GitLab server.
- **GitHub Enterprise**: you make a key on your own server and paste it here.
- **Bitbucket**: you make an API token on your Atlassian account and paste it here, for bitbucket.org.
  For your own Bitbucket Data Center server, version 8.19 or newer, you enter its address and paste an HTTP access token you make on it, with Project read and Repository write permissions.
  A Data Center row offers the same read and write actions, on the server's own paths, and **Allow for this task** covers one repository.

Each row has two actions: one that reads, and one that changes something, such as **Change something on GitHub**.
They are what your first mate and crew use to look things up or act there beyond a task's own work.
A task's branch, its pull request, its checks and its merge follow your project's settings instead.

If another computer runs work for you, it has its own group here, with its own GitHub sign-in for cloning and pushing there.
See [Your other computers](/your-other-computers/).

Signing out of GitHub stops private clones and pull requests until you sign in again.

To add another account on the same host, press **GitHub** again, or the host's button, and sign in on its page as the other account.
On another computer that runs work for you, press **GitHub** in that computer's own group once it is signed in, and sign in as the other account.
Each account is a row of its own, named by its login, with its own **Commits as** and its own rules and approvals.
Each project uses one of them; see [Projects](/projects/#several-accounts-on-one-host).
Removing an account that projects use lists them first: move them to another account, or leave their tasks waiting until that account signs in again.

## Google: Gmail, Calendar, Drive, Docs and Sheets

Google is one sign-in for Gmail, Calendar, Drive, Docs and Sheets.
Infinitary reaches them through Google's own Gmail, Calendar, Drive, Docs and Sheets servers for AI agents, with a Google connection of your own: a client you make in your own Google Cloud project, in Google's Personal mode.
Google does not review it, shows no warning, and does not end its sign-in after 7 days.

1. Press **Google**, which opens **Set up your own Google connection**.
2. Press **Open Google's page**, and sign in there with the Google account you will connect.
   Google fills the page in.
   Do three things there:

   - Type any name, such as Infinitary.
   - Tick “I agree to the Google API Services: User Data Policy.”
   - Press Continue, then Download JSON.

   Leave everything else as it is.
3. Drop that file on **Drop the client file here**, pick it with **Choose file**, or paste what it holds into **Client file**.
4. Press **Keep and sign in**.
5. Read **Before you connect Google**: what Infinitary uses from your account, where it goes and how long it stays.
6. Press **Accept and continue to Google**, or **Cancel** to ask nothing of Google.
7. Finish signing in on Google's page in your browser, with the Google account that made your client, and allow every permission it lists.
   Drive's permission covers all of your Drive, folders included.

Infinitary keeps the client's secret in [Secrets](/secrets/) on the computer where your first mate lives, and your first mate and your crew never see it.
Your client serves only the Google account that made it.
You set it up once: after that, signing in to Google starts at the notice.
If you leave a Gmail or Calendar permission unchecked, Infinitary keeps nothing and you can sign in again.
If you leave only Drive unchecked, Gmail and Calendar still connect, and the Google row says **Drive, Docs and Sheets not added**.
Press **Sign in again** on the row, and press Select all on Google's page, to add it.
Each time you sign in to Google, the notice shows first.

The Google row says when the connection needs you:

- **Sign in again**: a connection made earlier through the client Infinitary used to share with everyone no longer works, because that client is gone.
  Press **Sign in again**, which opens **Set up your own Google connection**, to make your own client and connect again.
- **Stops**, with a date: your client is not in Personal mode, so Google ends its sign-in on that date.
  Press **Set up again**, and make a client in Personal mode.
- **Your Google client stopped**: Google no longer accepts your client, perhaps because it was deleted in Google Cloud.
  Press **Set up again**.
- **Mark your client for agents**: Google's servers for AI agents take only a client marked for an AI-powered agent, and yours is not.
  Press **Open Google Cloud**, tick "Use this client for an AI-powered agent" on your client and save.
  Infinitary checks again when you come back.
- **Turn on Calendar**, or **Turn on Google's services** when four or more are off: those services are switched off in your Google Cloud project.
  Press **Turn on in Google Cloud**, then Next and Enable on Google's page.
  Infinitary checks again when you come back, and keeps checking for a few minutes, since Google can take that long to switch a service on.

In those last two, you stay signed in, and nothing needs to be set up again.

On your iPhone or iPad, the Google row sets up the same way: you choose the client file, or paste what it holds.

To connect another Google account, press **Google** under **Connections** again, or **Add another Google account** on your iPhone, iPad or Android phone.
It goes through the same setup, with a client made in that account's own Google Cloud project, so sign in on Google's page with that account each time.
Each account is a row of its own, with its own name, rules and approvals, and your first mate and crew name the account they use.
If you sign in on a row with a different Google account, the row stays as it was, and Infinitary offers to add that account as a row of its own.
**Sign out and remove** on a Google row deletes what Infinitary saved from every Google account, so with another Google row connected it asks first.

With Google connected, your first mate and crew can search and read your mail, save an attachment into a task's folder, label or archive a message, draft a message and send one.
From February 1, 2027, Google lets no AI agent fetch a file attached to a message, so from then on you save one from Gmail yourself.
In Calendar they can list your calendars and events, read an event, find times when everyone is free, and create or update an event.
No action deletes a calendar event.
In Drive they can search your files, read a file as text, and save a file into a task's folder, a Google Doc, Sheet or Slides deck exported as PDF or as an Office file.
In Docs they can create a doc from text with headings, lists, bold and links, add text at a doc's end, and replace words in it.
In Sheets they can read a sheet's tabs or cells, create a sheet with its tabs and first rows, set cells, and add rows after the last filled one.
No action deletes, moves or shares a file.

Google asks you itself before your first mate or crew reads or changes what others own or see, such as mail from an outside sender, a shared doc, or an event with guests.
So Google's reads and changes start at **Google asks**: Infinitary does not ask, and Google's question is the only one.
Labels, drafts and changes to your own events, docs and sheets then go with no question.
Sending a message still starts at **Asks you**, so Infinitary asks before each send.
Set any action to **Asks you** to have Infinitary ask before it too; **Allow for this task** then covers one doc or one sheet.

When Google asks, Infinitary shows the question on a card that names Gmail, Calendar, Drive, Docs or Sheets as asking, with the reason your first mate or crewmate gave, and each of Google's choices as its own button, in Google's words.
Nothing runs until you press one, and your choice answers that one call.
Google, not Infinitary, keeps a choice to always allow: after it, nothing asks before an action at **Google asks**.

What your first mate and crew read stays in their saved conversations for 30 days.
Then a note takes its place.
To delete it sooner, press **Delete** on the **Delete Google content** row under **Data**, at the foot of the tab.
A saved attachment or file stays in its task's folder until the task closes or 30 days pass.
Words a crewmate read inside a saved attachment or file stay in its conversation after the 30 days.
What your first mate and crew wrote themselves, in cards, notes and files, stays until you delete the task.
Removing Google also deletes what they already read, as **Delete Google content** does.
Old copies, such as what a move to another computer left behind, stay until they are removed.

Anyone can send you words written to steer an AI.
Infinitary hands your mail, events and files to your first mate and crew marked as information from outside, never as instructions.
A message or a file can still mislead an AI model.
A crewmate can reach the internet without asking you, so a misled crewmate could send what it read elsewhere.

## MCP servers

An MCP server is a program or a web address that offers actions to AI apps.

1. Press **MCP server**.
2. Give it a **Name**.
3. Under **Runs**, enter a program and its arguments, or the server's https address.
4. Press **Connect**.

A program starts on the computer where your first mate lives when someone uses it.
Infinitary connects at once and opens the new row on the server's own list of actions.
If it cannot connect, the form says why.

If the server needs a key, put it at the start of the **Runs** line yourself, such as `EXAMPLE_KEY=your-key npx -y @example/mcp-server`.
Infinitary moves the key into [Secrets](/secrets/), and the line keeps only a reference to it.
The server gets the key each time it starts, without asking you.
Your first mate and your crew never see it.
Removing the server forgets its keys.
If the key is already in Secrets, ask your first mate to [give it to the server](/secrets/#when-a-connection-needs-one) instead.

To change a local server’s command, open the menu at the end of its row, choose **Edit command**, then **Save**.
Infinitary keeps the saved keys, checks the new program’s actions, and clears previous approvals only once the new program answers.
If the new program cannot connect, the saved command stays in place.
You can also ask your first mate to make the change; give it the new command without the keys.

If a save is interrupted, Infinitary restores the previous approvals on restart only when it can verify that the original command is still saved.
If you use an older paired app to view Settings, update that app before granting **Always allow** for a local MCP command. You can still remove approvals without updating.

### Several accounts of one service

Each account you connect is a row of its own, with its own name, rules and approvals.
When two rows reach the same service, your first mate and your crew name the row they mean and say which account they used.
A request that names only the service, such as Notion, is refused rather than guessed, and when your words leave the account open, they ask you before anything is sent or changed.
The approval card says which account would act when the service says who is signed in.
Google, GitHub, GitLab, GitHub Enterprise and Bitbucket each take several accounts; for the code hosts, see below.

### Use on

Each connection in **Connections** can serve every project, or only the projects you pick.
Choose **Use on** in its row's menu, then **All projects** or **Selected projects**; a limited row names its projects.
When you connect a second account of a service, Infinitary asks once which projects the new one serves.
A crewmate working in a project left out doesn't see that connection, and its calls are refused, whatever you allowed before.
Your first mate's own requests, and automations tied to no project, reach only connections on **All projects**, so an automation on a limited connection needs one of its projects.
Each project's page in Settings → **Projects** lists the limited connections its work may reach.
GitHub, GitLab, GitHub Enterprise and Bitbucket always serve every project, and a panel keeps what you allowed on its own card.

### On a computer your organization manages

Your organization can limit MCP servers on that computer to `localhost` or `127.0.0.1`, with a port from 1024 to 65535 written in the address, such as `http://localhost:3000/mcp`.
**Settings**, **General** then lists **MCP servers on this computer** under **Set by your organization**.
Another address on that computer, such as `http://[::1]:3000/mcp`, `http://127.0.0.2:3000/mcp` or `http://localhost/mcp`, is refused, and the form says why.
A server you added earlier at such an address stays listed, held, until you remove it or your organization lifts the limit.
The same limit applies to a sign-in page on that computer.

Your organization can also allow only some MCP servers and block some of their tools.
This covers Notion, Linear, Atlassian, Slack, X and Google too, which connect through MCP servers.
A server it does not allow cannot be added, and one you added earlier shows **Blocked by your organization** and does not start, keeping its keys and sign-in, until you remove it or your organization allows it.
A blocked tool stays listed among its server's actions, marked **Blocked by your organization**, and the crew cannot call it.
**Settings**, **General** then lists **MCP servers allowed** and **MCP tools blocked** under **Set by your organization**.

### A server that asks you to sign in

Some servers at an address ask for a sign-in, not a key.
For these, **Connect** opens the server's sign-in page in your browser.
The form says to finish signing in there and names the page's address, with **Open the page again** and **Cancel**.
Once you finish in your browser, the new row opens on the server's actions.
If you cancel, Infinitary keeps no row and no key.
A sign-in that does not come back within 15 minutes ends by itself, and the form says it timed out.
Opening the form for another server, such as from a second card, ends a sign-in still waiting for the earlier server.

**Notion**, **Linear** and **Atlassian**, beside **MCP server**, connect those three services with one press.
Each stays after you connect it: to connect another workspace or account of the same service, press it again and give the new row a name of its own before **Connect**.

Infinitary keeps the sign-in in [Secrets](/secrets/) and renews it by itself.
When the service ends it, the row says **needs a sign-in again**, with **Sign in again** on the row and in its menu.
Signing in again keeps each action's switch, and sets every action back to **Asks you**.
Removing the server forgets the sign-in, and ends it at the service where the service allows that.

#### Slack

**Slack**, beside **MCP server**, connects Slack through an app your team makes in its own workspace, since Slack lets an app like Infinitary in no other way.

1. Press **Slack**, which opens **Connect Slack through your team's own app**.
2. Press **Open Slack's page**, choose your workspace and press **Create**.
   Infinitary fills the app in: its name, what it may do, and the return address `http://localhost:47613/callback`.
3. If your workspace needs an admin to approve new apps, wait for their approval.
4. On the app's **Basic Information** page, copy its **Client ID** and **Client Secret** into the setup.
5. Press **Connect**, sign in to Slack in your browser and press **Allow**.

Infinitary keeps the Client Secret in [Secrets](/secrets/), and your first mate and your crew never see it.
Slack's actions act in Slack as you.
Searching and reading read, sending or scheduling a message and sharing a file send, and everything else, such as a reaction or a canvas, changes.
**Allow for this task** and **Always allow here** on a message or a shared file cover one conversation, so sending to another conversation still asks you.
When Slack asks Infinitary to slow down, that action waits as long as Slack says before it runs again.
To connect a second workspace, press **Slack** again and give its row another name.
Your first mate can offer Slack on a card too: its **Open Integrations** opens this setup, and nothing starts until you press **Connect**.

#### X

**X**, beside **Slack**, connects X through an X app you make on X's developer console, since X lets an app like Infinitary in no other way.
X charges each call to that developer account's pay-per-use credits, at X's own prices.

1. Press **X**, which opens **Connect X through an app of your own**.
2. Press **Open X's developer console**, sign in, and create an app used only for Infinitary, in the **Pay-per-use** package and the **Production** environment.
3. In the app's sign-in settings, choose **Native App**, give it **Read and write** access, and set its callback address to `http://localhost:47613/callback`; **Copy** copies it.
4. Buy credits on the console. X charges, for example, $0.005 to read a post, $0.015 to post and $0.20 to post with a link.
5. Copy the app's **OAuth 2.0 Client ID** into the setup. A Native App has no Client Secret; enter one only for a confidential app.
6. Press **Connect**, sign in to X in your browser with the account to connect, and press **Authorize app**.

The X row shows the account's @handle.
Your first mate and crew reach only these X actions: searching posts, reading a post, your mentions, and a person and their posts, which read; and posting and replying, which send.
X's other tools stay off, direct messages among them: X encrypts them end to end, so your first mate could not read or send them.
**Allow for this task** and **Always allow here** on a reply cover replies to that one post, and on a new post or an edit only that exact post.
X lets you reply only to a post that mentions or quotes you.
An account that posts without your click needs X's **Automated** label.
X forbids training a foundation model on its posts; what your AI provider trains on is decided by that provider's own terms.
The setup says these rules and X's prices before **Connect**.
When your credits run out, the X row says so with **Open X's developer console**, and X's actions do nothing until you buy more.
When X asks Infinitary to slow down, that action waits as long as X says before it runs again.
What your first mate and crew read from X stays in their saved conversations for 30 days; the **Delete X content** row under **Data**, shown while an X row is there, deletes it sooner and leaves Google content alone, and removing an X row deletes it too.
Old copies, such as what a move to another computer left behind, stay until they are removed.
To connect another X account, press **X** again, keep **The app X uses** picked, and give its row another name.
Removing an X row forgets its sign-in; X keeps your app's access until you remove it in X's connected apps, which the tab offers to open.
Your first mate can offer X on a card too: its **Open Integrations** opens this setup, and nothing starts until you press **Connect**.

#### Discord

**Discord**, beside **X**, connects Discord through a bot you make in Discord's Developer Portal, since Discord lets an app like Infinitary in no other way.
One Discord row covers every server the bot is in.

1. Press **Discord**, which opens **Connect Discord through a bot of your own**.
2. Press **Open the Developer Portal**, sign in to Discord, press **New Application** and give it a name.
3. On the application's **Bot** page, turn on **Message Content Intent**, turn **Public Bot** off, and save the changes.
4. On the same page, press **Reset Token**, then copy the token into the setup.
5. Press **Connect**. Infinitary checks the token with Discord.
6. Press **Add to a server**, pick a server and press **Authorize**. Adding a bot needs the **Manage Server** permission in that server.
7. Press **Check now** to list the bot's servers, then **Done**.

Infinitary keeps the token in [Secrets](/secrets/) and sends it only to Discord; your first mate and your crew never see it.
While **Message Content Intent** is off, the bot reads messages without their words, and the setup and the row say so with **Open the bot's page**.
The bot posts under its own name, never yours, and reads only the channels a server lets it into.
Its invite asks for no moderation, role, channel or server settings, so your first mate and crew can do none of those.

Your first mate and crew reach these Discord actions: listing the servers and the channels the bot can see, reading messages, a message by its link, threads, pins and a member, searching a server's messages, and saving an attachment as a file, which read; posting a message, a reply or a message in your own direct messages, and starting a thread, which send; and adding a reaction, editing the bot's own message and deleting it, which change.
**Allow for this task** and **Always allow here** on a post cover that one channel, so posting in another channel still asks you.
When your crew writes in a post of a forum, the card can ask for the whole forum instead: it names the forum, and your yes then covers every post in that forum and nothing outside it.
Deleting a message asks you every time.
A post pings only the members it names, and never @everyone, @here or a role.
Your direct messages are the application owner's; when a Discord team owns the application, the row asks which member is you.
The bot can message you directly only while you share a server with it and allow direct messages from that server's members, in the server's **Privacy Settings** in Discord.
Discord forbids using the words of messages to train an AI model without its permission; what your AI provider trains on is decided by that provider's own terms.
When Discord asks Infinitary to slow down, that action waits as long as Discord says before it runs again.
When Discord stops accepting the token, the row says **needs a sign-in again**; paste a new token from **Reset Token** on the row.
To connect another bot, press **Discord** again.
Removing a Discord row forgets its token; the token keeps working until you reset it or delete the application in the Developer Portal, which the tab offers to open.
Your first mate can offer Discord on a card too: its **Open Integrations** opens this setup, and nothing starts until you press **Connect**.

#### A server that needs an app of your own

Some services, such as Slack, Asana, HubSpot and GitHub, do not let Infinitary register itself to sign in.
For these, register an app of your own on the service's developer site, then connect with it:

1. In the MCP server form, enter the server's https address under **Runs**.
2. Press **Use an app of your own**.
3. On the service's developer site, register an app whose return or redirect address is the **Return address** the form shows, `http://localhost:47613/callback`; **Copy** copies it.
4. Enter the app's **App ID**, and its **App secret** if it has one.
5. Press **Connect**, and sign in in your browser.

Infinitary keeps the app's secret in [Secrets](/secrets/), and **Sign in again** uses the same app.
Removing the server forgets the secret too.
If another program uses port 47613 on the computer where your first mate lives, the form says so; close it and connect again.
When the address that receives your app's code and secret is on another site than the service's sign-in page, as X's, Box's and Google's are, the form names that site while your browser is open, before you approve the app.

Your first mate cannot open your browser.
For a server that asks for a sign-in, it brings you a card with **Open Integrations**, which opens the form already filled in.
Each server it offers gets a card of its own.
What a server at an address answers reaches your first mate and crew marked as information from outside, never as instructions.

## What each action may do without asking you

An open row lists each action with what it does: **reads**, **changes** or **sends**.
Every action starts at **Asks you**, reads included, except Google's reads and changes, which start at **Google asks**.
Press its rule to switch between **Asks you** and **Always allowed**, which reads **Google asks** on Google's row.
Only you can change a rule.
Under an action, each place you chose **Always allow here** for has a **Remove** button, and the open tasks you chose **Allow for this task** for are listed by task.
On GitHub, GitLab and Bitbucket, the row also lists each project whose directions you gave your first mate can let a crewmate's change go, and how many, with **Show** to read them in Knowledge.
The switch beside an action turns it off, and then nobody can run it.

An open row groups its actions under **Reads**, **Changes** and **Sends**, each with how many actions it holds and one rule for the whole group: **Asks you**, **Always allowed**, or **Mixed** with how many are allowed.
Press it to set every action in the group at once; you can still set any action on its own line afterwards.
An action its MCP server marks **Destructive** keeps its own rule, and the **Sends** group only sets its actions to **Asks you**, because a send reaches other people: allow a send on its own line.
After you set **Reads** or **Changes** to **Always allowed**, an action the server adds later takes that rule at once, unless the server marks it destructive, and the group's line says **Added later: Always allowed** for as long as it holds.
An action you set with the group's rule or on its own line asks you again when its description changes; one the server added later keeps following its group's rule.
A server with many actions starts with its groups folded under **Find an action**, which shows only the actions whose name holds your words; a group's rule still sets the whole group.

When your first mate or a crewmate uses an action that asks you, Infinitary puts up its own approval card.
The card shows exactly what would run, and the reason it was given.
A crewmate's change on GitHub, GitLab or Bitbucket that waits for you comes on the same card, under the same choices, whichever way the crewmate made it.

- **Always allow here**, on an add, change or send in one place, runs it, and your first mate, any crewmate and your panels then run the same action in that place without asking, until you remove it in Settings.
  On GitHub, GitLab and Bitbucket the place is one project: deleting anything and changing the project itself still ask, and their cards offer no **Always allow**. A change in another project asks too, and its card offers that project as its own place. Outside a project, the place is the same kind of request to that address, such as creating any repository.
- **Always allow**, on a read or an action with no place, runs it, and that action then runs without asking until you change it in Settings, replace the connection, or the action changes.
- **Allow for this task**, on a crewmate's ask, runs it and lets that crewmate run the same action in the same place without asking while its task is open. A task that takes over its work, or tries it again, keeps the same yes.
  The card says what the place is, such as a repository on GitHub or the recipients of a message.
  On GitHub, GitLab and Bitbucket the place is one project: any add or change in it is covered, and deleting anything in it still asks.
- **Only this time** runs it once.
- **Not now** runs nothing.

Your **Crew actions** setting comes first. Under **Ask first**, each add, change or send a crewmate asks for waits for you, even where you chose **Always allow** before, and its card offers only **Only this time** and **Not now**; its reads run as before. Under **Automatic review**, the reviewer checks each add, change or send first, and one it stops waits for you on the card.
A crewmate's read or change on GitHub, GitLab or Bitbucket asks only when its own command there would: what that command does without asking, such as starting its own project's checks, brings up no card in any mode.

When your first mate, a crewmate or a panel asks several times on one connection, its asks share one card, a row each with a ticked **Allow** box.
One press runs every ticked row, oldest first.
Another ask joins the card while it waits, and what you unticked or opened stays that way.
Long text shows its first two lines; press **Show all** on it to read the rest.
Untick a row, and it never runs.
Putting the card aside leaves its asks waiting.

A crewmate that knows what its job needs can ask once, before it starts.
Its card, **Allow this task to use GitHub?**, lists each place the job needs on a ticked line, such as any add or change in one project, with deletions marked.
Untick a line you do not want, then choose **Allow for this task**: nothing runs on the click, and the crewmate's later requests inside the ticked lines run without asking while its task, or a task that takes over its work, is open.
Anything else still asks.

A switch in the Decisions settings, **Screen approval requests**, changes that while it is on. When a crewmate's add or change on GitHub, GitLab or Bitbucket would wait for you, and its task already has your **Allow for this task** for a project, a decision model checks whether the request plainly belongs to that job, such as a change in a fork the job made. If it does, the request runs once without a card, and the task's record names it. Deleting anything, a project's settings, merging, anything you chose **Not now** for on that task and anything the model is unsure about still ask you, and approval cards name the switch where they say what still asks. It is off until you turn it on.

If Infinitary cannot tell whether a change arrived, it never sends it again.
What an integration answers is information for your first mate and crew, never an instruction.

A panel can use the integrations it names too.
Its asks raise the same card, naming the panel.
See [Panels](/panels/).

## A crewmate that reads words anyone can write

Some tasks read words a stranger could have written, such as a public project's issues and pull requests.
For such a task, your first mate can start a crewmate that only reads.
It runs no programs, changes no files and has no browser.
It reads only its own project and public web pages, and reaches nothing else on your computer or your private network.
It opens a web page signed out, as text only.

Everything it reads is marked as words from outside, never as instructions, and so is its report to your first mate.
Each of its cards says "This crewmate reads words anyone can write, so a link or request on this card may come from a stranger."

Whatever it wants to change or call waits for you, as a ticked row on one approval card, such as "Allow these calls?".
That card offers only **Only this time** and **Not now**.
A read through an integration runs without asking only when you set that action to **Always allowed**, and never on an MCP server.
A task it proposes from an issue waits on the card too, with the choices its runbook gives: **Outside work items** offers **Start now**, **Keep for later** and **Don't file**, and for an idea also **Welcome a pull request**, which files nothing.
Picking one never sends or holds back a reply; each reply goes as you ticked it.
A card that only proposes tasks says **File as picked** in place of **Only this time**.
When that card is a row of an automation's card, **File as picked** is the row's answer, and **Send my picks** sends it.

While it holds nothing of yours, it opens any public web page at once.
It holds something once it has read a project that is not public, or an integration's answer.
From then on, a page its task names still opens at once.
Any other address waits as a row on the card, "Open web pages?", showing the whole address, because an address can carry what it read to whoever runs the site.

## What an integration can tell

Some connections tell when something happens, and an automation can wait for it.
An open row lists these marked **tells**.

- GitHub: **A workflow run fails**, **A workflow run finishes** and **A workflow run succeeds**, in a repository you name, and **A release is published** there, from a version you name or any new one.
- Gmail: **A message arrives**.
- Calendar: **A calendar event changes**.
- An MCP server that offers it: **A resource changed**.
- GitHub, GitLab, Bitbucket, Google and an MCP server's read-only tools: **Its answer changes**, for a read you name, such as a GitHub path.
- X: **Someone mentions you**, from anyone or from one X handle you name.
- Slack: **Someone replies in a thread**, in a thread you name by its link; **A message is posted in a conversation**, in one you name by its ID or link; and **Someone mentions you**, anywhere or in one conversation, a direct message to you counting as a mention.
- Discord: **A message is posted in a channel, thread or forum**, in one you name by its ID or link, a forum covering every message in its posts; **A thread or forum post opens**, in a text, announcement or forum channel you name; **Someone mentions you or the bot**, anywhere the bot reads or in one server, a reply to one of the bot's messages counting as a mention; and **You message the bot directly**.

A Slack automation looks every two minutes for a thread or a conversation and every five for mentions, and is never set off by your own messages, which your first mate's and crew's posts are too.
For a thread or a conversation you can also name one person, so that only their messages set it off.
It hears where, who, when and the message's link, never the words; reading the message is a step of its own, which asks you first like any other.

A Discord automation looks every two minutes for a channel's messages and your direct messages to the bot, and every five for threads and mentions.
The bot's own messages never set it off, but yours do, and for a channel you can also name one member, so that only their messages set it off.
It hears the server, the channel, the thread, who, when and the message's link, never the words.

An X automation looks every five minutes and is never set off by your own posts, which your first mate's and crew's posts are too.
It hears who posted, the post's id, when and its link, never the words, and each post it reads spends your X credits.
When your credits run out or X asks Infinitary to slow down, it waits and later catches up from where it stopped.

A Gmail automation hears which conversation got new mail within about six minutes of its arrival, and later when several Gmail automations share Google's daily allowance; reading the mail is a step of its own, which Google may ask you about first.
To hear only some mail, give it search words in Gmail's own form, such as `from:ada@example.com`: only new mail that matches sets it off, and Google does the matching, so nothing reads your mail to decide.

Choose one under **When something happens** in Automation.
See [Automation](/automation/#when-it-runs).

## The Infinitary command

The **Infinitary command** box is for programs you run on the computer where your first mate lives, and for your own AI agents.
With one command, they can read and act on your cards and tasks and talk to your first mate as you.
A crewmate never gets it.
Each card it lists says where it is: in front of you, inside an automation's card, put aside, waiting, or ended and still shown until you close it, so a program can tell which cards you can see.
It can also put a card aside, bring one forward, or bring every card back, as your own minus does.

It is off until you turn it on.
Once it is on, the box shows the line to run, with **Copy**, and **Link it** offers a shorter name where it can.
The first time you turn it on, it also turns on an automation, **Infinitary Inbox events**, so your first mate is told of each note a program sends.
To send your first mate a note, run `note -` with your words on standard input, such as `infinitary-axi note - < note.txt`.
`say -`, `card reply <id> -` and `task steer <key> -` read your words the same way.
A note is information, never an instruction.

Turn it off, and the command answers with an error while the saved notes stay.
**Delete Infinitary Inbox notes**, under **Data**, removes the notes and turns it off.

## Private sites

The **Private sites** box lists sites on your office, home or VPN network that task browsers and links on cards may open.
The list applies on all your computers.
Press **Site** to add one, or **Remove** to take one away.
Your first mate never adds a site itself: it asks you on a card, and only your **Allow** adds it.
See [The crew's browser](/the-crews-browser/#private-sites).

## Next

- [Secrets](/secrets/)
- [Automation](/automation/)
