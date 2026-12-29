# The app action catalog

`infinitary-app-axi state` lists the app action names, and `state --action <name>` reads one action's value format and who may act.
`infinitary-app-axi change` points to that catalog instead of listing its action names in the command schema.
Command preflight checks the name against the catalog before any command on the line runs, without changing how `ask_id` and `origin` reach the authority check.
