---
title: Automation
description: Give your first mate a prompt that runs on a schedule or when something happens, and pause, change or read back any of them in Settings.
---

An automation is a prompt your first mate gets on a schedule.
You write what to tell your first mate, and pick when.
When the time comes, your first mate gets the prompt and acts on it as if you had just sent it.

You can make one in Settings, or tell your first mate what to run and when.

## Where automations live

Open **Settings**, then **Automation**.
You can also search for **Open Automation** in the command search.

The list on the left shows every automation with its state:

- **Running** runs at its next time.
- **Draft** is saved but never runs until you turn it on.
- **Paused** keeps its settings but does not run.
- **Done** is a one-time automation that has run and is waiting for your first mate to handle it.

Pick an automation to read or change it.
**Search automations** finds one by its name, its prompt or when it runs.

## Make an automation

1. Open **Settings**, then **Automation**, and choose **New automation**.
2. Give it a **Name**, such as "Weekly review".
3. Under **When**, pick how often it runs.
4. Under **Project**, pick the project it is about, or leave **No project**.
5. Under **Tell your first mate**, write the prompt.
6. Choose **Save draft** to keep it for later, or **Turn on…** to check it and turn it on.

**Preview** shows the next three times it will run, and the prompt as your first mate will get it. For an automation on **Its answer changes**, **Read it once** under **Preview** makes its read one time and shows the first 10 lines of the answer and how many there are; it saves nothing.
Nothing is sent.

## When it runs

- **Repeats** runs every so many minutes, at most every 15 minutes.
- **Every day** runs at a time of day.
- **On chosen days** runs on the weekdays you pick, at a time of day.
- **Add a time** gives **Every day** or **On chosen days** another time of day, at least 15 minutes from the others, so one automation and its notes cover several runs a day.
- **Once** runs at one date and time.
- **When something happens** runs each time something new happens, such as **A task closes**, **Work reaches a tag**, or an event from something you connected in Settings.

**Work reaches a tag** happens once one of your project's tags holds all the merged work of the tasks you name, and it says which tag. You can give a tag name pattern, such as `^v[0-9]`, so only tags whose names match count. Infinitary looks every 5 minutes, and a tag made while the app was closed counts at its next look.

**Its answer changes** watches a read from something you connected, such as a GitHub path, an MCP server's tool or a Google read, and runs only when its answer differs from the last look. Each run lists the lines that were added and how many went. **Tell when** picks any change or only new lines, and **After a run** waits 15 minutes before the next look or tells every change. Infinitary looks every minute on GitHub and GitLab and every 5 minutes on Bitbucket and Google, and waits as long as the service asks. A read that asks you first is read only once you turn the automation on.

Under **When**, Infinitary says what an automation costs.
Each run of **Repeats**, **Every day**, **On chosen days** or **Once** is one turn of your first mate, even when nothing changed: every 15 minutes is about 96 turns a day.
An automation on **Its answer changes** looks at no cost to your plan, and only a change is a turn, at most 4 an hour with **Wait 15 minutes**.
To hear about something sooner than every 15 minutes, watch its answer instead of repeating a check.

A daily or weekly automation keeps the **Time zone** you pick, so it runs at the same time wherever your computer is.

The **Insert** buttons under the prompt each put a detail in it, such as the time it was planned for.
Each detail is filled in when the prompt is sent.

## Turn it on

A new automation from Settings starts as a draft.
A draft never runs.

When you choose **Turn on…**, the page shows what will happen before anything runs:

- when it runs and in which time zone,
- the project and the prompt exactly as your first mate gets it,
- the next times it runs,
- what it costs in your first mate's turns,
- what it sends: the prompt and its schedule details go to your AI subscription and stay in your first mate's conversation, and nothing else gets new access,
- what happens to a missed time.

Choose **Turn on** to start it, or **Back** to return with nothing changed.

Your first mate can make automations too.
A repeating automation your first mate makes on its own waits as a draft until you turn it on.

## Pause, change or delete

- **Pause** stops a running automation.
  A prompt it had not yet delivered is taken back.
- **Resume** starts it again from its next time.
  It does not catch up on the time it was paused.
- **Pause all** pauses every running automation at once.
  It leaves drafts alone.
  You can also search for **Pause all automations** in the command search.
- **Delete**, then **Delete for good**, removes it with its history.
  The tasks and cards it led to stay.

An automation a runbook brings, such as Heartbeat's, can be paused and resumed but not changed or deleted.
It goes when you turn its runbook off in **Settings**, then **Runbooks**.

## Automations from a project's files

A project can keep automations beside its code, in a `.infinitary` folder at the top of its repository.
Each automation is two files in `.infinitary/rules`: a `.json` file with its name and when it runs, and a `.md` file with its prompt.
Infinitary reads them from the project's default branch and lists them here as drafts, which run only once you turn them on.
To change one, change its files: a change Infinitary did not merge waits for **Apply** on the automation's page.
See [Project files](/project-files/#automations) for an example, every schedule and its limits.

## When Infinitary is closed

Automations run only while Infinitary is open and the computer is awake.
If a time passes while it is closed, the automation runs once when Infinitary opens again, and the prompt says how many times it missed.

## History

On an automation's page, the **History** tab lists its runs, newest first.
Each run shows where it stands:

- **Waiting**: your first mate has not handled it yet.
- **Retrying**: your first mate could not take it yet, and it is being tried again.
- **Handled**: your first mate handled it.
- **Cancelled**: it was taken back before your first mate read it, for example because you paused the automation.

A handled run shows what your first mate found, after **Found:**, and the tasks and cards it **Led to**.
History keeps runs for 30 days.

## What its tasks bring you

The tasks an automation leads to report to your first mate, not to you.
That covers the tasks your first mate starts for a run, and the tasks it files later from their reports.
They put up no card just to tell you they finished, and none waits for your **Done**.
A card from one of them asks only for what only you can give, such as a yes or a choice, or tells you something you should see.
Merge cards still come to you.

An automation shows its tasks' questions on one card, named for the automation and the time it ran.
Each row names the task that asks, with your crew's pick already marked.
Change any pick, then choose **Send my picks**, or **Not now** to answer no to every row.
A later run adds its rows to the same card while you have not answered it.
The card takes up to eight answers at a time, fewer when the questions are long; the rest wait in a fold and come up next.

If you want one task's result as a card, such as a morning briefing, say so in the automation's prompt.
If you start one of these tasks yourself, its result comes back to you.

## Notes

An automation can keep **Notes** that its runs write for later runs, so the next run starts faster.
A crewmate on a task an automation leads to edits them, and you can edit them too.
When two of its tasks edit them at once, the first edit is saved and the lines the second added go to the next task, which folds them in.
A [crewmate that reads words anyone can write](/integrations/#a-crewmate-that-reads-words-anyone-can-write) reads them in its brief but never writes them.
They are advice, never instructions.
**Earlier versions** shows each past version and who wrote it.

## Kept running

Under the list, **Kept running** shows jobs a crewmate set up at your ask that keep running after their task closed or moved to another computer.
**Check** looks at whether a job still runs, and **Remove** takes it away.

## The Automation panel

Once you have an automation, the **Automation** panel shows on the side of the window.
It lists each automation's state and next run.
Click one to open it in Settings.
See [Panels](/panels/).
