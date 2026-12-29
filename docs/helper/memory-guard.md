# Linux's memory guard and the app

systemd-oomd stops a whole group of programs when a group it watches stays under memory pressure longer than its window, 20 seconds at 50% on Ubuntu.
It picks among the groups below the watched one, by the memory the kernel scanned in each since its last look and never by which one caused the pressure.
A runaway crew program held at the crew's ceiling stops being scanned once its share of swap is full,
so with only the person's session watched the pick is often the app,
which stays down until someone opens it again (#759).

- **The crew slice is watched on its own.**
  At startup the app asks the system's systemd which limits `user@<uid>.service` and the slices above it carry,
  and gives `infinitary-crew.slice` half of the lowest: 25% under Ubuntu's 50% (`watchCrewPressure`, `src/core/crewGroups.ts`).
  There systemd-oomd can pick only a crew program, and it then waits 15 seconds before it acts again, while the pressure falls.
- **Why half: neither higher nor lower.** systemd-oomd acts on a group after 20 seconds above its limit,
  but skips a group whose memory the kernel last scanned over 30 seconds ago.
  The kernel stops scanning a runaway within seconds of its swap share filling,
  so the crew's pressure has 10 seconds from then to pass its limit,
  or the session's own limit makes the pick.
  A crew stalled half the time, the least that takes the session past 50%, passes 25% in about 7 seconds and 40% in about 16.
  Measured on Ubuntu 24.04, a 40% limit lost to the session's in 2 of 18 runs.
  Too low a limit stops a second program:
  the pressure is an average that has only come down to about 21% when systemd-oomd may act again, 15 seconds after it stopped the runaway,
  so a 20% limit also stopped another task's program in 3 of 4 runs, and a 25% limit in none of 18.
  A runaway whose pressure climbs slowly after the scanning stops can still leave the pick to the session's limit.
- **With several crew programs running.** systemd-oomd picks the crew program scanned most, which can be another task's:
  beside a program that keeps reading files, that one was stopped first in 4 of 12 runs at 25%, and the runaway 15 seconds later.
  By then the session can be past its own limit too, and systemd-oomd acts on either group first,
  so in this case the session's limit can still make the second pick, from the app as well.
- **What it costs.**
  A crew program that keeps its pressure between the two limits for 20 seconds is stopped, where before it was slowed.
  Measured with one program on an 8 GB computer, that band was narrow:
  from 6200 to 6400 MiB it finished in 8 of 8 runs even under a stricter 20% limit,
  its pressure under 20% but for two short peaks, at 21% and 30%,
  and from 6500 MiB up its pressure passed 50% and the session's own limit stopped it too.
- **Where it changes nothing.**
  Where nothing around the session is watched the crew slice stays unwatched, so the app never brings a stop to a computer that had none.
  Before systemd 250 (Ubuntu 22.04 has 249) a person's own systemd never tells systemd-oomd about its groups, so there systemd-oomd still picks from the whole session.
  Memory pressure that the app or another program causes is still judged by the session's own limit, and can still stop the app.
- **The next start says why the app was stopped.**
  The person's journal keeps a line when systemd-oomd stops a group, and two when the kernel stops a program in a group at a memory limit:
  one for the kernel's kill, and one when systemd has then ended the group (`UNIT_RESULT=oom-kill`).
  Between those two the app can quit in order, so the time systemd sent the kill's line says whether it came during the run;
  journald can write that line over half a second later.
  Those lines name the group and not the app,
  and a window is in two:
  Chromium moves the main process to `app-<name>-<pid>.scope` and leaves its helpers in the group that launched it,
  such as a terminal tab's,
  and the app ends with either.
  So each run notes the groups its programs were in,
  and the next start and `<app> status` look for them in the journal,
  from the run before this one's start to its quit (`RunNote`,
  `src/core/runNote.ts`;
  `src/core/memoryStop.ts`).
  The home puts up one note for that stop, on every window and phone, and `<app> status` says it too ([run.md](../run.md), "Reading status").
  A computer that only runs work names no cause: its home sees it out of reach until it starts again.
