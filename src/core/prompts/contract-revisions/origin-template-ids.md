# Call templates say which ids origin takes

INF-16711's Pi first mate round found that a first mate on commands twice passed the id of the card the captain had replied under as a steer's `--origin`, and was refused.
The steer template showed only `--origin "<origin>"`: the field's description is 346 characters, past `TEMPLATE_PLACEHOLDER_MAX` (64), so the template showed its bare name.

What the first mate is now told:

- `origin` carries a JSON Schema `title`, "Automation id, clicked card's id or reporting task key", on `create_task` and on every tool whose origin points at create_task's.
- A call template shows a field's title as its placeholder when the description does not fit and the title does, so the templates for `steer`, `spawn`, `create`, `settle` and `update` read `--origin "<Automation id, clicked card's id or reporting task key>"`.
- A first mate on typed tools reads the same title beside the description in each tool's parameters.

Its one home is the `origin` parameter (`src/core/orchestrator/askAttribution.ts`).
The first mate's fixed context grows by 260 tokens by `tests/firstmate-fixed-context.test.ts`'s count (21,986 to 22,246), under its hard line of 27,275.
`node scripts/served-sentences.ts` lists the five call template lines as altered, each marked:

- steer_crewmate's template: kept; its words are as before, with origin's placeholder now its title.
- spawn_crewmate's template: kept; the same.
- create_task's template: kept; the same.
- update_task's template: kept; the same.
- settle_task's template: kept; the same.
