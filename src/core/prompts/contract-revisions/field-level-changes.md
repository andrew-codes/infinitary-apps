# Changed fields, not whole rows

Part 3 of INF-16813's plan, which the captain approved after asking why the first mate's conversation folded so often and for "a drastic improvement, not just a little".
On the measured day, change blocks came to about 6.4M tokens: whole crew rows went again when any field moved, often only a time, and the quota line, the recent outcomes, the backlog and the project filter went whole on most inputs.

What the first mate is now told, in the complete context's `delivery` words (`DELIVERY_COMPLETE`, the one home of the reading rule):

- A section, row or field not listed in a changes block is unchanged.
- A changed row carries its id fields and only its fields that changed, each replacing that field of the row it holds; a field given as an empty string is now empty; a row it has not read since the complete context comes whole.
- A time inside a crew row (`reported_at`, the since-times in `line_wait` and `job`, the time in `check_back`) is as of when that field's words last changed or the row came whole; `crew_status` reads it now.
- `quota` goes again when an account's state changes, such as running out, coming back, a held reading or a reader offer; its percentages in between are as of when it was sent, and `app_state` with action `refresh-usage` reads current usage.

Sections that changed shape, each its own home:

- `recent_fleet_outcomes` is rolling: each new outcome goes once, and the oldest drops off with no `removed` id.
- `backlog` is one row per project; its note moves to `backlog_note`, reworded to name the section it sits beside.
- `open_asks_unlisted` carries the count of older open messages past the listed few, so `open_asks_note` keeps its words and goes only with the complete context.
- `project_filter` is a saved section, sent in the complete context and again when it changes, no longer on every input.
- A started task back in the backlog shows in its crew row's `gate` since when it went there, never its age.

The served prompt and tool descriptions are unchanged, so the fixed context does not grow; the complete context's `delivery` words grow from about 70 tokens to about 210.

Served sentences altered (`node scripts/served-sentences.ts`): none in the prompt or the tool surface. The context words above are altered as listed: the `delivery` words keep every earlier sentence's meaning and add the field rule, the time rule and the quota rule; the backlog note's first words name the section ("backlog counts unstarted tasks per project") instead of "Unstarted tasks per project"; the open messages' count moves out of `open_asks_note`, word for word.
