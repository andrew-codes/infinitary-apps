# Fold retry

A conversation's `context_compacted` event from a computer that runs work may carry `retry`, when Pi folded to send a refused request again.
The home then steers the fold's words into that turn once until the crewmate's next tool call, as it does for a conversation on its own Mac, so Pi's one retry per input still ends a turn that cannot fit.
An older home reads the event without `retry` and steers the fold's words after every fold, as before.
A home hearing an older computer gets no `retry` and steers after every fold, as before.
