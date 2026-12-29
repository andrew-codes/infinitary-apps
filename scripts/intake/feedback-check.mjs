/**
 * The check before each write of the Discord feedback method (docs/discord-feedback.md, "The check"):
 * an issue or comment on GitHub, or a message in the thread. It reads what the send task saved just
 * before the write, prints each reason to hold the write, and never prints a draft's own words, so a
 * key it finds goes nowhere.
 *
 *   node scripts/intake/feedback-check.mjs --write issue --saved DIR --draft request.json \
 *     --thread ID --message ID --matter 1 --read-at TIME
 *
 * A write is held when a reading it needs is missing or incomplete: not knowing is never a pass.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { FROM_DISCORD, NEEDS_TRIAGE } from "../intake-labels.mjs";
import { isFromDiscord, isToldKey, readDiscordMark, trustedCommentMark, trustedMark } from "./discord-mark.mjs";
import { parseSaved } from "./owed-items.mjs";
import { tokenShapes } from "./shadow/token-shape.mjs";

/** The most the crew writes in any 24 hours, so a flood of posts cannot become a flood of issues. */
export const LIMITS = Object.freeze({ issuesPerPerson: 3, issues: 10, messages: 40 });
export const DAY_MS = 24 * 60 * 60 * 1000;
/** A message in the thread is shorter than this many characters. */
export const MESSAGE_CHARS = 600;
/** The one address a draft may hold: where a security report goes. */
export const SECURITY_ADDRESS = "help@getinfinitary.com";
/** What an issue filed from Discord opens with. */
export const AGENT_LINE = "*An AI agent wrote this issue from a post on Infinitary's Discord, in its own words.*";
export const WRITES = Object.freeze(["issue", "comment", "answer", "notice", "claim", "relay", "takedown"]);

const FORMS = new URL("../../.github/ISSUE_TEMPLATE/", import.meta.url);
export const FORM_KINDS = Object.freeze(["bug", "idea", "question"]);

/** The headings an issue form requires, read from the form so the two never differ. */
export function requiredHeadings(kind) {
  if (!formHeadings.has(kind)) {
    const form = readFileSync(new URL(`${kind}.yml`, FORMS), "utf8");
    const required = form.split(/^ {2}- type: /m).filter((field) => /^ {6}required: true$/m.test(field));
    formHeadings.set(kind, required.map((field) => field.match(/^ {6}label: (.+)$/m)?.[1].trim()));
  }
  return formHeadings.get(kind);
}
const formHeadings = new Map();

