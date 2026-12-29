# This computer in a message's blank

A catalog message whose blank can hold this computer gets the catalog's own words for it, never the English `HERE`.
`hereWords()` (`src/shared/deviceNames.ts`) reads them in the language the process speaks:

- `this` is `placeThisComputer`, for a blank mid-sentence.
  Each language words its lines around that one form:
  German's is the dative "diesem Computer",
  so its blank follows a preposition that takes the dative,
  and Czech,
  Polish,
  Russian and Brazilian Portuguese keep theirs where the nominative or accusative reads.
- `This` is `placeThisComputerLead`, for a blank that leads a sentence as its subject, such as "{here} keeps no copy", where German reads "Dieser Computer".

A computer's name fills the same blanks, so a translation reads with either.
`firstMatePlace` gives these words on the first mate's own computer and that computer's name on one that controls it.
`placeOtherComputer` fills the Antigravity sign-in line's blank when the computer a task runs on has no name to show, in the same form as `placeThisComputer`.

`HERE` keeps the English for lines still typed in the code and for what a model reads.
Each language's glossary says where such a blank stands (Terms, "this computer"), and `src/shared/thisComputerLines.test.ts` reads the lines in each language with these fills.
