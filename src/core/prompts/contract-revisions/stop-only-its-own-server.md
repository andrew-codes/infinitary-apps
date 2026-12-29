# Stop only its own server

Outside request #881: a crewmate stopped its dev server by ending every process on its port, which also ended Infinitary, whose process held the task browser's connection to that server.
Outside request #772: a stop of every `node.exe` by name ended an Infinitary run from its source.

The one served home is `CREWMATE_STOPS_LINE` in `src/core/pi/piResources.ts`, served to every crewmate whose shell has the stops command.
A crewmate is now told to stop a server only by its job id, its registered stop or its listener alone, with the command that lists only the listener, and never by program name or every process on its port.
This adds about 60 tokens by the app's characters-per-four estimate; the first mate's fixed prompt is unchanged.

## Served sentence ledger

- Added: Stop a server only by its job id, its registered stop or its listener alone (such as `lsof -tiTCP:<port> -sTCP:LISTEN`), never by program name or every process on its port, which can end Infinitary or another task's work.

No served sentence is removed or altered.
