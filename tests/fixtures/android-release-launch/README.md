# Android release launch readings

Each file comes from the `android-release-bundle-launch` artifact of an `android.yml` run whose `release-launch` job ran `scripts/android-release-launch.ts` on the API 36 `compact` emulator (docs/android-build.md, "The release launch check").

- `fixed-reading.json`: run [50605005028](https://github.com/infinitary-labs/infinitary-apps/actions/runs/50605005028), artifact `17357642574`, with both keep rules in `android/app/proguard-rules.pro`; the walk showed every step and WorkManager's diagnostics work passed.
- `no-keep-rules-reading.json`: run [50605007590](https://github.com/infinitary-labs/infinitary-apps/actions/runs/50605007590), artifact `17357174995`, from a short-lived branch without either keep rule; the app died at its start as build 15 did.
- `room-rule-only-reading.json`: run [50605010827](https://github.com/infinitary-labs/infinitary-apps/actions/runs/50605010827), artifact `17357334693`, from a short-lived branch keeping only Room's rule; every screen showed and the diagnostics work could not make its input merger.
- `uiautomator-crash-reading.json`: run [51978531163](https://github.com/infinitary-labs/infinitary-apps/actions/runs/51978531163), artifact `17923234790`, whose app kept running through every step while the third uiautomator run, process 3916, crashed as it shut down.
  Its `uiautomator` lines come from the same artifact's `logcat.txt`, since the check did not keep them in its reading then.
- `app-native-crash.json`, `web-view-crash.json` and `uiautomator-native-crash.json`: the `crash` and `uiautomator` parts of readings from run [51981186267](https://github.com/infinitary-labs/infinitary-apps/actions/runs/51981186267), artifact `17926505019`, whose short-lived branch made each process crash once the walk had passed: the app's process 3095 and uiautomator's 15640 with a `SIGSEGV`, and 3453, the web view renderer Android started for the app, with `am crash`.
  `web-view-crash.json` leaves out crashpad's encoded dump of the renderer and every uiautomator start but the last.
- `home.xml` and `next-card.xml`: unchanged `step-3.xml` and `step-4.xml` of the first run, the window on Home and after the card pager's next chevron.

Each `reading.json` is unchanged except its `events` buffer, cut to the lines that name `com.getinfinitary.app`, the only lines the check reads there.
