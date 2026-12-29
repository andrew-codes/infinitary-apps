# The app ending a command macOS holds on a Mac nobody is using wakes its crewmate

INF-18600, part 2 of INF-18541's plan for outside request #922: a crewmate's program made macOS ask for a folder on a Mac nobody sat at, and it waited there unseen.
The captain chose "Stop and tell: the app ends it, and the crewmate goes another way".

What a crewmate is now told:

- A new crewmate wake, `question-ended`: when a Mac's app ends a task's program because macOS's question about it stood two minutes with nobody seen using that Mac, the crewmate hears which computer, which program and what macOS asked about.
  It is told not to run the program again as it is, to read a folder it can name instead, and, only when the work needs that place, to put up one card naming the computer and the place, and to run it again once macOS has its answer there.
  It hears this at most once in ten minutes for one program and question.

Home: the wake's words, `JOB_WORDS` in `src/core/orchestrator/jobWakes.ts`.
The first mate's prompt, tools and wakes are unchanged, so its fixed context does not grow.
The host reads only typed facts: the question and program macOS's log names, how long it stood, whether that Mac reads as in use, and the task that started the program.
