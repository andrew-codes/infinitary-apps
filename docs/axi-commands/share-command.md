# The share command

`infinitary-share-axi` (`src/core/axi/shareCommands.ts`) shares a panel or runbook of the person's own (`docs/listing-share.md`, "The command").

- `list` names them with their folders, and `check` says what stops a share.
- `draft` and `withdraw` keep a share, or taking one back, for the captain's click.
- `status` follows it, and `finish` goes on with one that stopped after that click.

A missing or malformed flag exits 2 before reaching the app.
A refusal names each file and what to do with exit 1 (`REFUSED`), and never quotes a key.
Only `finish` sends anything, and only what a click already sent for; `draft`, `withdraw` and `status` read GitHub.

A kept answer is worded by `renderReply` (`src/core/axi/keptReply.ts`), as for the integrations and files commands.
The share command's bare form asks the app nothing, so its `status` reads a kept answer.