/** What keeps an issue's body from being the one its form would have made, behind the line that says an agent wrote it. */
export function issueShape(body, kind) {
  const problems = [];
  const lines = body.split("\n");
  if (lines[0] !== AGENT_LINE) problems.push({ check: "opening", message: `The issue opens with this line alone: ${AGENT_LINE}` });
  for (const heading of kind ? requiredHeadings(kind) : []) {
    const start = lines.indexOf(`### ${heading}`);
    const end = lines.findIndex((line, i) => i > start && line.startsWith("### "));
    const under = lines.slice(start + 1, end < 0 ? undefined : end).join("\n").replace(/<!--.*?-->/gs, "");
    if (start < 0 || !under.trim()) problems.push({ check: "form", message: `The ${kind} form needs words under "### ${heading}".` });
  }
  return problems;
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
const DISCORD_TOKEN = /[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/;
/** A long unbroken run with a digit, a capital and a small letter: a key of a maker no shape names. */
const LONG_KEY = /(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])[A-Za-z0-9_-]{32,}/;
const MENTION = /(?:^|[^\p{L}\p{N}._%+/-])@([A-Za-z0-9][A-Za-z0-9-]*)/gu;

/** What private detail `text` holds, by kind, never the detail itself. */
export function privateDetails(text, { allowSecurityAddress = false } = {}) {
  const found = [];
  if (tokenShapes(text).length || DISCORD_TOKEN.test(text) || LONG_KEY.test(text)) found.push("a key");
  const emails = [...text.matchAll(EMAIL)].map(([email]) => email.toLowerCase());
  if (emails.some((email) => !(allowSecurityAddress && email === SECURITY_ADDRESS))) found.push("an email address");
  return found;
}

/** Discord's IDs grow with time, so the larger of two is the newer message. */
const newer = (a, b) => BigInt(a) > BigInt(b);
const at = (time) => Date.parse(time ?? "");
/** A time that cannot be read counts as today, so it never makes room under a limit. */
const inDay = (time, now) => !(now - at(time) >= DAY_MS);
const isBot = (message) => message.author?.bot === true;
const markKey = ({ thread, message, matter }) => `${thread}/${message}/${matter}`;

function draftProblems({ write, draft, target, credit }) {
  const problems = [];
  const hold = (check, message) => problems.push({ check, message });
  const words = [draft.title, draft.body, draft.content].filter((part) => typeof part === "string").join("\n");
  if (!words.trim()) hold("draft", "The draft holds no words.");
  const toThread = ["answer", "notice", "relay"].includes(write);
  for (const detail of privateDetails(words, { allowSecurityAddress: toThread }))
    hold("private", `The draft holds ${detail}. Write it again without it, and post nothing of this one.`);

  if (toThread) {
    if (draft.content?.length >= MESSAGE_CHARS) hold("length", `A message is under ${MESSAGE_CHARS} characters; this one is ${draft.content.length}.`);
    if (draft.channel !== target.thread) hold("thread", "The draft names another channel than the thread it answers.");
    return problems;
  }

  for (const [, name] of words.matchAll(MENTION))
    if (name.toLowerCase() !== credit?.toLowerCase()) hold("mention", "The draft mentions a GitHub account its author did not give as their own.");

  const mark = readDiscordMark(draft.body);
  if (!mark || markKey(mark) !== markKey(target)) hold("mark", "The body needs exactly one mark, naming this thread, message and matter.");
  if (write !== "issue") return problems;

  if (!new RegExp(String.raw`https://discord\.com/channels/\d+/${target.thread}\b`).test(draft.body ?? "")) hold("link", "The issue links to its thread.");
  if (!draft.title?.trim()) hold("title", "The issue needs a title.");
  const labels = draft.labels ?? [];
  const kind = FORM_KINDS.find((name) => labels.includes(name));
  if (!kind || labels.length !== 3 || !labels.includes(NEEDS_TRIAGE) || !labels.includes(FROM_DISCORD))
    hold("labels", `The issue carries ${FROM_DISCORD}, ${NEEDS_TRIAGE} and one of ${FORM_KINDS.join(", ")}, and nothing else.`);
  return [...problems, ...issueShape(draft.body ?? "", kind)];
}

/** Why a thread cannot be written to now: a message or an edit the draft never saw, or an answer already there. */
function threadProblems({ write, draft, target, thread, readAt }) {
  const problems = [];
  const hold = (check, message) => problems.push({ check, message });
  const people = thread.filter((message) => !isBot(message));
  const answered = people.find((message) => message.id === target.message);
  if (!answered) hold("thread", "The saved thread does not hold the message this write answers. Read the thread again; if it was deleted, write nothing.");
  if (people.some((message) => newer(message.id, target.message))) hold("newer", "The thread has a newer message than the one this write answers. Read it before writing.");
  if (!Number.isFinite(at(readAt))) hold("read-at", "Name when the draft's reader read the thread, with --read-at.");
  else if (people.some((message) => message.edited && at(message.edited) > at(readAt))) hold("edited", "A message was edited after the draft's reader read it. Read the thread again.");

  if (write === "answer") {
    if (draft.reply_to !== target.message) hold("reply", "An answer replies to the message it answers.");
    if (thread.some((message) => isBot(message) && message.replyTo && !newer(target.message, message.replyTo))) hold("answered", "That message already has its answer.");
    const pinged = draft.ping ?? [];
    if (pinged.some((id) => id !== answered?.author.id)) hold("ping", "An answer pings only the person it answers.");
  }
  if (write === "notice" || write === "relay") {
    if (draft.reply_to) hold("reply", "Only an answer replies to a message, since the reply is what shows the message was answered.");
    if (thread.some((message) => isBot(message) && message.content?.trim() === draft.content?.trim())) hold("answered", "The thread already holds these words.");
    const opener = thread.find((message) => message.id === target.thread)?.author.id;
    if ((draft.ping ?? []).some((id) => id !== opener)) hold("ping", "A message pings only the thread's author.");
  }
  return problems;
}

function messageLimit({ sent, now }) {
  if (!sent) return [{ check: "unread", message: "Save the bot's own messages of the last day as sent-1, so the day's limit can be read." }];
  const today = new Set(sent.messages.filter((message) => inDay(message.time, now)).map((message) => message.id));
  if (today.size >= LIMITS.messages) return [{ check: "limit", message: `The bot sent ${today.size} messages in the last 24 hours, and the limit is ${LIMITS.messages}.` }];
  if (sent.messages.length < sent.total && sent.messages.every((message) => inDay(message.time, now)))
    return [{ check: "unread", message: "The bot sent more messages than the saved search holds. Save its next page as sent-2." }];
  return [];
}

/** Why no issue may be filed now: the matter has one, or a limit is reached. */
function issueProblems({ target, issues, login, authors, beside, now }) {
  const problems = [];
  const hold = (check, message) => problems.push({ check, message });
  const ours = issues.filter((issue) => isFromDiscord(issue, login)).map((issue) => ({ issue, mark: trustedMark(issue, login) }));
  for (const { issue, mark } of ours) {
    if (!mark) hold("mark", `Issue #${issue.number} is labeled ${FROM_DISCORD} and holds no readable mark, so its thread cannot be told. Put its mark back first.`);
    else if (markKey(mark) === markKey(target)) hold("twice", `This matter is already issue #${issue.number}. Link that one.`);
    else if (mark.thread === target.thread && !beside.includes(issue.number))
      hold("twice", `Issue #${issue.number} came from this thread. Add to it, or name it with --beside when this is another matter.`);
  }
  const today = ours.filter(({ issue }) => inDay(issue.created_at, now));
  if (today.length >= LIMITS.issues) hold("limit", `The crew filed ${today.length} issues from Discord in the last 24 hours, and the limit is ${LIMITS.issues}.`);
  const person = authors.get(target.message);
  // An opening message nobody can read counts as this person's, so deleting posts never makes room for more.
  const theirs = today.filter(({ mark }) => !mark || (authors.get(mark.message) ?? person) === person);
  if (theirs.length >= LIMITS.issuesPerPerson)
    hold("limit", `This person has ${theirs.length} issues from the last 24 hours, counting any whose message is not saved, and the limit is ${LIMITS.issuesPerPerson}.`);
  return problems;
}

/**
 * Every reason to hold one write, empty when it may go. `saved` is what `readFeedback` returns.
 * `target` names the thread, the message and its matter.
 */
export function checkWrite({ write, draft, target, saved, readAt, now = Date.now(), issue, comment, beside = [], credit, told }) {
  if (!WRITES.includes(write)) throw new Error(`No write named ${write}; the writes are ${WRITES.join(", ")}`);
  const problems = [];
  const hold = (check, message) => problems.push({ check, message });
  const { login, issues, comments, thread } = saved;
  if (!thread) return [{ check: "unread", message: "Save the thread as thread-1 just before the write." }];
  const authors = new Map([...thread, ...saved.posts].map((message) => [message.id, message.author.id]));
  const toThread = ["answer", "notice", "relay"].includes(write);

  if (!["claim", "takedown"].includes(write)) problems.push(...draftProblems({ write, draft, target, credit }));
  if (write !== "claim") problems.push(...threadProblems({ write, draft, target, thread, readAt }));
  if (toThread) problems.push(...messageLimit({ sent: saved.sent, now }));
  if (write === "answer" || write === "notice") return problems;

  if (!login || !issues) return [...problems, { check: "unread", message: "Save the account as me-1 and every page of its issues as issues-1, issues-2 and so on." }];
  if (write === "issue") return [...problems, ...issueProblems({ target, issues, login, authors, beside, now })];

  const on = issues.find((each) => each.number === issue);
  if (write === "comment") {
    // An issue anyone opened may take a post's facts; only the comment's own mark is read, never the issue's.
    if (!comments) hold("unread", `Save every page of issue #${issue}'s comments as comments-1, comments-2 and so on.`);
    else if (comments.some((each) => { const made = trustedCommentMark(each, login); return made && markKey(made) === markKey(target); }))
      hold("twice", `Issue #${issue} already holds this matter.`);
    return problems;
  }

  // A post joined to someone else's issue has its mark, and what its thread was told, in the crew's own comment there.
  const holder = comment === undefined ? on : on && comments?.find((each) => String(each.id) === String(comment));
  const mark = !holder ? null : comment === undefined ? trustedMark(holder, login) : trustedCommentMark(holder, login);
  if (!mark) return [...problems, { check: "mark", message: `Issue #${issue}${comment === undefined ? "" : ` or its comment ${comment}`} is not one the crew wrote from Discord, so its mark is not trusted.` }];
  if (mark.thread !== target.thread) hold("thread", `Issue #${issue} came from another thread.`);
  if (write === "takedown") {
    const asker = authors.get(target.message);
    if (!asker || asker !== authors.get(mark.message)) hold("asker", "Only the person whose post the issue retells may ask for it to come down. Save that post, or leave this to the maintainer.");
    const kept = readDiscordMark(draft.body);
    if ((comment === undefined && draft.state !== "closed") || !kept || markKey(kept) !== markKey(mark)) hold("mark", "A takedown closes the issue and keeps its mark, so the post is not filed again.");
    if (kept && draft.body.replace(/<!--.*?-->/gs, "").trim() !== TAKEN_DOWN) hold("draft", `Beside its mark, the body holds only: ${TAKEN_DOWN}`);
    if (comment === undefined && draft.title !== TAKEN_DOWN_TITLE) hold("title", `The title also retells the post, so it becomes: ${TAKEN_DOWN_TITLE}`);
    return problems;
  }
  if (!told || !isToldKey(told)) return [...problems, { check: "told", message: "Name what goes back to the thread with --told, such as question:COMMENT." }];
  if (write === "claim") {
    if (mark.told.includes(told)) hold("answered", `The thread was already told ${told}.`);
    const next = readDiscordMark(draft.body);
    if (!next || markKey(next) !== markKey(mark) || next.told.join() !== [...mark.told, told].join()) hold("mark", `The new body adds ${told} to the mark and changes nothing else in it.`);
    if (withoutMark(draft.body) !== withoutMark(holder.body)) hold("draft", "A claim changes the mark alone, never the issue's words.");
  } else if (!mark.told.includes(told)) hold("claim", `Write ${told} into the issue's mark first, so a second send task cannot tell the thread twice.`);
  return problems;
}

/** The words that stand in an issue its writer asked to have taken down. */
export const TAKEN_DOWN = "The person this came from asked for it to be taken down.";

export const TAKEN_DOWN_TITLE = "Taken down at its writer's request";

const withoutMark = (body) => String(body ?? "").replace(/\r\n/g, "\n").replace(/<!-- infinitary-discord .*?-->/g, "").trim();

/** One saved Discord read: the JSON between its fence's first and last marks, or plain JSON. */
export function parseDiscordRead(text, file = "answer") {
  const open = text.match(/^\[\[discord-data fence=([0-9a-f]+)[^\n]*\]\]$/m);
  let inner = text;
  if (open) {
    const start = open.index + open[0].length;
    const end = text.indexOf(`[[/discord-data fence=${open[1]}]]`, start);
    if (end < 0) throw new Error(`${file} is cut off: read it again`);
    inner = text.slice(start, end);
  }
  try {
    return JSON.parse(inner);
  } catch {
    throw new Error(`${file} holds no Discord read: read it again`);
  }
}

/** The fields a decision reads, which a listing read without them would silently lack. */
const ISSUE_FIELDS = ["number", "body", "created_at", "user", "labels"];

function listing(value, file, fields) {
  const inner = value?.items ?? value?.body ?? value;
  const items = Array.isArray(inner) ? inner : inner === "0 items" ? [] : null;
  if (!items) throw new Error(`${file} holds no list: read it again`);
  for (const item of items)
    for (const field of fields) if (item[field] === undefined) throw new Error(`${file} was read without ${field}: read it again with that field`);
  return items;
}

/**
 * Reads every saved answer in `dir`, by file name: `me-1`, `issues-N`, `filed-N`, `comments-N`,
 * `thread-1`, `post-N` and `sent-N`, each with any ending. A listing whose last page is missing
 * throws, since a matter's earlier issue could be on it.
 */
export function readFeedback(dir) {
  const saved = { login: null, issues: null, comments: null, thread: null, posts: [], sent: null };
  const filed = [];
  const pages = { issues: { files: 0, more: 0 }, comments: { files: 0, more: 0 } };
  for (const name of readdirSync(dir).sort()) {
    const kind = name.match(/^(me|issues|filed|comments|thread|post|sent)-\d+(?:\.\w+)?$/)?.[1];
    if (!kind) continue;
    const text = readFileSync(join(dir, name), "utf8");
    if (kind === "me") saved.login = parseSaved(text, name)?.body?.login ?? null;
    else if (kind === "filed") {
      const value = parseSaved(text, name);
      const [made] = listing([value?.body ?? value], name, ISSUE_FIELDS);
      filed.push(made);
    } else if (kind === "issues" || kind === "comments") {
      const value = parseSaved(text, name);
      saved[kind] = [...(saved[kind] ?? []), ...listing(value, name, kind === "issues" ? ISSUE_FIELDS : ["id", "body", "user"])];
      pages[kind].files += 1;
      if (value?.nextPath) pages[kind].more += 1;
    } else {
      const value = parseDiscordRead(text, name);
      if (kind === "thread") saved.thread = [...(saved.thread ?? []), ...value];
      else if (kind === "post") saved.posts.push(value);
      else saved.sent = { total: value.total, messages: [...(saved.sent?.messages ?? []), ...value.messages] };
    }
  }
  if (pages.issues.files === 0) saved.issues = null;
  // An issue just filed joins the listing before or after GitHub's own listing shows it; the listing's copy is the newer.
  else {
    const listed = new Set(saved.issues.map((issue) => issue.number));
    saved.issues.push(...filed.filter((issue) => !listed.has(issue.number)));
  }
  for (const [kind, { files, more }] of Object.entries(pages)) if (files > 0 && more >= files) throw new Error(`The last page of ${kind} is not saved: read the path the newest page names as nextPath`);
  return saved;
}

/** Node's own parse error quotes the text, which may hold the key this check looks for. */
function readDraft(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("The draft is not one JSON request");
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      write: { type: "string" },
      saved: { type: "string" },
      draft: { type: "string" },
      thread: { type: "string" },
      message: { type: "string" },
      matter: { type: "string", default: "1" },
      "read-at": { type: "string" },
      issue: { type: "string" },
      comment: { type: "string" },
      beside: { type: "string", multiple: true, default: [] },
      credit: { type: "string" },
      told: { type: "string" },
    },
  });
  for (const name of ["write", "saved", "draft", "thread", "message"]) if (!values[name]) throw new Error(`Name --${name}`);
  const problems = checkWrite({
    write: values.write,
    draft: readDraft(values.draft),
    target: { thread: values.thread, message: values.message, matter: Number(values.matter) },
    saved: readFeedback(values.saved),
    readAt: values["read-at"],
    issue: values.issue === undefined ? undefined : Number(values.issue),
    comment: values.comment,
    beside: values.beside.map(Number),
    credit: values.credit,
    told: values.told,
  });
  if (problems.length === 0) return console.log("This write may go.");
  console.log(problems.map(({ check, message }) => `Held (${check}): ${message}`).join("\n"));
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (error) {
    // A reading this cannot use holds the write, as any other reason does.
    console.log(`Held (unread): ${error.message}`);
    process.exitCode = 1;
  }
}
