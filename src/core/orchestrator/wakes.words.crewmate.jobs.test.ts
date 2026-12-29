/**
 * The words of the wakes a crewmate hears that `jobWakes.ts` words, but a job
 * that exited: its timed wait and check-back, its quiet heavy run, its memory
 * and a capture the app stopped (INF-2625's plan, the wakes row;
 * `tests/helpers/wakeWords.ts` says why), byte for byte.
 */

import {
  type CrewmateJobWakeKind,
  pinWakeWords,
  type WordsCases,
} from "../../../tests/helpers/wakeWords";

const CASES: WordsCases<CrewmateJobWakeKind> = {
  "timed-wait-over": [
    {
      name: "with a reason and a job",
      wake: {
        facts: {
          kind: "timed-wait-over",
          reason: "the journeys run",
          job: { command: "pnpm e2e critical-path", runMs: 1_260_000 },
        },
      },
      words:
        'The time this task was waiting for has come (the journeys run). Your background job is still running after 21m: "pnpm e2e critical-path". Read its output so far: if it is stuck or waiting on something that will not come, stop it and say so; if it is still making progress, report again with check_back for your next look. Carry on from where you stopped.',
    },
    // INF-11899 part H: a job its shell runs names the command that stops it.
    {
      name: "with a job its shell runs",
      wake: {
        facts: {
          kind: "timed-wait-over",
          job: { command: "pnpm test:repeats", runMs: 3_600_000, jobId: "30d411a0" },
        },
      },
      words:
        'The time this task was waiting for has come. Your background job 30d411a0 is still running after 1h: "pnpm test:repeats". Read its output so far: if it is stuck or waiting on something that will not come, stop it with `infinitary-load-axi cancel 30d411a0` and say so; if it is still making progress, report again with check_back for your next look. Carry on from where you stopped.',
    },
    {
      // The host's key for a Claude client's unnamed work is no id the crewmate saw.
      name: "with a Claude client's unnamed background work",
      wake: {
        facts: {
          kind: "timed-wait-over",
          job: {
            command: "background work in the Claude client",
            runMs: 1_260_000,
            jobId: "client-4740c721",
          },
        },
      },
      words:
        'The time this task was waiting for has come. Your background job is still running after 21m: "background work in the Claude client". Read its output so far: if it is stuck or waiting on something that will not come, stop it and say so; if it is still making progress, report again with check_back for your next look. Carry on from where you stopped.',
    },
    {
      name: "with a Claude client's background task",
      wake: {
        facts: {
          kind: "timed-wait-over",
          job: { command: "Run the long suite", runMs: 1_260_000, jobId: "bybac1mss" },
        },
      },
      words:
        'The time this task was waiting for has come. Your background job is still running after 21m: "Run the long suite". Read its output so far: if it is stuck or waiting on something that will not come, stop it and say so; if it is still making progress, report again with check_back for your next look. Carry on from where you stopped.',
    },
    // #516 (INF-11765): the job runs the waiting wrapper while its heavy run has not left its line.
    {
      name: "with a job whose heavy run waits behind others in its line",
      wake: {
        facts: {
          kind: "timed-wait-over",
          reason: "the dependency install",
          job: {
            command: "infinitary-load-axi run --processors 4 --memory-mib 12288 -- pnpm install",
            runMs: 420_000,
            jobId: "5d1e9c07",
            waiting: { waitedMs: 360_000, computer: "Mac mini", ahead: 2, reason: "line" },
          },
        },
      },
      words:
        'The time this task was waiting for has come (the dependency install). Your background job 5d1e9c07 has not started yet: its heavy run "infinitary-load-axi run --processors 4 --memory-mib 12288 -- pnpm install" has waited 6m in Mac mini\'s heavy-run line, with 2 runs ahead, and starts once the runs ahead of it have started. If you no longer need it, stop it with `infinitary-load-axi cancel 5d1e9c07` and say so; otherwise report again with check_back for your next look. Carry on from where you stopped.',
    },
    {
      name: "with a job whose heavy run waits for disk space",
      wake: {
        facts: {
          kind: "timed-wait-over",
          job: {
            command: "infinitary-load-axi run --processors 2 --memory-mib 4096 -- pnpm build",
            runMs: 3_600_000,
            jobId: "30d411a0",
            waiting: {
              waitedMs: 3_540_000,
              computer: "this computer",
              ahead: 1,
              reason: "capacity",
              disk: true,
            },
          },
        },
      },
      words:
        'The time this task was waiting for has come. Your background job 30d411a0 has not started yet: its heavy run "infinitary-load-axi run --processors 2 --memory-mib 4096 -- pnpm build" has waited 59m in this computer\'s heavy-run line, with 1 run ahead, and starts once the disk holding its work has free space again. If you no longer need it, stop it with `infinitary-load-axi cancel 30d411a0` and say so; otherwise report again with check_back for your next look. Carry on from where you stopped.',
    },
    {
      name: "bare",
      wake: { facts: { kind: "timed-wait-over" } },
      words: "The time this task was waiting for has come. Carry on from where you stopped.",
    },
    // #1318, INF-13176's plan part check-back-wakes-under-card: a check-back
    // due while a card waits on the captain says the card still waits.
    {
      name: "under a card that waits on the captain",
      wake: {
        facts: {
          kind: "timed-wait-over",
          reason: "the captain's see-it-later ask",
          captainCard: { title: "Run the Windows check on your runner?" },
        },
      },
      words:
        'The time this task was waiting for has come (the captain\'s see-it-later ask). The card "Run the Windows check on your runner?" is still up and waits on the captain: this wake is your own check-back, not their answer, and asks nothing of them, so put no new question to them about what still waits. Carry on from where you stopped.',
    },
    {
      name: "under an answer note the captain has not read",
      wake: { facts: { kind: "timed-wait-over", captainCard: {} } },
      words:
        "The time this task was waiting for has come. The task still waits on the captain: this wake is your own check-back, not their answer, and asks nothing of them, so put no new question to them about what still waits. Carry on from where you stopped.",
    },
  ],
  "check-back-ask": [
    {
      name: "its one wording",
      wake: {
        facts: {
          kind: "check-back-ask",
          command: "pnpm vitest run",
          runMs: 420_000,
          boundMs: 7_200_000,
        },
      },
      words:
        'Your turn ended while your background job is still running after 7m: "pnpm vitest run". Nothing tells you if it stalls until it ends or runs for 2h. Report again with check_back: how many minutes until you look at it again, and what you wait for. The app wakes you then with the job\'s facts. If you are not waiting on it, say so in that report.',
    },
    // #516 (INF-11765): a job whose heavy run has not left its line has not started.
    {
      name: "with a job whose heavy run waits under memory pressure",
      wake: {
        facts: {
          kind: "check-back-ask",
          command: "infinitary-load-axi run --processors 4 --memory-mib 12288 -- pnpm install",
          runMs: 420_000,
          boundMs: 7_200_000,
          waiting: { waitedMs: 360_000, computer: "Mac mini", ahead: 0, reason: "pressure" },
        },
      },
      words:
        "Your turn ended while your background job has not started yet: its heavy run \"infinitary-load-axi run --processors 4 --memory-mib 12288 -- pnpm install\" has waited 6m in Mac mini's heavy-run line, with no runs ahead, and starts once the computer's memory pressure eases. Nothing tells you when it starts. Report again with check_back: how many minutes until you look at it again, and what you wait for. The app wakes you then with the job's facts. If you are not waiting on it, say so in that report.",
    },
    {
      name: "with a job whose heavy run waits for its computer's readings",
      wake: {
        facts: {
          kind: "check-back-ask",
          command: "infinitary-load-axi run --processors 2 --memory-mib 2048 -- pnpm test",
          runMs: 60_000,
          boundMs: 7_200_000,
          waiting: { waitedMs: 60_000, computer: "Studio", ahead: 0, reason: "unavailable" },
        },
      },
      words:
        "Your turn ended while your background job has not started yet: its heavy run \"infinitary-load-axi run --processors 2 --memory-mib 2048 -- pnpm test\" has waited 1m in Studio's heavy-run line, with no runs ahead, and starts once the computer's readings come back. Nothing tells you when it starts. Report again with check_back: how many minutes until you look at it again, and what you wait for. The app wakes you then with the job's facts. If you are not waiting on it, say so in that report.",
    },
  ],
  // INF-11418: a lab run's demand and run time from a line journal, with a quiet stretch added.
  "heavy-run-quiet": [
    {
      name: "a run that has a saved admission time, with many waiting",
      wake: {
        facts: {
          kind: "heavy-run-quiet",
          label: "Mac mini",
          hold: "32bfca7f-d888-459c-89b7-fe6e0e183810",
          demand: { cpu: 1, memoryBytes: 2_576_980_378 },
          quietMs: 600_000,
          runningMs: 5_700_000,
          waiting: 36,
        },
      },
      words:
        "Your heavy run 32bfca7f-d888-459c-89b7-fe6e0e183810 on Mac mini has used almost no processor for 10m while 36 other runs wait in its line. It holds 1 processor and 2.40 GB declared and has run 1h 35m. If its program is stuck or waiting on something that will not come, end it with `infinitary-load-axi cancel 32bfca7f-d888-459c-89b7-fe6e0e183810` and say so in your next report; if it is still making progress, leave it running. The app stopped nothing.",
    },
    {
      name: "a run with no saved admission time and one run waiting",
      wake: {
        facts: {
          kind: "heavy-run-quiet",
          label: "This computer",
          hold: "32bfca7f-d888-459c-89b7-fe6e0e183810",
          demand: { cpu: 4, memoryBytes: 8 * 1024 ** 3 },
          quietMs: 660_000,
          waiting: 1,
        },
      },
      words:
        "Your heavy run 32bfca7f-d888-459c-89b7-fe6e0e183810 on This computer has used almost no processor for 11m while 1 other run waits in its line. It holds 4 processors and 8.00 GB declared. If its program is stuck or waiting on something that will not come, end it with `infinitary-load-axi cancel 32bfca7f-d888-459c-89b7-fe6e0e183810` and say so in your next report; if it is still making progress, leave it running. The app stopped nothing.",
    },
  ],
  // INF-17878: the voice run of SCR-3109 past four times its ask, and the captain's "like asking
  // for 2 and using 8".
  "heavy-run-over-ask": [
    {
      name: "a Mac run whose crewmate waited on it",
      wake: {
        facts: {
          kind: "heavy-run-over-ask",
          label: "MacBook Pro",
          hold: "a6e8e1e1-dbb5-4011-91a1-3c13579224e0",
          demand: { cpu: 4, memoryBytes: 9_437_184_000 },
          use: {
            resource: "memory",
            times: 2,
            heldBytes: 36 * 1024 ** 3,
            footprint: true,
            overMs: 60_000,
          },
          moved: true,
        },
      },
      words:
        "Your heavy run a6e8e1e1-dbb5-4011-91a1-3c13579224e0 on MacBook Pro has held at least 35.16 GB for 1m and holds 36.00 GB now, graphics and compressed memory included. You declared 8.79 GB. That is at least 4 times your ask, so other work there can run short of memory. If the run was not meant to grow this far, such as a cache with no limit or more workers than you planned, stop it with `infinitary-load-axi cancel a6e8e1e1-dbb5-4011-91a1-3c13579224e0` and start it again with a limit of its own; on a Mac, `taskpolicy -m <MiB>` before the program ends that program if it passes the limit. If the work needs this much, leave it running and declare that next time. Say which in your next report. The app stopped nothing. To reach you now, the app moved the command you were waiting on to the background: it keeps running, and your client tells you when it ends.",
    },
    {
      name: "a run on a computer that reads resident memory",
      wake: {
        facts: {
          kind: "heavy-run-over-ask",
          label: "Studio",
          hold: "32bfca7f-d888-459c-89b7-fe6e0e183810",
          demand: { cpu: 1, memoryBytes: 2 * 1024 ** 3 },
          use: { resource: "memory", times: 1, heldBytes: 5 * 1024 ** 3, overMs: 62_000 },
        },
      },
      words:
        "Your heavy run 32bfca7f-d888-459c-89b7-fe6e0e183810 on Studio has held at least 4.00 GB for 1m and holds 5.00 GB now. You declared 2.00 GB. That is at least 2 times your ask, so other work there can run short of memory. If the run was not meant to grow this far, such as a cache with no limit or more workers than you planned, stop it with `infinitary-load-axi cancel 32bfca7f-d888-459c-89b7-fe6e0e183810` and start it again with a limit of its own. If the work needs this much, leave it running and declare that next time. Say which in your next report. The app stopped nothing.",
    },
    {
      name: "a run averaging 8 processors on an ask of 2",
      wake: {
        facts: {
          kind: "heavy-run-over-ask",
          label: "Mac mini",
          hold: "32bfca7f-d888-459c-89b7-fe6e0e183810",
          demand: { cpu: 2, memoryBytes: 2 * 1024 ** 3 },
          use: { resource: "processors", times: 2, used: 8.04, overMs: 300_000 },
        },
      },
      words:
        "Your heavy run 32bfca7f-d888-459c-89b7-fe6e0e183810 on Mac mini has used 8.0 processors on average over the last 5m. You declared 2. That is at least 4 times your ask, so other work there slows. If the run was not meant to spread this far, such as more workers than you planned, stop it with `infinitary-load-axi cancel 32bfca7f-d888-459c-89b7-fe6e0e183810` and start it again with a limit of its own. If the work needs this many, leave it running and declare that next time. Say which in your next report. The app stopped nothing.",
    },
  ],
  // INF-17878's approved plan, "What the crewmate reads": the voice run that kept its Mac's
  // chip 97% busy (SCR-3109).
  "heavy-run-graphics": [
    {
      name: "a run whose crewmate waited on it",
      wake: {
        facts: {
          kind: "heavy-run-graphics",
          label: "MacBook Pro",
          hold: "a6e8e1e1-dbb5-4011-91a1-3c13579224e0",
          busyFraction: 0.968,
          runPart: 0.96,
          overMs: 61_000,
          moved: true,
        },
      },
      words:
        "Your heavy run a6e8e1e1-dbb5-4011-91a1-3c13579224e0 on MacBook Pro has kept the graphics chip 97% busy for 1m while someone uses that computer, so its screen may lag for them. Its programs made up 96% of that use. If this work can wait, stop it with `infinitary-load-axi cancel a6e8e1e1-dbb5-4011-91a1-3c13579224e0` where it loses little, and set a check-back for a time they are likely away. If the person asked for it now, keep going. Say which in your next report. The app stopped nothing. To reach you now, the app moved the command you were waiting on to the background: it keeps running, and your client tells you when it ends.",
    },
  ],
  // #480 (INF-11789's plan, part 2): the lab VM's 2,960,756 kB of memory gives a
  // 1,421,201,408-byte ceiling (less the 1.5 GiB reserve); a 400 MiB holder was stopped.
  "crew-memory": [
    {
      name: "the system slows a task's programs at the ceiling",
      wake: {
        facts: {
          kind: "crew-memory",
          label: "Lab VM",
          event: "held",
          program: "exec python3 /home/admin/lab/hog.py 32",
          memoryBytes: 1_279_081_267,
          ceilingBytes: 1_421_201_408,
        },
      },
      words:
        "The system is slowing your task's programs on Lab VM: together they use 1.19 GB, at the 1.32 GB memory ceiling that every task's programs share there. The largest is `exec python3 /home/admin/lab/hog.py 32`. While they stay there the system slows them rather than stopping one, so they may seem stuck. If a program is running away, end it; if the work needs this much memory, run less at once or wait for other programs to end. The app stopped nothing.",
    },
    {
      name: "the system stops a program it can name",
      wake: {
        facts: {
          kind: "crew-memory",
          label: "Lab VM",
          event: "stopped",
          program: "exec python3 /home/admin/lab/hold.py 400",
          memoryBytes: 421_527_552,
          ceilingBytes: 1_421_201_408,
        },
      },
      words:
        "The system stopped your program `exec python3 /home/admin/lab/hold.py 400` on Lab VM when memory ran out: it last used 0.39 GB, under the 1.32 GB memory ceiling that every task's programs share there. Your other programs and the app keep running, and whatever started it sees it killed by a signal (status 137 in a shell). Decide whether to run it again with less running beside it or with a smaller job, and say what you did in your next report. The app stopped nothing itself.",
    },
    {
      name: "the system stops a program it cannot name",
      wake: {
        facts: {
          kind: "crew-memory",
          label: "This computer",
          event: "stopped",
          memoryBytes: 421_527_552,
          ceilingBytes: 1_421_201_408,
        },
      },
      words:
        "The system stopped one of your programs on This computer when memory ran out: it last used 0.39 GB, under the 1.32 GB memory ceiling that every task's programs share there. Your other programs and the app keep running, and whatever started it sees it killed by a signal (status 137 in a shell). Decide whether to run it again with less running beside it or with a smaller job, and say what you did in your next report. The app stopped nothing itself.",
    },
    // #480 (INF-11789's plan, part 3): the reproduction PC's 12,287 MiB give a
    // 10,307,082,649-byte ceiling; Windows refused the hog at 10.2 GB.
    {
      name: "Windows refuses a program more memory at the ceiling",
      wake: {
        facts: {
          kind: "crew-memory",
          label: "Windows PC",
          event: "held",
          refused: true,
          program: "powershell.exe -NoProfile -File hog.ps1",
          memoryBytes: 10_281_000_000,
          ceilingBytes: 10_307_082_649,
        },
      },
      words:
        "Your program `powershell.exe -NoProfile -File hog.ps1` asked for more memory on Windows PC than the system allows your task's programs: together they use 9.57 GB, at the 9.60 GB memory ceiling that every task's programs share there. The system refused the request instead of letting it starve the app, so a program may now fail or end with an out-of-memory error. Your other programs and the app keep running. If a program is running away, end it; if the work needs this much memory, run less at once or wait for other programs to end, and say what you did in your next report. The app stopped nothing.",
    },
  ],
  // INF-17679: the app names a program it stopped for opening the microphone.
  "capture-stopped": [
    {
      name: "the app stops a program that opened the microphone",
      wake: {
        facts: {
          kind: "capture-stopped",
          label: "Studio Mac",
          device: "microphone",
          program: "recorder",
        },
      },
      words:
        "The app stopped your program `recorder` on Studio Mac because it opened the microphone or asked macOS for it. A person allowed the app itself to use the microphone, never a task's program, and macOS cannot tell the two apart. Whatever started it sees it killed by a signal (status 137 in a shell). Do not run it again as it is: the app stops it each time. Use a recorded file instead, or in Chromium its made-up microphone (`--use-fake-device-for-media-stream`), which the app lets go on, and if the work truly needs the microphone, say so in your report. Say what was stopped in your next report.",
    },
    // INF-17695: the same for the camera.
    {
      name: "the app stops a program that opened the camera",
      wake: {
        facts: {
          kind: "capture-stopped",
          label: "Studio Mac",
          device: "camera",
          program: "recorder",
        },
      },
      words:
        "The app stopped your program `recorder` on Studio Mac because it opened the camera or asked macOS for it. A person allowed the app itself to use the camera, never a task's program, and macOS cannot tell the two apart. Whatever started it sees it killed by a signal (status 137 in a shell). Do not run it again as it is: the app stops it each time. Use a recorded file instead, or in Chromium its made-up camera (`--use-fake-device-for-media-stream`), which the app lets go on, and if the work truly needs the camera, say so in your report. Say what was stopped in your next report.",
    },
    {
      name: "macOS named no program",
      wake: {
        facts: {
          kind: "capture-stopped",
          label: "Studio Mac",
          device: "microphone",
          program: "",
        },
      },
      words:
        "The app stopped one of your programs on Studio Mac because it opened the microphone or asked macOS for it. A person allowed the app itself to use the microphone, never a task's program, and macOS cannot tell the two apart. Whatever started it sees it killed by a signal (status 137 in a shell). Do not run it again as it is: the app stops it each time. Use a recorded file instead, or in Chromium its made-up microphone (`--use-fake-device-for-media-stream`), which the app lets go on, and if the work truly needs the microphone, say so in your report. Say what was stopped in your next report.",
    },
  ],
  // #922, by INF-18541's approved plan ("Stop and tell"): a Mac nobody is using
  // ends a command macOS holds, and its crewmate hears why and what to do instead.
  "question-ended": [
    {
      name: "a listed folder",
      wake: {
        facts: {
          kind: "question-ended",
          label: "Studio Mac",
          question: "documents",
          program: "ls",
        },
      },
      words:
        "The app ended your program `ls` on Studio Mac: macOS asked on that Mac's own screen whether Infinitary may read Documents, held the program until someone answers, and got no answer for 2 minutes with nobody seen using that Mac. Whatever started it sees it killed by a signal (status 137 in a shell). Do not run it again as it is: the question still stands there, and a program that meets it is held and ended again. A wide search is what usually meets it, so read a folder you can name instead. If the work needs Documents, put up one card that names Studio Mac and Documents and asks for macOS's question to be answered on that Mac, and run the program again once macOS has its answer there. Say what was ended in your next report.",
    },
    {
      name: "macOS named neither a listed folder nor a program",
      wake: {
        facts: { kind: "question-ended", label: "Studio Mac", question: "any", program: "" },
      },
      words:
        "The app ended one of your programs on Studio Mac: macOS asked on that Mac's own screen whether Infinitary may have a permission that program needs, held the program until someone answers, and got no answer for 2 minutes with nobody seen using that Mac. Whatever started it sees it killed by a signal (status 137 in a shell). Do not run it again as it is: the question still stands there, and a program that meets it is held and ended again. A wide search is what usually meets it, so read a folder you can name instead. If the work needs that permission, put up one card that names Studio Mac and the permission and asks for macOS's question to be answered on that Mac, and run the program again once macOS has its answer there. Say what was ended in your next report.",
    },
  ],
};

pinWakeWords("every wake a crewmate hears, byte for byte", CASES);
