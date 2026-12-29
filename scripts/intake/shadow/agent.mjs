/**
 * Runs one of the intake shadow's four agents with Claude Code (docs/outside-intake.md, "On
 * GitHub"): the reader with no tools, and the drafter, the judge and the checker with file reads
 * inside the checkout alone. No role has a shell, a web tool or a write tool. The answer is refused
 * before it is stored when it holds anything token-shaped, so a steered agent cannot carry the
 * plan's sign-in out through its answer.
 */

import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, parse, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { tokenShapes } from "./token-shape.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const METHOD_PATH = resolve(HERE, "../../../docs/outside-intake.md");
/** Where the workflow puts each agent's input files, inside the checkout the agent may read. */
export const INPUT_DIR = ".intake-shadow";

/**
 * Each role's model, tools and the method's sections its prompt carries. The models are pinned here
 * and do not follow the local steps, which run on whatever model the app picks for each task.
 */
export const ROLES = {
  reader: {
    model: "claude-sonnet-5-5",
    tools: [],
    sections: ["The read", "What a round reads", "What is odd"],
  },
  drafter: {
    model: "claude-sonnet-5-5",
    tools: ["Read", "Glob", "Grep"],
    // The key its answer's object holds, which tells a second whole answer from words after a first.
    answer: "drafts",
    sections: ["What a round answers", "Reproduce first", "Measure first", "Standing answers", "What is odd", "Every answer that fits"],
  },
  judge: {
    model: "claude-opus-5-5",
    tools: ["Read", "Glob", "Grep"],
    sections: ["What a round answers", "Reproduce first", "Measure first", "Which pull requests reach the review", "What is odd", "Every answer that fits"],
  },
  checker: {
    model: "claude-opus-5-5",
    tools: ["Read", "Glob", "Grep"],
    sections: ["Which bugs the crew takes", "The send task", "What is odd"],
  },
};

/** Tools that run commands, reach the network, write or start other agents; no role holds one. */
export const FORBIDDEN_TOOLS = ["Bash", "BashOutput", "KillShell", "WebFetch", "WebSearch", "Write", "Edit", "MultiEdit", "NotebookEdit", "Task", "Agent", "Skill", "SlashCommand"];

/** A run longer than this has gone wrong; the job's own time cap is the outer bound. */
export const AGENT_TIMEOUT_MS = 20 * 60_000;

