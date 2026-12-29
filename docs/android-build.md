# Android build

The Android app lives in `android/`, a Gradle project of two modules.
`android/kit` is a plain Kotlin module that builds and tests on any JVM without Android: the phone's wire contract, its words and the facts it reads.
`android/app` is the Jetpack Compose app, package `com.getinfinitary.app`: whatever needs Android, such as resources, colors, Compose and the web views' assets.

## Versions

The versions live in `android/gradle/libs.versions.toml`, and the Gradle wrapper pins its own release and checksum in `android/gradle/wrapper/gradle-wrapper.properties`.
The build needs JDK 17 or later, an Android SDK named by `ANDROID_HOME`, and Go with the NDK while the Tailscale library has no build of its sources ("Tailscale").

- The app runs on Android 10 (API 29) and later, the first release whose System WebView Play updates apart from Android itself.
- It targets API 36, the level Play requires of app updates.
- It compiles against API 37.2, because the Compose release in its bill of materials and `androidx.core` refuse an older one.
- Kotlin, the Android Gradle plugin and Compose's bill of materials (which picks Material 3) are pinned together; a newer Compose release can raise the compile level again.

A fresh clone holds none of the generated files Gradle reads,
so run `pnpm install` at the repository's root first,
which writes them ("Generated files"),
and `node scripts/phone-files.ts` again after changing what they are written from.
From `android/`, `./gradlew :kit:build :app:assembleDebug` builds both modules and `./gradlew :app:testDebugUnitTest` runs the app's tests in Robolectric on the JVM, with no device or emulator.
The same run draws each screen's pictures into `android/app/build/outputs/roborazzi/`, since `android/gradle.properties` turns Roborazzi's recording on; no picture is compared with a kept one.
`PhoneScreensTest` covers joining and the workspace, `PhoneHomeCardScreensTest` covers the Home card stage, and `PhoneSettingsScreensTest` covers Settings and its computer and appearance pages.
All three use `PhoneScreenFixture` for their Compose rule and stand-in session.
`./gradlew :app:connectedDebugAndroidTest` runs the emulator journeys on a running emulator or a connected phone.
`./gradlew :app:fetchJourneyInputs` builds and downloads every file those journeys read with no device, which the Android check's fill on `main` runs after a passing build, with `:app:bundleRelease`, so its Gradle cache holds what the journeys and the release launch check's build read (`docs/testing.md`, "The Android check on request").

## Tailscale

The app links a Go library, `libinfinitary_tailscale.so`, that wraps Tailscale's `tsnet` at the version the desktop's `tailscale-helper` pins (`android/tailscale`; `docs/android.md`, "Tailscale in this app").
`scripts/build-android-tailscale.sh` builds it for arm64-v8a, armeabi-v7a and x86_64 with the Go release `android/tailscale/go.mod` names and NDK 28.2.13676358, linked for 16 KB pages, which Play requires of apps targeting Android 15 and later.
Gradle's `tailscaleLibrary` task runs the script into `android/tailscale/build/jniLibs`, which the app packs; the script keeps a folder built from the same sources, so only a change to them needs Go and the NDK:

```sh
sdkmanager "ndk;$(bash scripts/build-android-tailscale.sh --print-ndk-version)"
```

Its notice, every module it links with each one's license and the Go runtime's, ships in the app as `assets/licenses/tailscale-NOTICE.txt`; `node scripts/generate-tailscale-licenses.ts` writes it beside the desktop helper's, and the desktop's code checks run it with `--check`.
The Android check restores main's build of the library or makes its own (`.github/actions/android-tailscale`), and `node scripts/android-alignment.ts <apk>` refuses an APK whose native library has a LOAD segment aligned below 16 KB, is not stored at a 16 KB boundary (`zipalign -c -P 16`), or lacks the Tailscale library for an ABI.

## Generated files

The same generators that write the iPhone app's files write the Android app's beside them, from the same sources, so the two phones never keep a second copy of the contract, the words or the theme.
Git holds none of them: `pnpm install` writes them, and so does every job that runs Gradle (`docs/testing/phone-files.md`); `.gitattributes` marks each one generated.
`scripts/phone-android.ts` names where each lands and how the generators write Kotlin.

- `scripts/generate-phone-contract.ts` writes `PhoneContract.generated.kt` in the kit, the Kotlin twin of the Swift contract: its constants, request and change names, limits, addresses, SSH commands and the words its facts are told in.
  It also writes the app's `PhoneCardWords.generated.kt`.
