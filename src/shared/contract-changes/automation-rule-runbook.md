# Automation rule runbook

Adds the optional `runbook` field to an automation rule (`inf:automation:list`, `inf:automation:save`, `inf:automation:state`): the runbook the rule comes with, by the id it serves under and its name, whether that runbook's folder brings it or the first mate tied a rule it made to it, and `builtin` when the runbook is the built-in itself, whose name a side shows in its own words.
The host removes such a rule when its runbook stops serving, and refuses to edit or delete a brought one, naming the runbook.
An older side never reads the field, so it shows the rule as an ordinary one; an edit or delete of a brought rule it sends is refused with words naming the runbook and Settings, Runbooks.
The Heartbeat runbook's rule keeps `brought` as `heartbeat` for a side older than this change.