/** The sections of the method page named by `titles`, each with its subsections, in page order. */
export function methodSections(markdown, titles) {
  const lines = markdown.split("\n");
  const out = [];
  const found = [];
  // A named section inside one already carried, such as "What is odd" under "The send task", is
  // found there and not carried twice.
  let carriedUntil = 0;
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].match(/^(#{2,4}) (.+)$/);
    if (!heading || !titles.includes(heading[2].trim())) continue;
    found.push(heading[2].trim());
    if (i < carriedUntil) continue;
    const level = heading[1].length;
    let end = i + 1;
    while (end < lines.length) {
      const next = lines[end].match(/^(#{1,4}) /);
      if (next && next[1].length <= level) break;
      end++;
    }
    out.push(lines.slice(i, end).join("\n").trim());
    carriedUntil = end;
  }
  const missing = titles.filter((title) => !found.includes(title));
  if (missing.length) throw new Error(`docs/outside-intake.md has no section ${missing.join(", ")}`);
  return out.join("\n\n");
}

/** The role's system prompt: its own instructions, then the method's sections it works by. */
export function systemPrompt(role, { method = readFileSync(METHOD_PATH, "utf8") } = {}) {
  const own = readFileSync(join(HERE, "prompts", `${role}.md`), "utf8").trim();
  return `${own}\n\n# The method's sections, from docs/outside-intake.md\n\n${methodSections(method, ROLES[role].sections)}\n`;
}

/**
 * Read rules that leave the agent only `cwd`: every sibling of every folder on the way down from
 * the root is denied, so the runner's temporary folder, its logs, /proc and the home folder are out
 * of reach whatever the permission mode does by default.
 */
export function readFence(cwd) {
  const deny = [];
  const root = parse(cwd).root;
  const parts = cwd.slice(root.length).split(sep).filter(Boolean);
  let here = root;
  for (const part of parts) {
    let names = [];
    try {
      names = readdirSync(here);
    } catch {
      names = [];
    }
    for (const name of names) if (name !== part) deny.push(`Read(/${join(here, name)}/**)`, `Read(/${join(here, name)})`);
    here = join(here, part);
  }
  deny.push("Read(./.git/**)");
  return deny;
}

/** A role by name, or another workflow's own `{model, tools}` (scripts/registry/review.mjs). */
const specOf = (role) => (typeof role === "string" ? ROLES[role] : role);

/** The settings each run loads, and only these: no project or user settings file is read. */
export function settingsFor(role, cwd) {
  const tools = specOf(role).tools;
  return {
    permissions: {
      defaultMode: "dontAsk",
      allow: tools.map((tool) => (tool === "Read" ? "Read(./**)" : tool)),
      deny: [...FORBIDDEN_TOOLS, ...readFence(cwd)],
    },
    // A flagged request ends its turn instead of going on with another model.
    switchModelsOnFlag: false,
    disableAllHooks: true,
  };
}

/**
 * Claude Code's arguments for one run of `role`. With `stream` it reads and prints one JSON message a
 * line, the form that carries pictures, and its result is the last line of type "result".
 */
export function claudeArgs(role, { settingsFile, promptFile, stream = false }) {
  return [
    "-p",
    "--model",
    specOf(role).model,
    "--tools",
    specOf(role).tools.join(","),
    "--disallowed-tools",
    FORBIDDEN_TOOLS.join(","),
    "--permission-mode",
    "dontAsk",
    "--setting-sources",
    "user",
    "--settings",
    settingsFile,
    "--strict-mcp-config",
    "--system-prompt-file",
    promptFile,
    ...(stream ? ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"] : ["--output-format", "json"]),
    "--no-session-persistence",
  ];
}

/**
 * Why this attempt of a GitHub run may not start an agent, or null. The list counts its batches in
 * the day's ledger, and starting only a run's failed jobs again, or one job, reuses an earlier
 * attempt's list without running it, so those batches would be counted nowhere. A run on GitHub
 * whose list attempt is missing is refused too; off GitHub, as in the replay, there is no attempt.
 */
export function uncountedAttempt({ listAttempt, runAttempt }) {
  if (!runAttempt || listAttempt === runAttempt) return null;
  return `Not started: this is attempt ${runAttempt} of the run, and its batches were counted in attempt ${listAttempt || "unknown"}. Start a new run instead, with Run workflow on this workflow's page: it lists and counts again.`;
}

/**
 * The environment Claude Code runs with, built from nothing: the plan's token and a scratch home,
 * never the job's own variables, so no GitHub token or runner secret reaches it.
 */
export function claudeEnv({ token, home, path = process.env.PATH }) {
  if (!token) throw new Error("CLAUDE_CODE_OAUTH_TOKEN is not set");
  return {
    PATH: path,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CLAUDE_CODE_OAUTH_TOKEN: token,
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1",
    DISABLE_AUTOUPDATER: "1",
    LANG: "C.UTF-8",
  };
}

const LIMITED = /usage limit|hit your (?:\w+ )?limit|rate.?limit|\b429\b/i;

/**
 * Why Claude Code printed no result, as one of a few fixed sentences: its stderr can echo what the
 * run read, so none of its own words are passed on.
 */
export function noResultReason(stderr) {
  if (/bubblewrap is required/i.test(stderr)) return "Claude Code could not start: bubblewrap is not installed";
  if (/could not start/i.test(stderr)) return "Claude Code could not start";
  return "Claude Code printed no JSON result";
}

/**
 * Reads Claude Code's JSON result. Returns the answer object the role printed, its usage, and
 * whether a plan limit stopped it or the model's safeguards did; the raw text is refused first when it holds a token shape.
 * With `key`, the answer is the last object that has it, whatever words came first.
 */
export function readResult(stdout, stderr = "", key = null) {
  const shapes = tokenShapes(stdout);
  if (shapes.length) return { refused: shapes };
  let result;
  try {
    result = JSON.parse(stdout);
  } catch {
    return { error: noResultReason(stderr) };
  }
  const usage = result.usage ?? {};
  const tokens = {
    input: usage.input_tokens ?? 0,
    output: usage.output_tokens ?? 0,
    cacheRead: usage.cache_read_input_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
  };
  // Only the count and tool names of refused calls are kept: their inputs can name what a steered
  // agent tried to read.
  const refusedCalls = Array.isArray(result.permission_denials) ? result.permission_denials : [];
  const denials = { count: refusedCalls.length, tools: [...new Set(refusedCalls.map((d) => String(d?.tool_name ?? "")))].sort() };
  const facts = { tokens, turns: result.num_turns ?? null, costUsd: result.total_cost_usd ?? null, denials };
  if (result.is_error) {
    const said = String(result.result ?? result.subtype ?? "");
    return { ...facts, flagged: result.stop_reason === "refusal", limited: LIMITED.test(said), error: LIMITED.test(said) ? "a plan limit stopped the run" : "Claude Code ended with an error" };
  }
  const answer = readAnswer(String(result.result ?? ""), key);
  return answer === undefined ? { ...facts, error: UNREADABLE } : { ...facts, answer };
}

/** The error of a run whose answer no reading below makes one JSON object; the run is asked once more. */
export const UNREADABLE = "the answer is not one JSON object";

function parseAnswer(text, key) {
  const end = text.lastIndexOf("}") + 1;
  // The words before an answer can hold brackets and fenced code of their own. The key tells the
  // answer from an object inside it, which is all a cut-off one would leave whole; scanning from the
  // first brace, a second whole answer after a first one is the one read.
  for (const { index } of key ? text.slice(0, end).matchAll(/\{/g) : [])
    try {
      const answer = JSON.parse(text.slice(index, end));
      if (key in answer) return answer;
    } catch {}
  const fenced = text.match(/```(?:json)?\s*\n([\s\S]*?)\n```/);
  try {
    return JSON.parse(fenced ? fenced[1] : text.slice(text.indexOf("{"), end));
  } catch {
    return undefined;
  }
}

/**
 * The answer in `text`, read as written or after one of two mends of slips drafters made on GitHub;
 * undefined when none parses. A mend changes only quotation marks or a brace outside every string,
 * so no word of the answer is changed or guessed.
 */
export function readAnswer(text, key = null) {
  const asWritten = parseAnswer(text, key);
  if (asWritten !== undefined) return asWritten;
  const fenced = text.match(/```(?:json)?\s*\n([\s\S]*?)\n```/);
  const body = fenced ? fenced[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const unquoted = unescapedQuotes(body);
  for (const mended of [unquoted, withoutOneCloser(body), unquoted && withoutOneCloser(unquoted)]) {
    if (!mended) continue;
    const answer = parseAnswer(mended, key);
    if (answer !== undefined) return answer;
  }
  return undefined;
}

/**
 * `text` with each string written as `\"...\"` outside any string turned into a plain one, as a
 * drafter does when it writes the rest of its answer as if still inside a reply's text; null when
 * there is none, or when such a string holds a backslash or a bare quotation mark of its own, whose
 * meaning would then be a guess.
 */
function unescapedQuotes(text) {
  let out = "";
  let found = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "\\" && text[i + 1] === '"') {
      const close = text.indexOf('\\"', i + 2);
      if (close < 0) return null;
      const inner = text.slice(i + 2, close);
      if (/["\\]/.test(inner)) return null;
      out += `"${inner}"`;
      found = true;
      i = close + 1;
    } else out += c;
  }
  return found ? out : null;
}

/**
 * `text` without one closing brace or bracket, when removing one outside every string makes it parse
 * and every such removal reads the same; null otherwise, since two readings would be a guess.
 */
function withoutOneCloser(text) {
  let reading = null;
  let kept = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      while (++i < text.length && text[i] !== '"') if (text[i] === "\\") i++;
      continue;
    }
    if (c !== "}" && c !== "]") continue;
    const candidate = text.slice(0, i) + text.slice(i + 1);
    let parsed;
    try {
      parsed = JSON.stringify(JSON.parse(candidate));
    } catch {
      continue;
    }
    if (reading !== null && parsed !== reading) return null;
    reading = parsed;
    kept = candidate;
  }
  return kept;
}

/** Writes the role's settings and prompt into `home` and returns Claude Code's arguments for them. */
export function prepareRun(role, { cwd, home }) {
  mkdirSync(join(home, ".claude"), { recursive: true });
  const settingsFile = join(home, `settings-${role}.json`);
  const promptFile = join(home, `prompt-${role}.md`);
  writeFileSync(settingsFile, JSON.stringify(settingsFor(role, cwd)));
  writeFileSync(promptFile, systemPrompt(role));
  return claudeArgs(role, { settingsFile, promptFile });
}

/** Runs Claude Code once; resolves with its stdout and stderr, neither of which a caller may print or store. */
export function runClaude({ claude, args, env, cwd, input, timeoutMs = AGENT_TIMEOUT_MS }) {
  return new Promise((done, fail) => {
    const child = spawn(claude, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", fail);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ stdout, code, stderr });
    });
    // A Claude Code that exits before it reads the whole prompt breaks the pipe; unhandled, that
    // write error would end this process before the reason and the usage record are written.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

async function attemptOnce({ claude, args, env, cwd, input, role, timeoutMs }) {
  const { stdout, code, stderr } = await runClaude({ claude, args, env, cwd, input, timeoutMs });
  return { code, stderr, read: readResult(stdout, stderr, ROLES[role].answer ?? null) };
}

/** Adds one attempt's usage into `spent`; a total stays null until an attempt reports it. */
function addUsage(spent, read) {
  if (read.tokens) {
    spent.tokens ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    for (const key of Object.keys(spent.tokens)) spent.tokens[key] += read.tokens[key] ?? 0;
  }
  if (read.turns != null) spent.turns = (spent.turns ?? 0) + read.turns;
  if (read.costUsd != null) spent.costUsd = (spent.costUsd ?? 0) + read.costUsd;
  if (read.denials) {
    const tools = new Set([...(spent.denials?.tools ?? []), ...read.denials.tools]);
    spent.denials = { count: (spent.denials?.count ?? 0) + read.denials.count, tools: [...tools].sort() };
  }
  return spent;
}

function writeUsage(file, { role, batch, startedAt, attempts, code, stderr, read, spent }) {
  const record = {
    role,
    model: ROLES[role].model,
    batch,
    startedAt,
    endedAt: new Date().toISOString(),
    attempts,
    exitCode: code,
    stderrBytes: Buffer.byteLength(stderr),
    ...spent,
    limited: Boolean(read.limited),
    refused: read.refused ?? null,
    error: read.error ?? null,
  };
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      role: { type: "string" },
      input: { type: "string" },
      cwd: { type: "string" },
      out: { type: "string" },
      usage: { type: "string" },
      batch: { type: "string", default: "" },
      claude: { type: "string", default: "claude" },
      home: { type: "string" },
    },
  });
  const role = values.role;
  if (!ROLES[role] || !values.input || !values.cwd || !values.out || !values.usage || !values.home) {
    console.error("Usage: agent.mjs --role reader|drafter|judge|checker --input FILE --cwd DIR --home DIR --out FILE --usage FILE [--batch 1,2] [--claude PATH]");
    process.exit(2);
  }
  const uncounted = uncountedAttempt({ listAttempt: process.env.LIST_ATTEMPT, runAttempt: process.env.GITHUB_RUN_ATTEMPT });
  if (uncounted) {
    console.log(`::error::${uncounted}`);
    process.exit(6);
  }
  const cwd = resolve(values.cwd);
  const home = resolve(values.home);
  const args = prepareRun(role, { cwd, home });
  const batch = values.batch.split(",").filter(Boolean).map(Number);
  const startedAt = new Date().toISOString();
  const env = claudeEnv({ token: process.env.CLAUDE_CODE_OAUTH_TOKEN, home });
  const input = readFileSync(values.input, "utf8");
  const started = Date.now();
  const spent = { tokens: null, turns: null, costUsd: null, denials: null };
  let read;
  let code;
  let stderr;
  for (let attempt = 1; ; attempt++) {
    // Both attempts share one AGENT_TIMEOUT_MS, so the job's own time cap still holds a second one.
    ({ code, stderr, read } = await attemptOnce({ claude: values.claude, args, env, cwd, input, role, timeoutMs: AGENT_TIMEOUT_MS - (Date.now() - started) }));
    addUsage(spent, read);
    // Written after each attempt, so a job its time cap ends during a second one still counts the first.
    writeUsage(values.usage, { role, batch, startedAt, attempts: attempt, code, stderr, read, spent });
    if (read.error !== UNREADABLE || attempt === 2 || Date.now() - started >= AGENT_TIMEOUT_MS) break;
    console.log(`The ${role}'s answer was not one JSON object; asking once more.`);
  }
  if (read.refused) {
    console.error(`Refused the ${role}'s answer: it holds a ${read.refused.join(", ")} token shape. Nothing of it is stored.`);
    process.exit(4);
  }
  if (read.error) {
    console.error(`The ${role} gave no answer: ${read.error}.`);
    process.exit(read.limited ? 3 : 5);
  }
  writeFileSync(values.out, `${JSON.stringify(read.answer, null, 2)}\n`);
  console.log(`The ${role} answered for ${batch.length} items in ${spent.turns ?? "?"} turns.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
