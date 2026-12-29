# A settings area answers a line for each action, and the computers a line each

The first mate's reads of its own settings and commands brought about 0.4 million tokens a day into its conversation, and the captain approved shorter answers that leave every action, option and figure named and reachable.

What the first mate is now told:

- `app_state`'s description says that `area` answers a line for each action, with its current value and who may act, and that `action` answers one whole: schema, current value and who may act. Before, it said that an area answered every action in full.
- `area` answers those lines: each action's name, tier, whether the first mate may act now, the first sentence of its words and its current value. A line says when the action's page holds more words or a longer value.
- `action` answers the action's whole words, area and tier too.
- `area reads` lists each read on a line, with its args as one type.
- The read `computers.resources` answers a line for each computer and each task on it; its `computer` arg, a name or id, answers that computer whole.
- `<command> <verb> --help <option>` answers that option's every word and names the command's others, and the short help says so.

Home: `app_state`'s own description; the rest is what the answers say themselves.
The fixed context does not grow: the changed sentence is shorter than the one it replaces.

Served sentences removed or altered:

- "Bare: each area's action names; area answers them in full: schemas, current values, who may act (captainAllowed, firstmateAllowed); action answers one's schema, current value and who may act; ..." - dropped: "in full: schemas", since an area no longer answers schemas; the rest is kept, the two field names now beside `action`, which answers them.
