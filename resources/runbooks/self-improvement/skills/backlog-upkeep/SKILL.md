---
name: backlog-upkeep
description: The Self-improvement backlog upkeep - read a project's tasks nothing has touched for 14 days and recommend starting, dropping or keeping each, on one decision card. Read when your task is a backlog upkeep run.
---

# Backlog upkeep

The outcome: the project's backlog holds only work that is still real, and work that is ready and still needed starts, without the person reading every old task themselves.

## What you read

Your brief names the project. Read, read-only:

- The project's open tasks whose record nothing has touched for 14 days, with `{{tool:tasks}}`, and for each one its goal, reports and what it waits on.
- The project's code on its main branch, to see whether each task's problem still exists, and the tasks and changes since, to see whether other work already covers it.
- Your automation notes, when your brief hands you them.

Leave out tasks that wait on something outside the project, parents with open parts, and tasks the person stopped or asked to wait: say how many in the card's "Left out and why".

## What you recommend

For each task, recommend one of three:

- start, when its problem still exists, its way is clear, and nothing it needs is missing;
- drop, when other work already did it or replaced it, naming that work;
- keep, when it still needs something: the person's go, an event, or a day.

Never recommend again a start or a drop the person declined on an earlier card unless the new evidence is clearly stronger, and say in its row what changed.

## The card and after

Show one decision card as the `review-card` skill says: the findings are one table, a row per task with its few-word reason and a pick of Start, Drop or Keep, your recommendation outlined; the glance numbers are the tasks read and how many you recommend to start, drop and keep.
With no task to start or drop, the card is a note.
Before you report, rewrite your automation notes: which tasks you read and why each was kept, so the next run reads only what changed.
When the person picks, report their picks word for word, so the first mate starts, drops or keeps each task; then {{tool:report}} finished.
