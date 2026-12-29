---
name: development-review
description: The Self-improvement development review - find what slowed a project's delivery and what it spent over a past window, and propose the fixes worth most, on one decision card. Read when your task is a development review.
---

# The development review

The outcome: the project's changes land sooner and cheaper, because each gap that cost it time, rework or tokens and that nobody owns gets one fix the person chose.
Every proposal fully uses what Infinitary already offers, and nothing is proposed that their setup cannot take.

## What you read

Your brief names the project and the window. Read it whole, read-only:

- The project's tasks of the window, with how each closed, how long it waited and where, what was redone, and its token use and cost by model, with `{{tool:tasks}}` over the window, and the window's spend summary on its first page.
- Its pull requests and their checks, and its main and release runs, through the commands your shell has for where the project lives.
- Its open tasks, so a gap that already has an owner gets no second fix.
- What Infinitary offers, from the app's own user guide: the pages under `docs-site/src/content/docs/` in the Infinitary source your instructions name. Learn what exists there before you propose; never invent a feature.
- Your automation notes, when your brief hands you them.

## What you weigh

Weigh three costs together: time waiting, work redone, and token spend.
Name the top spenders of the window with their share of its spend, by task and by kind of work, and say whether any one stands out; a spender is a finding only when a change would cut it without costing more elsewhere.
Audit the project's pull request and release workflows: a job that ran with nothing to check, a step that waited on something it did not need, or a run that failed for a reason outside the change is a gap like any other.
Time a ready change spends waiting for the person's own merge click is their choice, never a gap.
Count only gaps that still exist now, and give each a measured cost from the window.

## What you propose

For each gap with no owner, propose the one fix that removes its cause, ranked by what it would have saved in the window.
A fix may be a task to build, a standing direction, the project's instructions, an automation or a setting.
Never propose again what the person declined on an earlier card unless the new evidence is clearly stronger, and say on the card what changed.

## The card and after

Show one decision card as the `review-card` skill says, with these glance numbers: changes landed, the waiting nobody owns, the window's estimated spend, and the largest spender's share; draw where the spend went.
With nothing worth a pick, the card is a note.
Before you report, rewrite your automation notes: the window's measures, what you proposed, the person's picks once they come, and what each fix should change by the next run.
When the person picks, report their picks word for word, so the first mate starts or files each one; then {{tool:report}} finished.
