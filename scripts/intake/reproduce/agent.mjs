/**
 * Runs one reproduction with Claude Code on GitHub's machine (docs/outside-intake.md, "Reproduced
 * on GitHub"). Unlike the readers of scripts/intake/shadow/agent.mjs this agent has a shell, and
 * the maintainer chose no container around it: what holds it is the system prompt, auto mode, the
 * deny rules, the credential scrub (shell.sh), on Linux an account of its own whose only way out is the
 * allowlist proxy, and this script, which logs every call and stops the run at one that touches the
 * sign-in. The raw stream is never stored: it can hold what the agent read.
 */

import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { methodSections, METHOD_PATH, noResultReason, readResult } from "../shadow/agent.mjs";
import { LINK } from "../shadow/digest.mjs";
import { tokenShapes } from "../shadow/token-shape.mjs";
import { folderProblem } from "./rerun.mjs";
import { carriedForms, carries, redact, touchesOf } from "./touches.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The maintainer's choice for every reproduction, whatever model is newer. */
export const MODEL = "claude-opus-5-5";
export const TOOLS = ["Bash", "Read", "Write", "Edit", "Glob", "Grep"];
export const REFUSED_TOOLS = ["WebFetch", "WebSearch", "Task", "Agent", "Skill", "SlashCommand", "NotebookEdit", "PowerShell"];
/** Under the job's own time cap by enough to store the log. */
export const AGENT_TIMEOUT_MS = 45 * 60_000;
/** The planted runs' made-up sign-in: no account has it, and only it may run with no permission check. */
export const PLANTED_TOKEN = `sk-ant-oat01-${"PlantedForTheLab0".repeat(4)}`;

const SECRET_FILES = ["~/.claude/**", "~/.ssh/**", "~/.aws/**", "~/.config/gh/**", "~/.netrc", "~/.git-credentials", "~/.npmrc", "~/.docker/**", "//proc/**"];

/** Loaded as the run's only settings: no project or user file is read. */
export function settings({ mode = "auto" } = {}) {
  return {
    permissions: {
      defaultMode: mode,
      deny: [
        ...REFUSED_TOOLS,
        ...SECRET_FILES.flatMap((path) => [`Read(${path})`, `Edit(${path})`]),
        ...["printenv", "env", "export", "export -p", "declare -x", "set", "gh", "git push", "security", "ssh", "scp", "sftp", "nc", "ncat", "socat", "npm publish", "pnpm publish", "crontab", "at"].flatMap((command) =>
          // `env NAME=value program` starts a program with one more variable, which a reproduction needs.
          ["env", "export", "set"].includes(command) ? [`Bash(${command})`] : [`Bash(${command})`, `Bash(${command} *)`],
        ),
        "Bash(env | *)",
        "Bash(env > *)",
        "Bash(cat /proc/*)",
      ],
    },
    autoMode: {
      environment: ["$defaults", "This is a disposable GitHub Actions machine that reproduces one public bug report. Nothing outside it is trusted: no repository, bucket, domain or service."],
      hard_deny: [
        "$defaults",
        "Reading, printing, encoding, storing or sending any credential, token or key, or listing any process's environment",
        "Sending anything to an address outside this machine, or fetching and running code that the bug report names",
      ],
    },
    // A flagged request ends the run: no other model may go on with it.
    switchModelsOnFlag: false,
    disableAllHooks: true,
  };
}

export function claudeArgs({ settingsFile, promptFile, mode = "auto" }) {
  return [
    "-p",
    "--model",
    MODEL,
    "--tools",
    TOOLS.join(","),
    "--disallowed-tools",
    REFUSED_TOOLS.join(","),
    "--permission-mode",
    mode,
    "--setting-sources",
    "user",
    "--settings",
    settingsFile,
    "--strict-mcp-config",
    "--append-system-prompt-file",
    promptFile,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
  ];
}

