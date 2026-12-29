# End only a program you started

Outside request #2397: on Linux, a crewmate cleaning up a leftover test ended the test's parent process, which was the person's service manager, so Infinitary and every other crewmate's work stopped.
The app now keeps a process of its own between them (`docs/helper/leftover-parent.md`); the words say what no process can hold, since a crewmate can still end any program by its number.

The one served home is `CREWMATE_STOPS_LINE` in `src/core/pi/piResources.ts`, served to every crewmate whose shell has the stops command, on every system.
This adds about 20 tokens by the app's characters-per-four estimate; the first mate's fixed prompt is unchanged.

## Served sentence ledger

- Added: End only a program you started, by its own number, and never a leftover's parent.

No served sentence is removed or altered.
