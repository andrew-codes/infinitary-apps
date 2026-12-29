# A model check names the program it asked as and the board's new models

`inf:models:check`'s answer may carry two more optional fields in `list` (`src/shared/modelCheck.ts`), and `list` may now come on any `checked` answer, not only a Pi account's.
`client` names the program whose version `clientVersion` is: `codex` or `claude-code`.
`newModels` lists each model of the account's provider that carries the Models board's new mark once the read is in the lists, with its id, its board name and the levels it takes; it is empty when none does.
A view from before reads `clientVersion` as Codex's and shows neither new field, so a Claude check's line there reads as asked as Codex.
A view with this change reads an older home's answer, which has no `client` and no `newModels`, as Codex's version and leaves the new-models line out.