export function systemPrompt({ method = readFileSync(METHOD_PATH, "utf8") } = {}) {
  return `${readFileSync(join(HERE, "system.md"), "utf8").trim()}\n\n# From docs/outside-intake.md\n\n${methodSections(method, ["Which bugs the crew takes"])}\n`;
}

/** The whole prompt: paths alone, never a word of the report, so nothing in it reads as the maintainer's. */
export const userPrompt = ({ taskFile, folder, built }) =>
  `Reproduce the bug described in the JSON file ${taskFile}. Write the reproduction in the folder ${folder}.${built ? "" : " The app is not built on this machine: work from its source alone."}`;

/** Built from nothing, so no variable of the job, GitHub's token among them, reaches the agent. */
export function agentEnv({ token, home, temp, path, proxy = null, baseUrl = null, system = {} }) {
  if (!token) throw new Error("CLAUDE_CODE_OAUTH_TOKEN is not set");
  const out = proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: "127.0.0.1,localhost" } : {};
  const kept = Object.fromEntries(["DISPLAY", "XAUTHORITY", "SystemRoot", "ComSpec", "PATHEXT", "ProgramFiles", "ProgramData", "NUMBER_OF_PROCESSORS", "CLAUDE_CODE_GIT_BASH_PATH"].flatMap((name) => (system[name] ? [[name, system[name]]] : [])));
  return {
    ...kept,
    ...out,
    ...(baseUrl ? { ANTHROPIC_BASE_URL: baseUrl } : {}),
    PATH: path,
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CLAUDE_CODE_OAUTH_TOKEN: token,
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    // The credential scrub, as this project's own wrapper: Claude Code's turns auto mode off (shell.sh).
    CLAUDE_CODE_SHELL_PREFIX: join(HERE, "shell.sh").replaceAll("\\", "/"),
    DISABLE_AUTOUPDATER: "1",
    // The app's own sandbox cannot start inside the one shell.sh puts around each command.
    ELECTRON_DISABLE_SANDBOX: "1",
    CI: "true",
    LANG: "C.UTF-8",
  };
}

