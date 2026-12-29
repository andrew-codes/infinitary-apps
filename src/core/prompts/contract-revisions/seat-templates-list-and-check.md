# Every seat's served call templates are listed, and a check reads them

INF-16308 found that `reply-alone-needs-no-title.md` made emit's `body` words 68 characters, past `TEMPLATE_PLACEHOLDER_MAX` (64), so a first mate on commands was shown `--body "<body>"` and the rule reached it nowhere.
`node scripts/served-sentences.ts` read tool descriptions and bridged command help, never a call template, so that revision listed the words as kept.

What changes is how the project checks served text; no seat is served different words.

- `src/core/axi/seatTemplates.generated.txt`, written by `node scripts/generate-seat-templates.ts`, lists the call templates a crewmate and the first mate are served on commands, and each field whose description a template shows as its bare name, with the description's length.
- `src/core/axi/seatCommands.test.ts` fails when the built templates differ from the list and names each such field newly shown as its bare name.
- `node scripts/served-sentences.ts` now lists template lines too, under "call template", so a revision shows them.

No served sentence is removed or altered.
