# An interrupted first mate turn

An interrupt (`docs/firstmate-runaway-hardening.md`, "The person's stop") writes four things, all optional to a reader:

- The `firstmate-interrupted` setting holds what the turn was on and for how long, until the next turn is served its line.
  `SettingsStore` is its one writer, and a value that does not parse reads as none.
- The lane row of a message the turn was on carries `interrupted` in its `captain-turn` facts and is set aside (`escalated_at`), until Try again removes both.
- The message's saved reply line carries `interrupted` beside its English word.
- The turn's decision record has the outcome `interrupted`, and the seat digest marks the turn.

An older build ignores the setting and the marks.
It serves no row that is set aside, so a held message stays unanswered there until the captain sends it again; an update back to this build offers it as before.
