# An --input that is the action's input

On a verb with a JSON field named `input`, such as the first mate's use-integration, an `--input` object that names none of the verb's fields is that field's value.
So `--input '{"path":"..."}'` beside `--name` and `--action` runs as the action's input, where it was refused as a key the verb lacks.
An object that names any field of the verb is still the whole call, and one given beside `--input-json` is still refused (`parseAppToolParams`, `src/core/axi/appToolCommands.ts`).
