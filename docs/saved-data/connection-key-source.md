# A connection's copy of a kept secret

A key copied from a kept secret (`docs/secrets.md`, "Handing a kept secret to a connection") is a vault record with `forProgram: true` and `source`, that secret's reference and version.
Records written before have no `source`, read the same, and are no secret's copy.
An older build opens a record that has one and starts the program with it, but a Replace there leaves the copy at its earlier value.
That build refuses a recovery archive holding one, since it reads an entry's fields as a closed list; an archive whose entries have no `source` it reads as before.
