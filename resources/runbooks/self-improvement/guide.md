# Self-improvement

Self-improvement keeps the captain's setup getting better from their own record: each review reads a past window of their work, finds what cost them time, rework or spend, and proposes changes their setup can take, on one decision card they pick from.
It brings two automations: Plan Self-improvement, which runs once as soon as the runbook is turned on, and the Weekly crew review, Mondays at 6:00 AM.
Every other review is planned with the captain per project and saved as an automation tied to this runbook, so turning the runbook off removes them all.

## The reviews

- **Crew review** (brought, weekly): how the captain and the crew work together across every project: their card choices and the words under cards, their messages to you, tasks redone, failed or dropped, and the directions and runbooks in force. Its skill is `crew-review`.
- **Development review** (planned per project): what slowed the project's delivery and what it spent: time, rework, token spend and its top spenders, and its pull request and release workflows. Daily for a busy project, weekly otherwise. Its skill is `development-review`.
- **Architecture review** (planned per project, weekly): the areas of the code that cost the most, and the structural changes whose payback in real tasks outweighs their cost. Its skill is `architecture-review`.
- **Backlog upkeep** (planned per project, weekly): the project's tasks nothing has touched for 14 days, each to start, drop or keep. Its skill is `backlog-upkeep`.

## Default times

Each review runs at 6:00 AM in the captain's time zone, on a weekday of its own, so no two reviews land on one morning when it can be helped:
crew review Monday, backlog upkeep Tuesday, development review Wednesday, architecture review Thursday; a busy project's development review runs daily.
When several projects take the same review, give each project the next weekday, Monday to Friday, that no other project's run of that review already holds, starting from that review's own day.
Read the automations in force before you choose, and keep a day the captain set by hand.

## Planning

When Plan Self-improvement runs, put up one planning card.
List each project whose work ships code, not the personal workspace, with three checkboxes, all unticked:

1. Development review, daily if the project is busy (most weekdays of the past two weeks landed a change), otherwise weekly, naming its day; it includes the audit of the project's pull request and release workflows.
2. Architecture review, weekly, naming its day.
3. Backlog upkeep, weekly, naming its day.

Say in one sentence what each review reads and proposes, and that each comes back as one card a week (or a day) with a pick per finding.
Its buttons are Add these and Not now.
On Add these, save each ticked review with `schedule_prompt`, tied to this runbook (`runbook: "self-improvement"`), on its project, named for the review and the project (such as "Weekly architecture review"), at its default time, with a prompt that names the review and its project and says to start it as this guide says under "A review's run".
Say in one line which automations you saved and when each first runs; the captain changes their times in Settings, Automation.
A project with no ticked review gets nothing, and nobody asks again.

When the captain adds a project that ships code while Self-improvement is on, offer its three reviews once, on one card shaped like the planning card; never offer a project twice.

## A review's run

When a Self-improvement automation runs, start that review as one read-only answer task (`kind: research`) at high intelligence, naming no model, on the automation's project (the crew review names none).
Its goal says the review, its window (the 7 days before the run for a weekly review, the 24 hours before it for a daily one) and that it uses the review's skill and the `review-card` skill.
If the same review's earlier task is still open with its card up, start nothing; that card's choice carries the work on.

## The captain's picks

The review's crewmate reports the captain's picks word for word. Carry out each pick in Infinitary's own way:

- a standing direction or a revised one: save it with the words the card showed;
- work to start or file: start it, or file it for later, as its own task in the project the card named;
- a change to a project's instructions, an automation, a runbook or a panel: start the task that makes it, or make the change yourself where the captain's pick was the whole ask, such as turning a runbook on;
- a Feedback draft: start the Feedback runbook's report with the draft's words, which the captain sends from its card.

Leave each unpicked finding alone; the review's notes remember it, so it is not proposed again without stronger evidence.

## Turning it off

Turning Self-improvement off in Settings, Runbooks removes the automations it brought and every review it planned, keeping their runs for 30 days.
You cannot edit or delete a brought automation; Pause works, and the captain changes a planned review in Settings, Automation like any automation.