- `scripts/generate-messages.ts` writes each catalog language's `strings.xml`, `res/xml/locales_config.xml`, the kit's `PhoneMessages.generated.kt` and its fills table ("Words").
- `scripts/generate-phone-theme.ts` writes the app's `PhoneTheme.generated.kt` and `PhoneGlanceColors.generated.kt`, the kit's `PhoneColorThemes.generated.kt`, and `launch_background` in `res/values/colors.xml` and `res/values-night/colors.xml`, which Android draws before any Kotlin runs.
  The app's theme, `Theme.Infinitary` in `res/values/themes.xml`, gives it to the launch window and, from Android 12, to the splash screen behind the icon, in the phone's own appearance, with bar icons that read on it (`launch_light_bars`); `LaunchWindowTest` reads the theme from the installed package in each appearance.
- `scripts/generate-phone-cards.ts` writes the card and panel hosts and the card catalog file both read their words from into `android/app/src/main/assets/cards/` with the card fonts.
- `scripts/generate-phone-settings.ts` writes the Settings words bundle, `assets/SettingsWords.generated.js`.
- `scripts/generate-phone-scene.ts` and `scripts/generate-phone-conversation.ts` write the scene's data into the app's assets and the shared fixtures into the kit's and the app's test resources.
- `scripts/generate-phone-call-turns.ts` writes the turns of a call and how the window draws them, once, into the iPhone kit's fixtures, which this kit's tests read too.

The web bundles are built for Chromium 120 (`ANDROID_WEBVIEW_TARGET`), the System WebView a phone has after missing two years of updates.
Where that build matches the iPhone's Safari 18 one byte for byte, git keeps it once.

## Words

Every message reaches Android as a string resource, compiled and checked by Android's own resource compiler, in every language the catalog has; Android picks the language from the phone's own setting or the per-app language setting that `locales_config.xml` offers, and lays Arabic out right to left.

- A resource keeps English's kind in every language: a message English words by count is a `<plurals>` everywhere, so a language that words it one way, as Korean does, gives it one `other` form.
- Each blank is `%N$s`, where `N` is the blank's place in English's sorted blanks, so a translation that reorders its words keeps its fills.
- The count is a blank too: the app writes its digits with ICU, as the desktop's `Intl` does, where Java's `%d` would write Arabic in Arabic-Indic digits the desktop never shows.
- In a right-to-left language each blank filled with words,
  a name or a title,
  is set apart in its own direction (`PhoneWords.apart`,
  U+2068 to U+2069),
  as the iPhone's `String(format:)` does,
  so an Arabic line that opens with an English name still reads right to left;
  a count,
  words all in Arabic,
  and what holds only a number or a time stay bare.
  An Arabic message whose own first letter is not Arabic, such as one that opens with Infinitary's name, is led by a right-to-left mark (U+200F), so it reads right to left among written words too.
  Words that leave the phone, such as a quoted note, carry no such marks.
- Words that a person,
  the first mate or the crew wrote,
  and the names they gave things,
  take their direction from their own first letter,
  and from left to right when they hold none,
  as all the iPhone's text does.
  Their text names it with `ownDirectionFromLeading`, so every line still begins at the app's leading side, or with `ownDirection` where the words are centered.
  The app's own wording takes neither,
  and a line that joins it to written words keeps the app's direction and sets the written words apart,
  with `PhoneWords.led` where a key or a name leads them,
  as a Tasks row does its key and title.
  A row written words lead and the app's own words follow,
  such as a file's name and how much of it arrived,
  is joined with `PhoneWords.row`,
  the iPhone's form:
  once any part holds a right-to-left letter the row is led by a right-to-left mark and each part set apart,
  so its parts stand in the language's order;
  a row all in Latin letters stays as it is.
  A line that read left to right around the app's Arabic would lose its order where it wraps, on Android before 16.
  `WrittenWordsOwnDirectionTest` reads them as drawn on Home, a card's face and back, the conversation, Tasks, a task's record and Activity, in English and Arabic.
- Each message is a function on `PhoneMessages`, such as `` PhoneMessages.`fileCancel`(`name` = name) ``, backquoted because some blanks are Kotlin keywords.
  A word is a getter, never a stored value, because Android changes the app's language without a new process.
- The debug build turns on Android's pseudo-locales (`isPseudoLocalesEnabled`), `en-XA` and `ar-XB`, which the resource compiler writes from the English `strings.xml` at build time: under `en-XA` every catalog word reads bracketed and accented, so the `languages` journey finds a word that skipped the catalog by its missing brackets, as the iPhone's does under Apple's pseudo-languages.
  The release bundle ships neither, and `locales_config.xml` lists only the catalog's languages, so Android's per-app language page never offers them; a journey sets one with `LocaleManager`, which needs no entry there.
