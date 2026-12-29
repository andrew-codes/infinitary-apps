# A models check names the program it asked as and the board's new models

INF-16348's approved plan, part 2: every account's check says what it found in one shape, on the row and in the first mate's `models-check` answer.

What the first mate is now told, in the `models-check` line `app_state` serves under `intelligence`:

- A checked answer may carry `newModels`: each model of the account's provider the Models board marks new, with the levels it takes (none means not in use until given a level), empty when none is new.
- `client` and `clientVersion` name the program whose version the list was asked as: `codex` (Codex leaves out models a newer client needs) or `claude-code` (Claude Code lists only the models its installed version knows).

The line's one home is that catalog line. The fixed context does not change: the catalog is read through `app_state`.

One served sentence is altered, and kept whole otherwise:

- Before: "A checked answer may also carry the Codex client version Codex's list was asked as (Codex leaves out models a newer client needs), when the model catalog Infinitary runs from was published (catalogAt), ..."
- After: "A checked answer may also carry newModels: each model of the account's provider the Models board marks new, with the levels it takes (none means not in use until given a level), empty when none is new; client and clientVersion: the program whose version the list was asked as (codex: Codex leaves out models a newer client needs; claude-code: Claude Code lists only the models its installed version knows); when the model catalog Infinitary runs from was published (catalogAt), ..."
- Mark: kept; the Codex version's reason stays, now beside Claude Code's.
