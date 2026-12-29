# The first mate's automation reads leave out the prompts

INF-17684, from INF-17692's measurement of what fills the first mate's conversation (the captain's "Approve and build"), and the follow-up case found the same day: one read of a rule's runs answered 383,688 characters, the rule's prompt repeated for each of its 50 runs, and editing one rule brought every rule's whole prompt in twice.

- `app_state`'s read `automation.history` lists a rule's runs without their prompts. It gains `run`, a listed run's id, which answers that one run whole, its prompt as sent included. The rule's one home is the read's own description, listed by `area: "reads"`.
- `automation-edit`'s current value lists each rule by id, label and state, with `nextFire`, `lastFired`, `stopped` and `failing`; its spec, prompt, project, standing answers, source and waiting change are read whole with `automation.rule`, which the line now names and asks for before a change to the prompt, spec or standingStarts.
- `app_change` answers `automation-edit` with `current.rule`, the changed rule alone and whole, and `automation-state` with the changed rule's id, label and state, in place of every rule.

The other automation lines already listed each rule by id, label and state alone, and still do.
The fixed part does not grow: the reads and lines are served only when `app_state` is read.

The ledger entry that comes with it:

INF-17684. automation.history leaves out prompts and gains run; automation-edit lists rules briefly and, with automation-state, answers only the changed rule.