- Each language's `strings.xml` also names its own catalog language in `catalog_language`, so the app reads which catalog language Android picked its words from, as the iPhone reads its string files' language: a phone language the catalog lacks reads `en`.
  The name is kept out of translation, so the pseudo-locales never rewrite it.

The kit cannot see the app's resources, so it reads words through `PhoneWords.source`, which the app sets to `ResourceWords`; `PhoneMessageFills.generated.tsv` gives each message's fills and count in the order the format numbers them, kept out of Kotlin because a table of every message passes the JVM's limit on one method's size.
`android/app/src/test/kotlin/com/getinfinitary/app/PhoneMessagesTest.kt` words every message in every language from the compiled resources and holds it to the catalog, reads every message bracketed under `en-XA`, and words every saved fact of the desktop's fixture as the desktop does.
The kit reads the table by its whole resource name, since the release build's R8 moves `PhoneWords` to another package and leaves the table where it is.

## The release build check

The release build shrinks and renames the app with R8 in full mode, and every other check, the emulator journeys included, runs code with its names kept.
So `:kit:releaseBuildCheck`, part of `:kit:check` and so of the Android check's `:kit:build`, runs on the JVM with no Android SDK: it puts the kit, its test words and `src/releaseCheck` through the R8 that AGP's builder carries at the pinned AGP version, with the release build's rules, AGP's `proguard-android-optimize.txt` from AGP's own jar and `android/app/proguard-rules.pro`.
The shrunk `ReleaseBuildCheck` then words every saved fact of `PhoneWords.generated.json` as the desktop does and reads `src/releaseCheck/fixtures/board-with-saved-wait.json`, a board a computer answered with a start wait saved with its fact, as the session reads it.
A Play build that could not find its fills table refused every such board and showed no line saved with a fact (#1955); this check fails on that build.
It is not AGP's own R8 run of the app, which also adds the rules libraries ship and those AGP writes for the app's activities and services; the release launch check runs that.

## The Android 10 call check

The kit compiles against the JDK, which has calls Android gained in later versions, and Android lint's `NewApi` check reads only the app module.
Such a call builds and passes every JVM test,
and on an older Android it closes the app with a `NoSuchMethodError`:
`ByteArrayOutputStream.toString(Charset)`,
which Android has from API 33,
closed the app on Android 10 through 12L as it read a join link.
So `:kit:animalsnifferMain`,
part of `:kit:check` and so of the Android check's `:kit:build`,
reads the kit's compiled classes with no Android SDK and fails on each call API 29 lacks,
naming its file,
line and signature.
It compares them with `gummy-bears-api-29`, the calls of Android 10 and those D8 rewrites for it, which follows the app's `minSdk` in `android/app/build.gradle.kts`.
It reads neither the app module's own classes nor the libraries the kit brings.

Take the older form of the call: `toString(Charsets.UTF_8.name())`, not `toString(Charsets.UTF_8)`.

## The release launch check

`android-release-launch.yml` installs a release bundle on an emulator and holds that the app keeps running, since a library's own rules can keep a class R8 then strips the constructor of.
Build 15 died at its start that way: glance-appwidget brings WorkManager 2.7.1 and Room 2.2.5, whose rules keep `WorkDatabase_Impl` and `OverwritingInputMerger` but not the constructors they are made with by reflection, so `android/app/proguard-rules.pro` keeps those constructors.
`node scripts/android-release-launch.ts <app-release.aab> <bundletool.jar> <output-folder>` runs on the connected emulator: bundletool, the release jar the workflow pins by its SHA-256 at the version the pinned AGP builds bundles with, makes the APKs Play would serve that device and installs them, signed with the app's public debug key since Play signs what it serves with its own.
The jar carries the Kotlin library and aapt2 that bundletool's Maven artifact leaves out, and needs no Gradle in the job.
The app then starts, and the check presses Look around a sample, Home, the card pager's next card and Tasks by the tags the app publishes as resource names, waiting for each to show; the first screen draws before Home, the cards, Tasks and the sample's data are read.
It then asks WorkManager for its diagnostics (`androidx.work.diagnostics.REQUEST_DIAGNOSTICS`), which runs one one-time work in the app's process, the way the widget's work runs.
At least 30 seconds after the start it fails when the app's process died or was replaced,
a step never showed,
the crash buffer holds anything but uiautomator's own crash,
an ANR names the app,
or WorkManager gave no success for that work.
The check reads each window with `uiautomator dump`,
and a run that has written its window can crash as it shuts down,
when an accessibility event reaches the connection it just closed (`FATAL EXCEPTION: UiAutomation`,
`Bad file descriptor`).
It leaves out a crash of uiautomator only when the device log shows that same process starting uiautomator and the crash names no other process,
and prints it when it passes;
every other crash fails it,
the app's web view's included.
Its artifact keeps the screen and window after each step, the reading it judged and the device's log.

The same check caught a second kind of break, which no debug build shows.
R8 gave two values of `CardPage` that were both still needed one register, so Android refused the class with a `VerifyError` as the app started.
Which version of so large a method R8 gets wrong cannot be told from its source or its size: one with more registers started.
Its self-contained parts are composables of their own in `CardPageParts.kt`, which leaves R8 fewer values to place, so a new part that needs little of the page's state goes there.

The Android check runs it wherever it runs the journeys, on a bundle it builds unsigned (`android.yml`, the `release-launch` job).
A release runs it again on the signed bundle the bundle job keeps, in a job with no key or Play credential, and the upload to Play's internal track waits for it (`android-release.yml`; `docs/android.md`, "Releases on Google Play").

## Frame timing

`android/benchmark` holds the app's Macrobenchmark journeys and the generator of its Baseline Profile.
Each journey joins a disposable test home, so it needs a computer: `node scripts/phone-test-home.ts <output-json-outside-the-project>` starts one (`docs/ios.md`, "Disposable verification"), its control address answers `link` with an `infinitary://join` link, and `adb reverse` gives the emulator that link's port and the control address's port at 127.0.0.1.
The journeys read both as instrumentation arguments, `joinLink` and `control`, and skip themselves without them.
A link joins once and `revised-scroll-card` raises its cards once, so each Gradle run takes a fresh test home and a fresh link.
The run's first round opens the link and accepts the app's question,
waiting up to 30 seconds for it;
every later round starts the app instead,
since a joined app answers the link again by asking to add another computer,
which the used key refuses.
Each round waits for Home and answers the card alert ask with Not now, which a joined app with Play services shows as the join lands or seconds later, until answered.
It also starts with the app uninstalled (`adb uninstall com.getinfinitary.app`), so the journeys time an app joined to this test home alone:

```sh
./gradlew :benchmark:connectedBenchmarkReleaseAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.joinLink='infinitary://join?...' \
  -Pandroid.testInstrumentationRunnerArguments.control=http://127.0.0.1:<port>
```

- `idleCrewScene` seeds 24 crewmates through the test home's `scene-drift-card` control, answers the card and measures the scene at rest.
  The scene draws on its own render thread, outside Compose's frames, which `FrameTimingMetric` never sees, so the renderer marks each frame with a `CrewScene#frame` trace section and the journey reads their average, longest and count with `TraceSectionMetric`.
  It starts the app cold each pass: an app process already running when the trace starts records those sections only some of the time.
- `cardSwipe` raises three cards through `revised-scroll-card` and flings the card row, tagged `card-row`, with `FrameTimingMetric`.
- `tasksScroll` seeds 24 crewmates through `scene-drift-card`, answers its card, opens Tasks and flings its list, tagged `tasks-list`, with `FrameTimingMetric`.
- `cardArrives` fills Home with 46 open cards,
  0.93 MB,
  through the test home's `full-list` control (`tests/helpers/phoneFullList.ts`) and has a new card arrive while Home is still,
  and `choiceSent` throws the shown card toward its main choice on the same list and waits until the computer has the choice.
- `cardSwiped` throws the shown card on that list and measures from the touch until the card after the next is prepared,
  and `cardArrivesMidSwipe` does the same with a new card arriving while the finger holds the card.
  These four read the longest `Choreographer#doFrame` section, the UI thread's work in one frame, with `TraceSectionMetric` beside `FrameTimingMetric` (`docs/android/ui-thread.md`).

Macrobenchmark refuses emulators unless told otherwise, so the module passes `androidx.benchmark.suppressErrors=EMULATOR`.

`./gradlew :app:generateBaselineProfile` with the same two arguments runs `BaselineProfileGenerator` on the connected emulator and writes `android/app/src/main/generated/baselineProfiles/baseline-prof.txt`, which the release build compiles in through `profileinstaller`.
The app merges the profile into `src/main`, since the repository ignores every `release/` folder.
Commit the regenerated file after a change to the paths it walks: the app's start, joining, Home's cards, the crew scene and scrolling Tasks.
An emulator's timings catch regressions between two runs on the same emulator, never a real phone's frame budget (`docs/android.md`, "Quality without a phone of our own").
