import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  FOLDING_KINDS,
  KEPT_KEYS,
  type LastingKind,
  NEWEST_KEYS,
} from "../src/core/storage/keptLines.ts";

/**
 * Every fact read back from a task's timeline is one a long timeline keeps
 * (docs/task-retention.md, "What is bounded"). Past the cap a line is folded
 * in the write that adds it, so a reader of a line that may fold works in
 * every short test and finds nothing on a long task.
 *
 * It reads each function in src/core that looks through a timeline
 * (`TIMELINE_READS`) or takes timeline events, and wants each key it takes
 * from an event's data on a list: `KEPT_KEYS` or `NEWEST_KEYS`, or
 * `LASTING_KEYS` below, which names what else keeps the line. It cannot tell
 * which kind a line is of: a listed key read off a kind that folds passes.
 * Nor does it follow an event's data into another function, such as a
 * schema's parse, or a name assigned after it was declared.
 */

const TIMELINE_READS = new Set([
  "timeline",
  "listFor",
  "eventsOfKinds",
  "listOfKinds",
  "eventsOfKindBetween",
  "listOfKindBetween",
]);
/**
 * Files that lose nothing to a fold: the rule itself, the fold, which carries
 * what its own row keeps, and the feed's view, which words each line it is
 * given, so a folded line leaves the feed with it.
 */
const LOSES_NOTHING = new Set([
  "src/core/storage/keptLines.ts",
  "src/core/tasks/timelineCompaction.ts",
  "src/core/tasks/taskFeed.ts",
]);
/** Types of a line on its way to a timeline, read before it is saved. */
const WRITTEN = new Set(["InsertTaskEvent"]);

type Keeps =
  /** The key rides a line of this kind, and no line of the kind folds. */
  | LastingKind
  /** Its line is written with `journal: true`. */
  | "journal"
  /** Its line stopped or started the task (`STOP_LINE`), or says where the work came from. */
  | "stop"
  | "origin"
  /** It rides a line another key keeps. */
  | "beside"
  /** The fold's own row carries it. */
  | "compacted"
  /** Only a view of the history draws it: a folded line leaves the view with it. */
  | "drawn"
  /** Nothing: its line may fold, and what its reader then leaves out is documented (docs/task-retention.md). */
  | "folds";

/** The keys read off lines that stay without their own entry in `keptLines.ts`, and what keeps each. */
export const LASTING_KEYS: Readonly<Record<string, Keeps>> = {
  action: "card_resolved",
  answers: "card_resolved",
  carried: "card_resolved",
  how: "card_resolved",
  askId: "ask",
  refused: "ask",
  starts: "ask",
  first: "ask",
  body: "answered",
  cardId: "card_resolved",
  closingSentence: "status",
  reason: "status",
  status: "status",
  beforeStart: "status",
  programStarted: "status",
  handedToFirstmate: "status",
  contexts: "briefed",
  effect: "interrupted",
  filesAt: "steered",
  inboxId: "steered",
  outcome: "steered",
  prompts: "steered",
  via: "steered",
  words: "steered",
  fromId: "unlinked",
  movedTo: "unlinked",
  type: "linked",
  parentId: "moved",
  workWait: "report",
  checkBack: "report",
  finished: "report",
  needsFirstmate: "report",
  recoveryWays: "report",
  result: "report",
  waitingOnCaptain: "report",
  whole: "report",
  model: "dispatched",
  reasoning: "dispatched",
  heavyRun: "journal",
  resultHandoff: "journal",
  specificationRevision: "journal",
  startedFromCard: "journal",
  startAsked: "journal",
  backlog: "stop",
  roomRetry: "stop",
  startPolicy: "stop",
  captainStop: "stop",
  holdEnded: "stop",
  startNotice: "stop",
  origin: "origin",
  run: "origin",
  closedAt: "beside",
  deviceId: "beside",
  ledger: "beside",
  queued: "beside",
  reviewSha: "beside",
  startPolicyChanged: "beside",
  reviewTaskId: "beside",
  lastAt: "compacted",
  observation: "drawn",
  said: "drawn",
  summary: "drawn",
  checks: "folds",
};

const KEPT = new Set<string>([
  ...Object.values(KEPT_KEYS).flat(),
  ...Object.values(NEWEST_KEYS).flat(),
]);

