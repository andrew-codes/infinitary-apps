# The first mate's templates show the fields its calls guessed

INF-15553's approved plan, part `templates-show-fields`: on a day of the captain's Claude first mate on commands, 33 of 1,442 command lines named a field or flag the verb lacks and ran nothing.
Twenty of them sat in three places: the repository named the other verb's way (update given `repo_id`, create given `repository`), project search given `pattern` or `glob` for its `text` and `names`, and spawn given shape's `runs_on_ask` or `review_of` at the call's top or as flags.
Beside them, 30 of 106 refused calls left out `origin` or `ask_id` where the turn had read several sources, and the call templates of the verbs that take them did not show either.

## What a first mate served commands now reads

While its runtime's switch is on (alpha builds; release builds are unchanged), these call templates in its command list show, in brackets after the flags every call sends, fields its tools already take, under their own names:

- update: `--project` and `--repository`, where a task moves.
- create: `--repo-id`.
- project search: `--names`, `--text` and `--under`.
- spawn: its `--shape` placeholder names `runs_on_ask` and `review_of`, then `...` for shape's other fields: `--shape-json <{runs_on_ask?: string; review_of?: string; ...}>` in place of `--shape <json>`.
- spawn, steer, update, create and settle: `--origin` and `--ask-id`.

The repository keeps two names because the two fields take different values: create's and spawn's `repo_id` is a registered repository's id, and update's `repository` is a repository's name beside its destination `project`, or alone a move within the task's own project.
No field is renamed, no alias is added and no description changes, so a first mate on typed tools is served exactly what it was, and each guessed name is still refused as an unknown flag.

Homes: each verb's entry in the first mate's command table (`SEAT_COMMANDS`, `src/core/axi/seatRegistry.ts`); a name `field.key` there shows a JSON object's own field (`verbCallTemplate`).
Each field's rule stays in its own description, and the source fields' rule stays in the core and in the refusal that states it (`withAskAttribution`).

Cost: the first mate's served command list grows from 21,124 to 21,703 characters, from about 5,281 to 5,426 tokens, so every request carries about 145 more tokens (`estimateTokens`, four characters a token).

No served sentence is removed or altered: only template lines change.
