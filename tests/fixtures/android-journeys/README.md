# Android journey failure reports

Each `.xml` file is an unchanged JUnit report the Android plugin wrote for one failed emulator journey, read from the `android-journeys-job-<n>` artifact of an `android.yml` run.

- `shortcuts-title.xml`: `ShortcutsJourney` on the `compact` emulator, run [49699067188](https://github.com/infinitary-labs/infinitary-apps/actions/runs/49699067188), artifact `16955171519`; a build that skipped the placed card shortcut's retitle on purpose, so the journey's comparison failure escapes `<` and `>`.
- `fold-screen-dump.xml`: `FoldJourney` on the `foldable` emulator, run [49699701646](https://github.com/infinitary-labs/infinitary-apps/actions/runs/49699701646), artifact `16954517792`, from a short-lived diagnostic branch; its message carries the screen's dump (`dump()` in `Journey.kt`).
- `panels-log-export.xml`: `PanelsTabJourney` on the `tablet` emulator, run [49705836560](https://github.com/infinitary-labs/infinitary-apps/actions/runs/49705836560), artifact `16958600626`; a diagnostic build failed it on purpose with the device's log in its message, which the report holds at 65,536 characters.
- `cards-share-adb-drop.xml`: `CardsShareJourney` on the `compact` emulator, run [50662855615](https://github.com/infinitary-labs/infinitary-apps/actions/runs/50662855615), artifact `17381143311`; the emulator's adb link dropped mid-test, so the report holds the journey's `Test failed with status -1` and the plugin's own `testRunFailed` test.

`track-devices-drop.txt` is the unchanged output of `adb track-devices` (adb 1.0.41, platform-tools 37.0.3) on a hosted `ubuntu-24.04` runner while `CardsShareJourney` ran on the `compact` emulator and a short-lived diagnostic branch restarted the emulator's `adbd` mid-test, run [50672844772](https://github.com/infinitary-labs/infinitary-apps/actions/runs/50672844772), artifact `17385062962`: five lists, the emulator online, offline, gone, offline and online again.
The runner read them at the times `tests/android-journeys.test.ts` gives, from that run's `CardsShareJourney/adb-link/device-lists.txt`; the same branch's second job, whose host reconnected the emulator instead, printed the same bytes.

`scene-tier-instrument.txt` is the unchanged raw output of `am instrument -w -r` for `SceneTierJourney` on the `phone-mid` emulator, kept as `instrument.txt` in run [51159990370](https://github.com/infinitary-labs/infinitary-apps/actions/runs/51159990370), artifact `17589333677`, whose loopback bridge listened at the wrong loopback address, so its one test failed at the join.
