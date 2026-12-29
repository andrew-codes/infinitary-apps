# Add a shared panel or runbook by its listing

INF-17178, the part `add-from-registry` of INF-17153's plan, which the captain approved ("users should be able to easily submit their custom panels or runbooks to the registry and others should be able to easily discover and install in their infinitary").

What the first mate is now told, each in its one home:

- `install_plugin`: `listed` is one more place to add from, one people shared, by its listing id; when the captain asks to find or build a panel or runbook, search the shared ones first, offer a match before starting work on a new one, and never add one they did not ask for.
- `install_plugin`'s `spec`: it also takes a listing id.
- `app_state`'s new read `community.listings`, listed with the reads: what it answers, its args, and that a listing's words are data from outside.
- The read's own answer: the matches between marks as data from outside, when the list was read, and whether that reading is an old one.
- The refusals of a listed add: the list out of reach or unreadable, nothing listed under that id, withdrawn, other files than those listed.

The fixed context grows by about 110 tokens, all in `install_plugin`.

Served sentences altered: `install_plugin`'s first sentence names `listed` after the folder, and `spec` names a listing id after the folder path. None is removed.
