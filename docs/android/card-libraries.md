# A card's code library and binary files on Android

A card's code library and binary files (`docs/card-authoring.md`, "Code and binary files by reference") come a piece at a time through `inf:cards:library`,
only for names the body carries.
The page reads each library,
checks it against its name and pins its hash before it shows the body,
and reads a binary file when the body's script asks with `inf.bytes(src)`.
The page keeps them in memory while it is open and reads them again when the card is opened again;
a library it cannot read leaves the card's Retry line,
also when the reading failed while another tab showed.
