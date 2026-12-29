# What the first mate has yet to hear of a task

A task's execution record keeps `reportCalls` and `endedHold` in `turn_json`, beside what its last report declared (`docs/report-sort.md`, "Reports that woke nobody").
A record written before has neither: it reads as a task with nothing unheard, and its calls are counted from the next one on.
An older build ignores both fields and drops them the next time it writes that column,
so a task that went through one names no earlier report in its next wake;
the reports themselves stay in its timeline.
A report wake saved in the inbox before carries none of the three facts (`reportCall`, `unheard`, `endedHold`), renders as it did and clears nothing.
