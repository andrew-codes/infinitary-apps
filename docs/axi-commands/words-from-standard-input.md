# Words from standard input

`infinitary-axi`'s `note`, `say`, `card reply` and `task steer` take their words from standard input when the last argument is `-`, such as `infinitary-axi note - < note.txt`.
The launcher (`resources/axi-bin/infinitary-axi`) has curl read that input itself, and sends `--` ahead of the words, so words that begin with `-` stay words.

- A `-` after an earlier `--` stays a word, and every other command refuses `-` as an unknown flag.
- At a terminal, the launcher first says on stderr how to send the words and how to stop.
- Closed or empty input is refused as no words.
- One request holds 1 MiB as curl encodes it (`REQUEST_MAX`, `src/core/axi/channel.ts`); longer words are refused with exit 2.

`src/core/axi/captainCommands.test.ts` runs the real launcher for each of these but the message at a terminal and closed input,
and sends a seeded run of generated words to check that they arrive exactly as given.
