# The first mate's cards take live reads, pictures and files

INF-16652's approved plan, part `first-mate-card-reach`: the captain asked that the first mate's cards "pretty much do everything the crewmate's cards can do".
Until now its `emit_card` had no `reads`, `sql` or `files`, and its body could name no picture, demo, sound, font or data file, since it has no working copy.
This reverses point 7 of INF-5531's plan, which kept live reads to crewmate cards.

## What the first mate is now served

Its `emit_card` takes three more optional parameters, each a list of strings:

- `reads`: the reads its script may `inf.subscribe` to while the card is open, as a panel manifest names them.
- `sql`: the published views its script may query through the sql read while the card is open.
- `files`: files to save, by absolute path in the evidence folder of a task the card names in `task_id` or `related`, as body pictures are.

No served sentence is removed or altered, and the served prompt is unchanged; telling the first mate when to compose a live or picture card belongs to the plan's next part.

Homes: each parameter's description (`CARD_PARAMS.firstmateReads`, `firstmateSql` and `firstmateFiles`, `src/core/prompts/cardContract.ts`).
The rule on which folders a file may come from stays in the host's refusal, which names the folders a card may use (`firstmateEvidenceFile`, `src/core/pi/cardImages.ts`); the rule on which reads and views exist stays in the refusal of `cardReadsOf`.

Cost: the first mate's tool list grows by 454 characters, about 114 tokens on every request (`estimateTokens`, four characters a token).
