import type { BatchChange, BatchRecord } from "@shared/batches";
import type { MergeWait } from "../storage/taskRecordTypes";

/**
 * The task whose change a change in line goes right behind (docs/forge.md, "Batches of your
 * own"): the task whose approved version it was built on (`after`), or, for a pull request
 * stacked on another branch (`base` without `after`), the task whose change among `changes` has
 * that branch. A stacked change whose branch is no such change's goes behind none: the combine
 * judges whether that branch's work is in (INF-15989).
 */
export function goesBehind(
  change: Pick<BatchChange, "taskId" | "after" | "base">,
  changes: readonly Pick<BatchChange, "taskId" | "branch">[],
): string | undefined {
  if (change.after !== undefined) return change.after;
  if (change.base === undefined) return undefined;
  return changes.find((other) => other.taskId !== change.taskId && other.branch === change.base)
    ?.taskId;
}

/** A moved member orders the line but cannot hold up its rebuilt change. */
export function waitingOn(
  change: BatchChange,
  changes: readonly BatchChange[],
  carried: ReadonlySet<string>,
  closed: (id: string) => boolean,
  heads: ReadonlyMap<string, string>,
) {
  const base = goesBehind(change, changes);
  if (base !== undefined && !carried.has(base) && !closed(base)) return base;
  return change.onBatch?.members.find(
    (member) =>
      member.taskId !== change.taskId &&
      !carried.has(member.taskId) &&
      heads.get(member.taskId) === member.head,
  )?.taskId;
}

/**
 * `line`, in the order a batch takes it (`carried`), less each change `out` names and each one
 * that waits for a change left out.
 */
export function without(
  line: readonly BatchChange[],
  out: (change: BatchChange) => boolean,
  closed: (taskId: string) => boolean,
): BatchChange[] {
  const heads = new Map(line.map((change) => [change.taskId, change.head]));
  const going = new Set<string>();
  return line.filter((change) => {
    const goes = !out(change) && waitingOn(change, line, going, closed, heads) === undefined;
    if (goes) going.add(change.taskId);
    return goes;
  });
}

/**
 * The changes of `line`, in the order a batch takes it, that would not wait for `change` once it
 * came back at a new version. A version `change` is told to rebuild on carries only these: one
 * that waits for it, such as a change rebuilt over a part built on it, would leave each of the
 * two waiting for the other.
 */
export function freeOf(
  line: readonly BatchChange[],
  change: BatchChange,
  closed: (taskId: string) => boolean,
): BatchChange[] {
  // No version it comes back at is one a rebuilt change carries, so only `goesBehind` waits for it.
  const back = { ...change, head: "" };
  return without(
    line.map((entry) => (entry.taskId === change.taskId ? back : entry)),
    (entry) => entry === back,
    closed,
  );
}

/**
 * The task a change in line waits behind when no batch can carry that task's work: the
 * change, or a change in line it goes behind (`goesBehind`), is built on that task's approved
 * version (`after`), and that task has no change in the line or the open batch, no batch merged
 * its change, and it has not closed. `via` names the changes in line between them, each built on
 * the next or stacked on its branch; `wait` is that task's own kept merge wait, where one stands.
 */
export type LineBehind = { taskId: string; via?: string[]; wait?: MergeWait };

/**
 * The task out of the line a change in line waits behind (`LineBehind`), walking the tasks it
 * goes behind (`goesBehind`) through the line: `inTurn` holds a change until that task's change
 * is carried or that task closed, so a built-on task with no change in the line or the open batch holds
 * it, and every change behind it, until that task's change comes back. Undefined while the
 * walk reaches a closed task, the open batch, a task a batch merged, or a loop (`lineLoops`
 * names that). A merged task's receipt stands until its kept merge reads it and closes the task
 * (INF-14929): that close releases the change, so the task is not out of the line meanwhile.
 */
export function lineBehind(
  record: BatchRecord,
  taskId: string,
  closed: (taskId: string) => boolean = () => false,
): LineBehind | undefined {
  const via: string[] = [];
  const seen = new Set([taskId]);
  for (let at = record.line.find((entry) => entry.taskId === taskId); at; ) {
    const base = goesBehind(at, record.line);
    if (base === undefined || seen.has(base) || closed(base)) return undefined;
    if (record.open?.members.some((member) => member.taskId === base)) return undefined;
    const next = record.line.find((entry) => entry.taskId === base);
    if (!next) {
      if (record.receipts.some((receipt) => receipt.taskId === base)) return undefined;
      return { taskId: base, ...(via.length ? { via } : {}) };
    }
    via.push(base);
    seen.add(base);
    at = next;
  }
  return undefined;
}

/**
 * Why a task's kept merge waits, from its typed wait: why the task a change waits behind is
 * out of the line, and the crewmate's own stop in its idle nudge (`mergeWaitWords`).
 */
const BEHIND_WAIT_WORDS: Record<MergeWait, string> = {
  // i18n-exempt: a batch check's status words are served to models, which read English.
  conflict: "it conflicts with newer work",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  repair: "its newer version waits for a declared repair",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  evidence: "its repair waits for an independent assessment",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  checks: "its checks have not all passed",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  protected: "a rule where the project lives holds its merge",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  review: "it waits for a required review",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  computing: "the project's host is still working out whether it can merge",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  draft: "it is a draft",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  "sign-in": "the sign-in where the project lives is missing or refused",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  transient: "a network or host hiccup stopped its merge",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  outcome: "its merge's outcome is being read back",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  refused: "its merge was refused",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  "open-work": "it waits on other work to close first",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  guidance: "its crewmate has not yet answered the captain's newer words",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  queue: "its own batch place is being read",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  "host-queue": "the host's merge queue holds it",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  "host-removed": "the host removed it from its merge queue",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  questions: "its review's questions wait on the captain",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  decisions: "its crewmate's open question or a wait on the captain holds it",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  continuation: "its task waits for its scheduled continuation",
  // i18n-exempt: a batch check's status words are served to models, which read English.
  allowance: "its task waits for the plan's allowance",
};

/**
 * The batch check's words for a change waiting behind a task out of the line, such as
 * "Waiting for INF-123, which is not in line: its checks have not all passed".
 */
export function behindNoteWords(behind: LineBehind): string {
  // i18n-exempt: a batch check's status words are served to models, which read English.
  return `Waiting for ${behindChain(behind)}`;
}

/** The same note inside a sentence, as a merge answer reads it: "it waits for INF-123, ...". */
export function behindNotePlain(behind: LineBehind): string {
  // i18n-exempt: served to the crewmate in the merge answer, stays English
  return `it waits for ${behindChain(behind)}`;
}

/** Why a kept merge waits, as "its checks have not all passed": "it"/"its" is the approved change. */
export function mergeWaitWords(wait: MergeWait): string {
  // A standing approval an older build saved can still wait on one no build gives any more,
  // such as the retired round caps' `cap`, which has no words here: it reads as that saved wait.
  // i18n-exempt: a batch check's status words are served to models, which read English.
  return BEHIND_WAIT_WORDS[wait] ?? `its saved wait "${wait}" is one this version no longer gives`;
}

function behindChain(behind: LineBehind): string {
  const why = behind.wait ? `: ${mergeWaitWords(behind.wait)}` : "";
  // i18n-exempt: a batch check's status words are served to models, which read English.
  const out = `${behind.taskId}, which is not in line${why}`;
  const [first, ...rest] = behind.via ?? [];
  if (first === undefined) return out;
  // i18n-exempt: a batch check's status words are served to models, which read English.
  return [first, ...rest, out].join(", which waits for ");
}
