# The reply alone's rules show in the first mate's emit template

INF-16308's Claude round found it, and INF-16635 fixes it.
A first mate on commands is served a field's description only as that field's placeholder in its verb's call template, and a placeholder takes a description word for word only up to 64 characters (`templatePlaceholder`).
`reply-alone-needs-no-title.md` worded `body`'s description "Leave it and title out to write only reply; the card stays as it is.", 68 characters, so emit's template showed `--body "<body>"`, and the rule was served to a first mate on commands nowhere before its first call.
A Claude first mate on commands then sent the card's own title and body with every sign-off and settle reply, and the host refused that call ("signs_off and settles go on a reply alone"): the sign-off cases passed 0 of 6 at that version against 6 of 6 at the version before it.

What the first mate is now served:

- `body`'s description, the rule's one home, reads again "Leave it out to write only reply; the card stays as it is.", so emit's template shows it as `--body "<Leave it out to write only reply; the card stays as it is.>"`.
- The first mate's `title` has a description of its own, "Short sentence-case title; a reply alone may leave it out.", the one home of the rule that a reply alone needs no title; emit's template shows it as `--title "<Short sentence-case title; a reply alone may leave it out.>"`.
  Every crewmate's `title` keeps "Short sentence-case title" and stays required.
- Title stays optional in the first mate's schema, and a card with a body and no title is still refused, as `reply-alone-needs-no-title.md` says.

On typed tools the first mate's fixed context grows by about 6 tokens (23 characters: 33 added to title's description, 10 taken from body's; characters / 4).
On commands the emit template grows by about 22 tokens (87 characters: the two placeholders).

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. tool emit_card · body
   - Before: Leave it and title out to write only reply; the card stays as it is.
   - After: Leave it out to write only reply; the card stays as it is.
   - Mark: kept, with "and title" moved to title's own description: a reply alone still leaves body out and keeps the card as it is.
2. tool emit_card · title
   - Before: Short sentence-case title
   - After: Short sentence-case title; a reply alone may leave it out.
   - Mark: kept, with the reply alone's rule added.
