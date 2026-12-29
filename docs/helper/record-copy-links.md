# Links in a task record's copy

When the first mate's computer copies a task's record from the computer that runs it, neither end follows a link, a Windows junction included (`src/core/files/noFollow.ts`).

- The computer that runs the task sends only plain files it reaches through real folders, and leaves out one a link took the place of after its listing.
- The first mate's computer writes a piece only where every folder above it is a real folder and no link or hard link stands at its name, so a copy never reads or writes a file outside the record.
- A file the first mate's computer refuses is named as held whole for the rest of that copy, so it is sent no more.
- A file the sending computer cannot open refuses the whole copy, which is asked again at the turn's end.
- A computer not yet updated still follows links when it lists its record.
