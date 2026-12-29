import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { shellWord } from "../../src/core/devices/shellWord";
import { CAPTURE_DEVICES, type CaptureDevice } from "../../src/shared/captureDevices";
import { captureAttribution, captureContext, captureResult } from "./captureLogLines";
import { scratchDir } from "./scratchDirs";

/**
 * This Mac's own privacy log from INF-1169's whole-disk search on
 * 2026-10-24 (`tests/fixtures/privacy-log/`, docs/macos-privacy.md): the
 * app-data request whose lines a stand-in prints.
 */
const REQUEST = readFileSync(
  new URL("../fixtures/privacy-log/whole-disk-search.ndjson", import.meta.url),
  "utf8",
)
  .split("\n")
  .filter((line) => line.includes("msgID=4855.321,"));

/** The pids that log names, which the stand-in replaces with its own. */
const LOGGED_APP = "pid=58701";
const LOGGED_CREWMATE = "pid=35236";

function line(kind: string): string {
  const found = REQUEST.find((text) => text.includes(`"AUTHREQ_${kind}:`));
  if (!found) throw new Error(`The privacy log fixture has no ${kind} line`);
  return found;
}

/**
 * A stand-in for macOS's log reader (`INFINITARY_PRIVACY_LOG`,
 * docs/macos-privacy.md), so a journey never reads this Mac's own privacy
 * log. It prints nothing until `ask(dir)`: then it moves into `dir`, as a
 * crewmate's command works in its working copy, and prints the request's
 * context and attribution lines with the app as responsible (its parent)
 * and itself as the process that reached the data, as tccd does while a
 * dialog is up. `answer` prints the result line macOS writes once a person
 * answers. It then waits until the app stops it.
 */
export function standInPrivacyLog(): {
  program: string;
  ask: (dir: string) => Promise<void>;
  answer: (value: "allowed" | "refused") => Promise<void>;
} {
  const dir = scratchDir("infinitary-privacy-log-");
  const program = join(dir, "log");
  const asked = join(dir, "ask");
  const answered = join(dir, "answer");
  execFileSync("/usr/bin/mkfifo", [asked, answered]);
  const [before, after] = line("ATTRIBUTION").split(LOGGED_APP);
  const [middle, rest] = (after ?? "").split(LOGGED_CREWMATE);
  if (!before || !middle || !rest) throw new Error("The attribution line names no pids");
  const result = line("RESULT");
  writeFileSync(
    program,
    [
      "#!/bin/sh",
      `read dir < ${shellWord(asked)}`,
      'cd "$dir" || exit 1',
      `printf '%s\\n' ${shellWord(line("CTX"))}`,
      `printf '%s%s%s%s%s\\n' ${shellWord(before)} "pid=$PPID" ${shellWord(middle)} "pid=$$" ${shellWord(rest)}`,
      `read value < ${shellWord(answered)}`,
      `printf '%s%s%s\\n' ${shellWord(result.split("authValue=2")[0] ?? "")} "authValue=$value" ${shellWord(result.split("authValue=2")[1] ?? "")}`,
      // It waits as the log reader does, until the app stops it.
      `read never < ${shellWord(asked)}`,
    ].join("\n"),
    { mode: 0o755 },
  );
  return {
    program,
    ask: (folder) => writeFile(asked, `${folder}\n`),
    answer: (value) => writeFile(answered, `${value === "allowed" ? 2 : 0}\n`),
  };
}

/**
 * A stand-in for macOS's log reader that starts a program in `dir` on
 * `record(dir)`, as a crewmate's command would, and prints the lines macOS
 * logs when a program opens `device` on the app's permission. Nothing
 * opens a real device. `ended` answers the program's exit status once it is
 * gone, 137 when it was killed.
 */
