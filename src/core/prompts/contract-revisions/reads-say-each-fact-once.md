# The first mate's task overview and card read say each fact once

An approved plan's part: on a measured day the first mate read 684 task overviews and 70 cards, about 1.85M tokens, much of it indentation, empty fields, machine timings and the same card said twice.

The `tasks` by-key overview the first mate reads is the same row with one field a line, no empty field and nothing said twice.
Its note names every field it shortened or left out, each whole with `field`.
A closed task's choice, answers and closing words stay whole in it, as before.
`open_work` with `card` gives the card's words, what its drawings say, its fields, its thread and what each choice does, and its `markup` line names the read for the markup.
`open_work` takes a new optional `markup`, which with `card` answers the body exactly as saved.
What a crewmate reads is unchanged but for one thing:
in the closing choice of an unsafe data reader's card, the reader's words in what a button does or waits for are now marked as reader data, as its label was.
The first mate's reads mark them the same way (`docs/agents-reach.md`).

No served sentence is removed or altered: the prompt, both tools' descriptions and the call templates stay as they were.
The one addition to the tool surface is the `markup` parameter, a boolean with no description, about 7 tokens where a runtime carries the tool's schema and none in the call template.

The rule's one home is the answer itself: each overview's note and each card read's `markup` line name the read for what they leave out.
