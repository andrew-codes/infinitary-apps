# A custom model's provider name

A custom connection's model line gains an optional `providerName`, the provider the usage report names for that model, on `inf:accounts:custom:prepare`, `inf:accounts:custom:connect`, every custom connection view and a connection file's model lines.
A model turn's usage adds an optional `providerName`: that stated name, else `anthropic` or `openai` from the connection's protocol, set by the computer that runs the work.
A computer that runs work without this change drops the line's name when it saves the connection, and sends no name with a turn, so the report names the connection's own id for that turn.
An older home ignores the turn's field.
