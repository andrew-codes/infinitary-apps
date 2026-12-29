# The app stopping a crewmate's program that opened the microphone wakes its crewmate

INF-17679, from INF-17658's finding: macOS gives the microphone to Infinitary as a whole, so any program a crewmate ran could record on the yes a person gave for dictation and calls.
The captain chose "Infinitary itself, with a watch on the crew's programs" for the camera, and the microphone follows it.

What a crewmate is now told:

- A new crewmate wake, `capture-stopped`: when the app stops a task's program for opening the microphone, or for asking macOS for it, the crewmate hears once per stop which computer, which program and why, that running it again ends the same way, and to use a recorded file, or in Chromium its made-up microphone, instead.

Home: the wake's words, `JOB_WORDS` in `src/core/orchestrator/jobWakes.ts`.
The first mate's prompt, tools and wakes are unchanged, so its fixed context does not grow.
The host reads only typed facts: the device macOS's log names, the program's process and the task that started it.
