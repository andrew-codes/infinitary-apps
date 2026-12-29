# schedule_prompt can tie a rule to a runbook

INF-16678's approved plan, part runbook-rules: a built-in or personal runbook may bring automation rules from its own `rules` folder, and a runbook whose rule needs the person's own repository or choices guides the first mate to plan that rule with them.
So that such a planned rule goes when its runbook is turned off, `schedule_prompt` gains one optional top-level parameter, `runbook`: the id of the on runbook whose guide asked for the rule.
The rule's one home is that parameter's description; the core says nothing new.
A tie to a runbook that is not on is refused, and the refusal lists the runbooks that are on.

An edit or a delete of a rule a runbook brought is refused naming that runbook, in place of the Heartbeat-only words; the refusal is a tool answer, not served text.

The new description costs about 25 tokens of the fixed context.
No served sentence is removed or altered.