function readsTimeline(node: ts.Node, eventType: RegExp): boolean {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    TIMELINE_READS.has(node.expression.name.text)
  )
    return true;
  if (ts.isParameter(node) && node.type && eventType.test(node.type.getText())) return true;
  return ts.forEachChild(node, (child) => readsTimeline(child, eventType) || undefined) === true;
}

/** The expressions a value may come from, through casts, parentheses, fallbacks and conditions. */
function sourcesOf(node: ts.Expression): ts.Expression[] {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return sourcesOf(node.expression);
  if (ts.isConditionalExpression(node))
    return [...sourcesOf(node.whenTrue), ...sourcesOf(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return sourcesOf(node.right);
    if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken)
      return [...sourcesOf(node.left), ...sourcesOf(node.right)];
  }
  return [node];
}

/** The names a reader binds: to an event's data, and to what a schema's `safeParse` answered, whose `data` is no event's. */
type Names = { data: ReadonlySet<string>; parsed: ReadonlySet<string> };

/** Whether an expression is an event's `data`, read off the event or by a name bound to it. */
function isData(node: ts.Expression, names: Names): boolean {
  return sourcesOf(node).some((read) => {
    if (ts.isIdentifier(read)) return names.data.has(read.text);
    if (!ts.isPropertyAccessExpression(read) || read.name.text !== "data") return false;
    return !ts.isIdentifier(read.expression) || !names.parsed.has(read.expression.text);
  });
}

function isSafeParse(node: ts.Expression | undefined): boolean {
  return (
    node !== undefined &&
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "safeParse"
  );
}

/** The property a destructured name takes; undefined for a rest. */
function propertyOf(element: ts.BindingElement): string | undefined {
  if (element.dotDotDotToken) return undefined;
  const name = element.propertyName ?? element.name;
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : name.getText();
}

/** Whether a destructuring takes an event's `data` apart, rather than the event itself. */
function takesDataApart(pattern: ts.BindingName, names: Names): boolean {
  const { parent } = pattern;
  if (ts.isBindingElement(parent)) return propertyOf(parent) === "data";
  return (
    ts.isVariableDeclaration(parent) &&
    parent.initializer !== undefined &&
    isData(parent.initializer, names)
  );
}

/** Each name a reader binds to an event's data - a variable, a destructured `data`, the rest of one - or to a parsed answer. */
function namesIn(reader: ts.Node): Names {
  const names = { data: new Set<string>(), parsed: new Set<string>() };
  const visit = (node: ts.Node) => {
    if ((ts.isVariableDeclaration(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name)) {
      const rest = ts.isBindingElement(node) && node.dotDotDotToken !== undefined;
      if (takesDataApart(rest ? node.parent : node.name, names)) names.data.add(node.name.text);
      else if (isSafeParse(node.initializer)) names.parsed.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(reader);
  return names;
}

/** The keys a node takes from an event's data: read, destructured, indexed by a constant, or named in a cast. */
function keysTaken(
  node: ts.Node,
  names: Names,
  constants: ReadonlyMap<string, string>,
): string[] {
  if (ts.isPropertyAccessExpression(node) && isData(node.expression, names))
    return [node.name.text];
  if (ts.isElementAccessExpression(node) && isData(node.expression, names)) {
    const index = node.argumentExpression;
    if (ts.isStringLiteralLike(index)) return [index.text];
    return [constants.get(index.getText()) ?? `[${index.getText()}]`];
  }
  if (ts.isObjectBindingPattern(node) && takesDataApart(node, names))
    return node.elements.flatMap((element) => propertyOf(element) ?? []);
  if (!ts.isAsExpression(node) || !isData(node.expression, names)) return [];
  const types = ts.isUnionTypeNode(node.type) ? node.type.types : [node.type];
  return types.flatMap((type) =>
    ts.isTypeLiteralNode(type)
      ? type.members.flatMap((member) => (member.name ? [member.name.getText()] : []))
      : [],
  );
}

function isFunction(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node)
  );
}

/** A type whose own text names one of `names`, not counting what its methods and callbacks take or answer. */
function namesOne(node: ts.Node, names: ReadonlySet<string>): boolean {
  if (ts.isFunctionTypeNode(node) || ts.isMethodSignature(node)) return false;
  if (ts.isIdentifier(node) && names.has(node.text)) return true;
  return ts.forEachChild(node, (child) => namesOne(child, names) || undefined) === true;
}

/**
 * What a type naming a timeline event looks like in these files: `TaskEvent`,
 * and each type built from it, whichever file builds it.
 */
export function eventTypeIn(texts: Iterable<string>): RegExp {
  const declared = [...texts].flatMap((text) =>
    ts
      .createSourceFile("types.ts", text, ts.ScriptTarget.Latest, true)
      .statements.filter(
        (statement) => ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement),
      )
      .filter(({ name }) => !WRITTEN.has(name.text)),
  );
  const names = new Set(["TaskEvent"]);
  for (let before = 0; before !== names.size; ) {
    before = names.size;
    for (const type of declared) if (namesOne(type, names)) names.add(type.name.text);
  }
  return new RegExp(`\\b(?:${[...names].join("|")})\\b`);
}

