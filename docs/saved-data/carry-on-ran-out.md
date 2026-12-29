# The spent allowance a waiting move goes off

A carry-on move that waits for its crewmate's turn (`docs/saved-data-compatibility.md`) may keep an optional `ranOut` in `model_switch`: the spent allowance the move goes off.
It only words the move's lines.
A build before it strips it and writes the lines without the allowance.
The format revision stays at 1.
