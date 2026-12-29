# Memory on a machine that runs Android journeys

Repo rule: this is how this repository's Android check fits its machines, and no app behavior reads it.

A `journeys` job of `android.yml` runs the emulator,
a test home and the app's build on one hosted machine of 16 GB.
The large shapes give the emulator 8 GB (`scripts/android-devices.ts`), and it comes to hold about 9 GB.
The test home holds about 3 GB, most while it builds the panel library.

Gradle and the Kotlin compiler would stay running after the build and hold 3 to 4 GB more.
The compiler starts only when the app's code has to be compiled,
so a branch that edits Android code needs that room and `main`'s cached build does not.
So `scripts/android-journeys.ts` runs every build with `--no-daemon`, and both end with it.

A machine that runs out is shut down.
Its log ends with "The runner has received a shutdown signal" and names no failed test.
A `journeys` job that ends at its time limit, still in its emulator step and with no log kept,
may be such a machine that stopped answering first.
Some hosted machines keep their swap in memory (`/dev/zram0` in `/proc/swaps`), and those have the least room.