/** Each key a file's timeline readers take from an event's data, with its line. */
export function keysRead(
  path: string,
  text: string,
  constants: ReadonlyMap<string, string> = new Map(),
  eventType: RegExp = eventTypeIn([text]),
): { key: string; at: string }[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: { key: string; at: string }[] = [];
  const collect = (node: ts.Node, names: Names) => {
    for (const key of keysTaken(node, names, constants)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      found.push({ key, at: `${path}:${line + 1}` });
    }
    ts.forEachChild(node, (child) => collect(child, names));
  };
  // The outermost function, so a predicate inside a reader is read with it.
  const find = (node: ts.Node) => {
    if (!isFunction(node)) ts.forEachChild(node, find);
    else if (readsTimeline(node, eventType)) collect(node, namesIn(node));
  };
  find(source);
  return found;
}

/** What is wrong with these reads and the ledger, one line each. */
export function problems(
  reads: readonly { key: string; at: string }[],
  lasting: Readonly<Record<string, Keeps>> = LASTING_KEYS,
): string[] {
  const read = new Set(reads.map(({ key }) => key));
  return [
    ...reads
      .filter(({ key }) => !KEPT.has(key) && !Object.hasOwn(lasting, key))
      .map(
        ({ key, at }) =>
          `${at}: reads ${key} back from a timeline, and a long timeline may have folded its line. Name the key in KEPT_KEYS or NEWEST_KEYS (src/core/storage/keptLines.ts), or in LASTING_KEYS (scripts/timeline-readers.ts) when its line stays for another reason.`,
      ),
    ...Object.entries(lasting).flatMap(([key, keeps]) => [
      ...(read.has(key) ? [] : [`LASTING_KEYS names ${key}, which no timeline reader takes.`]),
      ...((FOLDING_KINDS as readonly string[]).includes(keeps) && keeps !== "compacted"
        ? [`LASTING_KEYS says ${keeps} keeps ${key}, and lines of that kind fold.`]
        : []),
    ]),
  ];
}

/** Each `const NAME = "text"` these files export, which readers index an event's data by. */
function exportedConstants(texts: Iterable<string>): Map<string, string> {
  const found = new Map<string, string>();
  for (const text of texts)
    for (const [, name = "", value = ""] of text.matchAll(/^export const (\w+) = "([^"]+)"/gm))
      found.set(name, value);
  return found;
}

/** Every timeline read of the app's own code. */
export function timelineReads(): { key: string; at: string }[] {
  const files = new Map(
    globSync("src/core/**/*.ts")
      .filter((path) => !/\.test\.|testSupport|fixture/i.test(path) && !LOSES_NOTHING.has(path))
      .sort()
      .map((path) => [path, readFileSync(path, "utf8")] as const),
  );
  const constants = exportedConstants([
    ...files.values(),
    ...globSync("src/shared/*.ts").map((path) => readFileSync(path, "utf8")),
  ]);
  const eventType = eventTypeIn(files.values());
  return [...files].flatMap(([path, text]) => keysRead(path, text, constants, eventType));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const wrong = problems(timelineReads());
  for (const line of wrong) console.error(line);
  if (wrong.length) process.exitCode = 1;
  else console.log("timeline-readers: every fact read back from a timeline stays on a long one");
}
