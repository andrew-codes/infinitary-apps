import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { onTestFinished } from "vitest";
import { hostEnv } from "../../src/core/hostEnv";
import { scratchDir } from "./scratchDirs";

/** The folder of the task commands' launchers and the heavy-run wrapper. */
export const AXI_BIN = resolve(__dirname, "../../resources/axi-bin");
const LOAD_SUPERVISOR = resolve(__dirname, "../../vendor/load-bin/infinitary-load-supervisor");
export const DECLARED = ["run", "--processors", "4", "--memory-mib", "4096", "--"];

export type LoadRunProcess = {
  pid: number;
  output: () => string;
  errors: () => string;
  ended: Promise<number | null>;
};

/** Starts a program with its output read, and ends one still running as its test finishes. */
export function startLoadRun(
  program: string,
  argv: string[],
  env: NodeJS.ProcessEnv,
): LoadRunProcess {
  const child = spawn(program, argv, {
    cwd: scratchDir("load-run-cwd-"),
    env: hostEnv({ INFINITARY_LOAD_HOLD: "", ...env }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  onTestFinished(() => {
    if (child.exitCode === null) child.kill("SIGTERM");
  });
  if (child.pid === undefined) throw new Error(`${program} did not start`);
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    errors += chunk;
  });
  return {
    pid: child.pid,
    output: () => output,
    errors: () => errors,
    ended: once(child, "close").then(([code]) => code as number | null),
  };
}

/**
 * What the app and launcher answer a claim, one letter each: a wait, a lost connection, a
 * timeout, a refused key and a start.
 */
const ANSWERS = {
  W: "state: waiting\nahead: 1\nreason: room\nretrySeconds: 2",
  L: "error: infinitary-load-axi could not reach Infinitary: curl: (7) Failed to connect\ncode: CLAIM_UNREACHED",
  T: "error: The load request timed out; the same operation can ask again.\ncode: CLAIM_UNAVAILABLE",
  K: "error: This shell's key names no task this app is running\ncode: NO_CHANNEL",
  R: "state: running\nhold: stand-in",
} as const;

/**
 * What they answer a receipt: a lost connection, a timeout, an answer the app cut short with its
 * cadence, a refused key and a saved launch.
 */
const RECEIPT_ANSWERS = {
  L: "error: infinitary-load-axi could not reach Infinitary: curl: (56) Connection reset by peer\ncode: RECEIPT_UNREACHED",
  T: "error: The load request timed out; the same operation can ask again.\ncode: RECEIPT_UNAVAILABLE",
  U: "error: The command stopped before it answered.\ncode: RECEIPT_UNAVAILABLE\nretrySeconds: 2",
  K: ANSWERS.K,
  S: "state: verified",
} as const;

/**
 * The system's own refusal to start a process, by the limit on this account's processes that
 * `ulimit -u` sets for one shell and its children alone, so nothing outside the run is refused.
 * F, P and S set it in the waiting shell, where nothing outside can: F before the next process it
 * starts, P before the pause that comes first, and S only as the supervisor takes over. A shell
 * that takes the waiting one's place reads this file afresh and may start processes again, as
 * when a shortage ends, until the next letter.
 * Letters left when the outer wrapper hears of the start mean a refusal at the run's turn: it then
 * answers late, so the waiting shell always comes to the short pause it makes meanwhile.
 */
const REFUSALS = `
if [ -z "\${STAND_IN_OUTER:-}" ]; then
  export STAND_IN_OUTER=$$ STAND_IN_LIMIT=$(ulimit -S -u)
  kill() {
    if [ "$1" = -WINCH ]; then
      IFS= read -r left < "$STAND_IN_ANSWERS"
      [ -z "$left" ] || command sleep 0.5
    fi
    command kill "$@"
  }
elif [ "$STAND_IN_OUTER" != $$ ]; then
  ulimit -S -u "$STAND_IN_LIMIT"
  refuse_next() {
    [ -z "$refusing" ] || return 0
    IFS= read -r left < "$STAND_IN_ANSWERS"
    case $left in
      F*) ;;
      P*) pausing=1 ;;
      S*) [ -n "\${INFINITARY_LOAD_HOLD:-}" ] || return 0 ;;
      *) return 0 ;;
    esac
    refusing=1
    printf '%s\\n' "\${left#?}" > "$STAND_IN_ANSWERS"
    ulimit -S -u 1
  }
  trap refuse_next DEBUG
fi
`;

/**
 * The claim letters the launcher takes by doing something rather than printing an answer. Dash,
 * a Linux computer's usual /bin/sh, names the limit on processes -p.
 */
const CLAIM_ACTS = `
U) ulimit -S -u 1 2>/dev/null || ulimit -S -p 1; exec /bin/sh "\${0%/*}/real/infinitary-load-axi" "$@" ;;
H) while kill -0 "$PPID" 2>/dev/null; do sleep 0.1; done; exit 1 ;;
`;

export type AnsweredRun = {
  run: LoadRunProcess;
  /** The answers no request took. */
  unasked: () => string;
  /** Each request's arguments, in order. */
  asked: () => string[];
};

/**
 * Fixture: the real wrapper and native supervisor behind a launcher that gives the answers a
 * case lists, and a `sleep` that skips only the two-second cadence between claims. For claims
 * four more letters have the system refuse a process start (`REFUSALS`): F for a claim's or, after
 * R, the wait's last steps, P for the pause's, S for the program's own, and U for the request's in
 * the real launcher. H holds a claim unanswered for as long as the shell that made it lives.
 */
export function startAnswering(
  operation: "claim" | "receipt" = "claim",
): (answers: string) => AnsweredRun {
  const dir = scratchDir("load-run-answers-");
  const packaged = join(dir, "resources/axi-bin");
  mkdirSync(join(packaged, "real"), { recursive: true });
  mkdirSync(join(dir, "resources/load-bin"));
  cpSync(join(AXI_BIN, "infinitary-load-run"), join(packaged, "infinitary-load-run"));
  cpSync(join(AXI_BIN, "infinitary-load-axi"), join(packaged, "real/infinitary-load-axi"));
  cpSync(LOAD_SUPERVISOR, join(dir, "resources/load-bin/infinitary-load-supervisor"));
  const cases = Object.entries(operation === "claim" ? ANSWERS : RECEIPT_ANSWERS)
    .map(([letter, words]) => {
      const code = "WRS".includes(letter) ? 0 : 1;
      return `${letter}) printf '%s\\n' '${words.replaceAll("'", `'"'"'`)}'; exit ${code} ;;`;
    })
    .join("\n");
  writeFileSync(
    join(packaged, "infinitary-load-axi"),
    `#!/bin/sh
[ "$1" = ${operation} ] || exit 0
printf '%s\\n' "$*" >> "$STAND_IN_ANSWERS.asked"
IFS= read -r left < "$STAND_IN_ANSWERS"
printf '%s\\n' "\${left#?}" > "$STAND_IN_ANSWERS"
case \${left%"\${left#?}"} in
${cases}${operation === "claim" ? CLAIM_ACTS : ""}
esac
`,
    { mode: 0o755 },
  );
  // Bash reads this file as it starts, the wrapper's own children included. A stand-in on the
  // search path would never be found: hostEnv sets PATH over any a caller names.
  // Nothing in it may fail before the pause: bash 3.2 mixes the status before a refused start
  // into the one it ends with.
  const startup = join(dir, "startup");
  writeFileSync(
    startup,
    `sleep() { if [ "$1$pausing" != 2 ]; then command sleep "$1"; fi; }\n${operation === "claim" ? REFUSALS : ""}`,
  );
  const key = join(dir, "key");
  writeFileSync(key, "");
  let count = 0;
  return (answers) => {
    count += 1;
    const file = join(dir, `answers-${count}`);
    writeFileSync(file, `${answers}\n`);
    writeFileSync(`${file}.asked`, "");
    // The receipt worker as the supervisor starts it; this process stands for its living program.
    const argv =
      operation === "claim"
        ? [...DECLARED, "/bin/echo", "ran"]
        : ["_receipt", "stand-in", String(process.ppid), String(process.pid)];
    const run = startLoadRun("/bin/bash", [join(packaged, "infinitary-load-run"), ...argv], {
      STAND_IN_ANSWERS: file,
      BASH_ENV: startup,
      // The real launcher checks that it has a channel before it starts its request.
      INFINITARY_AXI_ADDRESS: "127.0.0.1:9",
      INFINITARY_AXI_KEY: key,
    });
    const lines = (text: string) => text.split("\n").filter(Boolean);
    return {
      run,
      unasked: () => readFileSync(file, "utf8").trim(),
      asked: () => lines(readFileSync(`${file}.asked`, "utf8")),
    };
  };
}

/** `startAnswering`, and what each run did once it ended. */
export function answering(operation: "claim" | "receipt" = "claim"): (answers: string) => Promise<{
  code: number | null;
  ran: string;
  unasked: string;
  errors: string;
  asked: string[];
}> {
  const start = startAnswering(operation);
  return async (answers) => {
    const { run, unasked, asked } = start(answers);
    const code = await run.ended;
    return { code, ran: run.output(), unasked: unasked(), errors: run.errors(), asked: asked() };
  };
}
