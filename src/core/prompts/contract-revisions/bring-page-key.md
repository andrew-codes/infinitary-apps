# A key a website shows is brought by a press

INF-17633, a part of the captain's approved plan INF-17623: the app never relies on the person for a mechanical step it can do itself, and a key a page shows was one the captain copied by hand.
A crewmate now points `bring` at the place its own page answer hid the key in, and the captain's press moves the key into Secrets.

Each rule has one home, all of it read on demand or served with the answer it is about; no fixed context grows, and the first mate's prompt and tools are unchanged:

- `COMMANDS.bring.description` (`src/core/axi/secretsCommands.ts`): the page source's shape, what the card names, what the press checks, and to leave the page as it is.
- `KEYS_HIDDEN_WORDS` (`src/core/browser/crewmateCommands.ts`), under a page answer that hid a key: the command to run, and that a page giving its key only through its own Copy button cannot be moved this way.
- The refusal of a picture of such a page (same file): that `snapshot` says how to keep the key.
- The wake that ends a bring (`secretsBringEndedWords`, `src/core/orchestrator/deliveryWakes.ts`): one set of words for a program, a file and a page.
- Each refusal of a place (`REFUSED`, `src/core/browser/hiddenKeys.ts`; `SECRET_BRING_WORDS`, `src/core/secrets/commandWords.ts`): why, and what to do next.

Added to `bring`'s help: "A key a website shows, which your page answers hide as [key hidden]: --from is {"source":{"page":...}} and nothing else; the card names the site and the words beside the key, and the press reads that place again and keeps it only while the page still shows the same key, so leave the page as it is until you hear."

The altered sentences, each marked:

- Before: "If the task needs it, ask the captain on a card to put it where it goes."
  After: "If the task needs it, keep it in Secrets without reading it: run `infinitary-secrets-axi bring` ..., and the captain's press moves it. A page that gives its key only through its own Copy button cannot be moved this way: ask the captain on a card."
  Dropped as the first step, since the captain no longer carries the key; kept for the Copy button.
- Before: "Read the page with `snapshot` instead, or ask the captain on a card."
  After: "Read the page with `snapshot` instead, which says how to keep that key in Secrets, or ask the captain on a card."
  Kept.
- Before: "... did not run: the program or file changed since the card showed it, and nothing was kept."
  After: "... kept nothing: the program, file or page changed since the card showed it."
  Kept, and true of a page, which never runs.
- Before: "The copy in the other tool is unchanged."
  After: "The source itself is unchanged."
  Kept, and true of a page.
