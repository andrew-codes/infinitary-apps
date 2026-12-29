# The emulator's keyboard and typed keys

Repo rule: this is how this repository's Android journeys type, and no app behavior reads it.

A journey types with `adb shell input text`,
which arrives as a physical keyboard's keys.
Gboard, the emulator's keyboard, corrects such words by a setting of its own, `pref_key_pk_auto_correction`,
which is on until it is set and which its on-screen Auto-correction switch does not govern.
So a journey's words could read back changed, now and then and in any journey that types.

Before its first class, `scripts/android-journeys.ts` does two things on every emulator:

- It turns the setting off (`leaveTypedKeysAsSent`).
  No command sets it, so it goes into Gboard's own file as root, and Android starts Gboard again to read it.
- It runs `TypedKeysCheck`, which types misspelled words and expects them back unchanged,
  then reads Gboard's file again (`requireTypedKeysAsSent`).

A run whose keyboard passes logs "The emulator's keyboard leaves typed keys as they were sent".
Any other run stops there, before any journey, with a line that names the setting and says which happened:
Gboard did not keep it, or kept it and rewrote the words.
Either way the system image's Gboard may have renamed the setting.

Gboard can also put a letter sent after Enter into the field before Enter's new line, whatever that setting says.
So `KeyboardJourney`'s `typeKeys` sends the line after an Enter only once the field reads the new line.

`TypedKeysCheck` can only fail on a keyboard that would correct, so three things about it stay:

- It types once Gboard has run for 5 seconds, since Gboard corrects nothing until its language model has loaded.
- It types several lines, since Gboard does not correct every word.
- Its field asks the keyboard not to learn, since Gboard leaves a misspelling alone once it has seen it a few times.