export function standInRecorderLog(device: CaptureDevice = "microphone"): {
  program: string;
  record: (dir: string) => Promise<void>;
  ended: () => string | undefined;
} {
  const dir = scratchDir("infinitary-recorder-log-");
  const program = join(dir, "log");
  const asked = join(dir, "ask");
  const status = join(dir, "status");
  execFileSync("/usr/bin/mkfifo", [asked]);
  // Numbers no process has, which the script replaces with the app's and the program's.
  const opened = {
    service: CAPTURE_DEVICES[device].service,
    // macOS logs a camera's opening as its own service's state check (`camera-opening.ndjson`).
    preflight: device === "camera",
    responsible: 7_000_001,
    accessing: 7_000_002,
    program: "/opt/example/recorder",
  };
  const request = "210.7";
  const [before, rest] = captureAttribution({ request, ...opened }).split(`${opened.responsible}`);
  const [middle, after] = (rest ?? "").split(`${opened.accessing}`);
  writeFileSync(
    program,
    [
      "#!/bin/sh",
      `read dir < ${shellWord(asked)}`,
      'cd "$dir" || exit 1',
      "/bin/sleep 600 > /dev/null 2>&1 &",
      "recorder=$!",
      `printf '%s\\n' ${shellWord(captureContext({ request, ...opened }))}`,
      `printf '%s%s%s%s%s\\n' ${shellWord(before ?? "")} "$PPID" ${shellWord(middle ?? "")} "$recorder" ${shellWord(after ?? "")}`,
      `printf '%s\\n' ${shellWord(captureResult(request, 2))}`,
      `wait "$recorder"; printf %s "$?" > ${shellWord(status)}`,
      `read never < ${shellWord(asked)}`,
    ].join("\n"),
    { mode: 0o755 },
  );
  return {
    program,
    record: (folder) => writeFile(asked, `${folder}\n`),
    ended: () => (existsSync(status) ? readFileSync(status, "utf8") : undefined),
  };
}

/**
 * A disposable Mac's privacy log while a program listed Documents and macOS
 * put its question up (`tests/fixtures/privacy-log/folder-questions.ndjson`):
 * the check for Full Disk Access, then the folder's own request.
 */
const FOLDER_REQUEST = readFileSync(
  new URL("../fixtures/privacy-log/folder-questions.ndjson", import.meta.url),
  "utf8",
)
  .split("\n")
  .filter((text) => /msgID=154\.5[12],/.test(text));
const FOLDER_APP = /\bpid=919\b/g;
const FOLDER_PROGRAM = /\bpid=930\b/g;

/**
 * A stand-in for macOS's log reader that starts a real program in `dir` on
 * `hold(dir)`, as a crewmate's command would, and prints what macOS logs
 * while its question about Documents holds that program, which the log names
 * `ls`. `answer` prints macOS's answer. `ended` answers the program's exit
 * status once it is gone, 137 when it was killed.
 */
export function standInFolderLog(): {
  program: string;
  hold: (dir: string) => Promise<void>;
  answer: (value: "allowed" | "refused") => Promise<void>;
  ended: () => string | undefined;
} {
  const dir = scratchDir("infinitary-folder-log-");
  const program = join(dir, "log");
  const [asked, started, answered] = ["ask", "started", "answer"].map((name) => join(dir, name));
  if (!asked || !started || !answered) throw new Error("The stand-in has no pipes");
  const status = join(dir, "status");
  execFileSync("/usr/bin/mkfifo", [asked, started, answered]);
  const isAnswer = (text: string) => text.includes("AUTHREQ_RESULT: msgID=154.52,");
  const answer = FOLDER_REQUEST.find(isAnswer);
  if (!answer) throw new Error("The privacy log fixture has no answer");
  const held = join(dir, "held.ndjson");
  writeFileSync(
    held,
    `${FOLDER_REQUEST.filter((text) => !isAnswer(text))
      .join("\n")
      .replace(FOLDER_APP, "pid=@app@")
      .replace(FOLDER_PROGRAM, "pid=@program@")}\n`,
  );
  const late = join(dir, "answer.ndjson");
  writeFileSync(late, `${answer.replace("authValue=2", "authValue=@value@")}\n`);
  writeFileSync(
    program,
    [
      "#!/bin/sh",
      // Opened once and both ways: the program's end interrupts a shell that is still opening a pipe.
      `exec 3<> ${shellWord(asked)} 4<> ${shellWord(answered)}`,
      "read dir <&3",
      'cd "$dir" || exit 1',
      `( /bin/sleep 600 > /dev/null 2>&1 & echo "$!" > ${shellWord(started)}; wait "$!"; printf %s "$?" > ${shellWord(status)} ) 3>&- 4>&- &`,
      `read program < ${shellWord(started)}`,
      `/usr/bin/sed -e "s/@app@/$PPID/g" -e "s/@program@/$program/g" ${shellWord(held)}`,
      "read value <&4",
      `/usr/bin/sed -e "s/@value@/$value/" ${shellWord(late)}`,
      // An answered program goes on and ends by itself.
      'kill "$program" 2> /dev/null',
      "read never <&3",
    ].join("\n"),
    { mode: 0o755 },
  );
  return {
    program,
    hold: (folder) => writeFile(asked, `${folder}\n`),
    answer: (value) => writeFile(answered, `${value === "allowed" ? 2 : 0}\n`),
    ended: () => (existsSync(status) ? readFileSync(status, "utf8") : undefined),
  };
}