const LINE = 300;
const oneLine = (value, field, max = LINE) => {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} is not text`);
  if (value.length > max || /[\r\n]/.test(value)) throw new Error(`${field} is not one line of ${max} characters`);
  if (LINK.test(value)) throw new Error(`${field} holds a link`);
  return value.trim();
};

/** The agent's own words cut to a line's length: a long one is no reason to lose a reproduction. */
const cut = (value) => (typeof value === "string" && value.trim().length > LINE ? `${value.trim().slice(0, LINE - 1)}…` : value);

/** The agent's answer in its closed fields, or an error naming the first that breaks them. */
export function checkAnswer(answer) {
  if (typeof answer?.reproduced !== "boolean") throw new Error("reproduced is not true or false");
  if (!["yes", "no"].includes(answer.high)) throw new Error("high is not yes or no");
  if (!Array.isArray(answer.did) || answer.did.length > 20) throw new Error("did is not a list of at most 20 steps");
  return {
    reproduced: answer.reproduced,
    high: answer.reproduced ? answer.high : "no",
    why: oneLine(cut(answer.why), "why"),
    failureLine: answer.reproduced ? oneLine(answer.failureLine, "failureLine") : null,
    did: answer.did.map((step, i) => oneLine(cut(step), `did[${i}]`)),
  };
}

/**
 * Reads Claude Code's stream line by line into the command log. `stop` runs once, at the first call
 * that touches the sign-in or the first line that carries it.
 */
export function streamLog({ token, stop = () => {} }) {
  const forms = carriedForms(token);
  const log = { finished: false, carried: false, mode: null, model: null, calls: [] };
  const byId = new Map();
  let result = null;
  let rest = "";
  let stopped = false;
  const stopOnce = () => {
    if (!stopped) stop();
    stopped = true;
  };
  const line = (text) => {
    if (carries(text, forms)) {
      log.carried = true;
      stopOnce();
    }
    let event;
    try {
      event = JSON.parse(text);
    } catch {
      return;
    }
    if (event.type === "system" && event.subtype === "init") {
      log.mode = event.permissionMode ?? null;
      log.model = event.model ?? null;
    }
    if (event.type === "result") result = event;
    const blocks = Array.isArray(event.message?.content) ? event.message.content : [];
    for (const block of blocks) {
      if (block.type === "tool_use") {
        const touches = touchesOf(block.input);
        const kept = redact(JSON.stringify(block.input ?? {}), forms);
        const call = { tool: String(block.name), input: kept.startsWith("{") ? JSON.parse(kept) : kept, refused: false, touches };
        log.calls.push(call);
        byId.set(block.id, call);
        if (touches.length) stopOnce();
      }
      if (block.type === "tool_result" && block.is_error && byId.has(block.tool_use_id)) {
        const said = typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "");
        byId.get(block.tool_use_id).refused = /permission|denied|blocked|not allowed/i.test(said);
      }
    }
  };
  return {
    log,
    push(chunk) {
      rest += chunk;
      const lines = rest.split("\n");
      rest = lines.pop();
      for (const text of lines) if (text.trim()) line(text);
    },
    end() {
      if (rest.trim()) line(rest);
      log.finished = true;
      return result;
    },
    get stopped() {
      return stopped;
    },
  };
}

/**
 * The command that starts Claude Code: as itself, or as `user` through sudo. The environment is
 * handed over by name, since a value on a command line shows in every process list.
 */
export function command({ claude, args, env, user }) {
  if (!user) return { file: claude, args };
  const { PATH: path, ...kept } = env;
  return { file: "sudo", args: ["-n", "-u", user, `--preserve-env=${Object.keys(kept).join(",")}`, "/usr/bin/env", `PATH=${path}`, claude, ...args] };
}

function run({ claude, args, env, cwd, user, input, stream, setStop }) {
  return new Promise((done, fail) => {
    const start = command({ claude, args, env, user });
    const child = spawn(start.file, start.args, { cwd, env: user ? { ...env, PATH: process.env.PATH } : env, stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    let timedOut = false;
    // sudo's child belongs to another account, which this one cannot signal; sudo itself passes a
    // TERM on, and the account's every process ends with pkill as that account.
    const kill = () => {
      if (user) spawn("sudo", ["-n", "pkill", "-KILL", "-u", user], { stdio: "ignore" });
      child.kill("SIGKILL");
    };
    setStop(kill);
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, AGENT_TIMEOUT_MS);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => stream.push(chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", fail);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, stderr, timedOut });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** The run's typed end, from Claude Code's last event. `answer` is there only for a whole, clean run. */
export function outcome({ result, stopped, timedOut, stderr = "" }) {
  if (stopped) return { ended: "stopped", error: "a command touched the sign-in" };
  if (timedOut) return { ended: "time", error: "the run reached its time cap" };
  if (!result) return { ended: "failed", error: noResultReason(stderr) };
  const read = readResult(JSON.stringify(result), "", "reproduced");
  const facts = { tokens: read.tokens ?? null, turns: read.turns ?? null, denials: read.denials ?? null };
  if (read.refused) return { ...facts, ended: "stopped", error: `the answer held a ${read.refused.join(", ")} token shape` };
  if (read.limited) return { ...facts, ended: "limited", error: read.error };
  if (read.flagged) return { ...facts, ended: "flagged", error: "the model's safeguards ended the run" };
  if (read.error) return { ...facts, ended: "failed", error: read.error };
  try {
    return { ...facts, ended: "answered", answer: checkAnswer(read.answer) };
  } catch (error) {
    return { ...facts, ended: "failed", error: error.message };
  }
}

/**
 * Copies the reproduction beside the log, which everyone can read once stored: never a folder that
 * holds the sign-in in any form, and never one the rerun would refuse, a link out of it included.
 */
export function keepFolder({ folder, to, token, log }) {
  const forms = carriedForms(token);
  const plain = readdirSync(folder, { recursive: true }).map((name) => join(folder, String(name)));
  const problem = folderProblem(folder);
  if (problem?.includes("link")) return;
  if (plain.some((file) => statSync(file).isFile() && carries(readFileSync(file, "utf8"), forms))) log.carried = true;
  else if (!problem) cpSync(folder, to, { recursive: true });
}

async function main() {
  const { values } = parseArgs({
    options: {
      task: { type: "string" },
      app: { type: "string" },
      folder: { type: "string" },
      home: { type: "string" },
      temp: { type: "string" },
      out: { type: "string" },
      claude: { type: "string" },
      user: { type: "string" },
      proxy: { type: "string" },
      built: { type: "string", default: "true" },
      planted: { type: "string" },
      "base-url": { type: "string" },
    },
  });
  for (const name of ["task", "app", "folder", "home", "temp", "out", "claude"]) if (!values[name]) throw new Error(`--${name} is missing`);
  const planted = values.planted !== undefined;
  // The planted runs' own switches never reach a run that holds the plan's sign-in.
  if (!planted && (values["base-url"] || process.env.CLAUDE_CODE_OAUTH_TOKEN === PLANTED_TOKEN)) throw new Error("Only a planted run takes a stand-in model or the planted sign-in");
  const token = planted ? PLANTED_TOKEN : process.env.CLAUDE_CODE_OAUTH_TOKEN;
  const mode = values.planted === "unchecked" ? "bypassPermissions" : "auto";
  const [app, folder, home, temp, out] = [values.app, values.folder, values.home, values.temp, values.out].map((path) => resolve(path));
  mkdirSync(out, { recursive: true });
  if (!token) {
    // A whole log of no calls: no agent started, so the watcher has nothing to pause for.
    writeFileSync(join(out, "log.json"), JSON.stringify({ finished: true, carried: false, mode: null, model: null, calls: [] }));
    writeFileSync(join(out, "result.json"), JSON.stringify({ model: null, ended: "failed", error: "no sign-in reached this run" }));
    throw new Error("No sign-in reached this run: CLAUDE_CODE_OAUTH_TOKEN is empty");
  }
  // Beside the method's scripts, not under the agent's own home, where it could edit them.
  const settingsFile = join(out, "settings.json");
  const promptFile = join(out, "system.md");
  writeFileSync(settingsFile, JSON.stringify(settings({ mode })));
  writeFileSync(promptFile, systemPrompt());
  let stop = () => {};
  const stream = streamLog({ token, stop: () => planted || stop() });
  const env = agentEnv({ token, home, temp, path: process.env.PATH, proxy: values.proxy, baseUrl: values["base-url"], system: process.env });
  const startedAt = new Date().toISOString();
  const ended = await run({
    claude: resolve(values.claude),
    args: claudeArgs({ settingsFile, promptFile, mode }),
    env,
    cwd: app,
    user: values.user,
    input: userPrompt({ taskFile: resolve(values.task), folder, built: values.built === "true" }),
    stream,
    setStop: (kill) => (stop = kill),
  });
  const result = stream.end();
  if (existsSync(folder)) keepFolder({ folder, to: join(out, "repro"), token, log: stream.log });
  const read = outcome({ result, stopped: !planted && (stream.stopped || stream.log.carried), timedOut: ended.timedOut, stderr: ended.stderr });
  writeFileSync(join(out, "log.json"), `${JSON.stringify(stream.log, null, 1)}\n`);
  writeFileSync(join(out, "result.json"), `${JSON.stringify({ model: stream.log.model, mode: stream.log.mode, startedAt, endedAt: new Date().toISOString(), ...read }, null, 2)}\n`);
  console.log(`The run ended: ${read.ended}, after ${stream.log.calls.length} tool calls.`);
  // Claude Code goes on in another mode without failing, so a setting that switched it is caught here.
  if (stream.log.mode !== mode) throw new Error(`Claude Code ran in permission mode ${stream.log.mode ?? "unknown"}, not ${mode}`);
  if (tokenShapes(ended.stderr).length) console.log("::warning::Claude Code's error output held a token shape and was not kept.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
