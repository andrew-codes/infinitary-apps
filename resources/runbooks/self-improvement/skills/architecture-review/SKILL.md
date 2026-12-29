---
name: architecture-review
description: The Self-improvement architecture review - find the areas of a project's code that cost the most and propose the structural changes whose payback in real tasks outweighs their cost, on one decision card. Read when your task is an architecture review.
---

# The architecture review

The outcome: the areas of the project that keep costing the most get cheaper to change, because each structural cause the person chose is removed once, with the patches it made necessary.
Every proposal fully uses what Infinitary already offers, and nothing is proposed that their setup cannot take.

## What you read

Your brief names the project and the window. Read it whole, read-only:

- The project's tasks of the window with what each spent, with `{{tool:tasks}}` over the window, and the changes that landed on its main branch, through git and the commands your shell has for where the project lives.
- Its open and queued tasks, which are tasks a change could still save.
- What Infinitary offers, from the app's own user guide: the pages under `docs-site/src/content/docs/` in the Infinitary source your instructions name.
- Your automation notes, when your brief hands you them: the predictions earlier runs made for each area.

## What you weigh

Find the areas that cost the most: tasks, tokens, time, fixes that repeat, and files that keep changing together.
For each, judge whether a structural cause makes them costly: a rule with two owners, a second path doing one job, or a shape more complex than its job.
Propose a change only when its payback is named in real tasks, done or queued, and outweighs its cost: the tasks it would have saved or will save, the patches it removes in the same change, and what it costs to build and review.
A forecast with no real task behind it is not a payback.
Check each earlier prediction in your notes: say whether that area's tasks got cheaper since its change landed, from the same measures.

## What you propose

Rank the changes by payback over cost, at most four in the open.
Each is a task to build in the project, which removes the patches its change makes unnecessary and keeps each that still guards something, with its reason.
Never propose again what the person declined on an earlier card unless the new evidence is clearly stronger, and say on the card what changed.

## The card and after

Show one decision card as the `review-card` skill says, with these glance numbers: changes read, repeat fixes, causes found and changes proposed; draw the costliest areas.
With nothing worth a pick, the card is a note.
Before you report, rewrite your automation notes: each proposal's area, its measures now and the saving it predicts, and the person's picks once they come.
When the person picks, report their picks word for word, so the first mate starts or files each one; then {{tool:report}} finished.
