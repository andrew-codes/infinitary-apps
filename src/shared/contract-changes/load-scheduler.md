# Load scheduler

A computer that runs work has a System resource scheduler switch, which turns its heavy-run line on, kept by its home (`docs/heavy-runs.md`, "When the scheduler is off").
The home's `inf:computer:load` order may carry `scheduler`; with `false` the computer's line starts every claim at once, and an absent field leaves it on.
A computer's line answer (`loadSnapshotSchema`) may carry `scheduler: "off"`, and its answer to that order alone, beside `ended` and `placed`, `holds: true` while its line holds a run or a place an app restart ended; the home keeps no `holds` in the readings it passes on.
A computer without this change ignores the field and keeps its line on, so the home grants no load command to tasks there while its switch is off.
A device in the home's list, and the home's own names (`inf:devices:own-name`), may carry `scheduler`, whether that computer's switch is on.
A view whose hello does not list this change is sent both without `scheduler`, since it reads them strictly.
The new request `inf:devices:set-scheduler` turns one computer's switch, the home's own when its id is null; turning it off while runs wait is refused with their count unless the request says to start them.
The new event `device_scheduler` says a computer's switch changed; a view ignores an event type it does not know.
