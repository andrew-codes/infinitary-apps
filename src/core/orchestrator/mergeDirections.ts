import { createHash } from "node:crypto";
import type { AutomationSpec } from "@shared/automation";
import { automationWhenWords } from "@shared/automationWords";
import type { RiskDeclaration } from "@shared/cards";
import { cardWords } from "@shared/cardWords";
import { readyPresentation } from "@shared/changePresentation";
import type { DecisionAnswer } from "@shared/decisions";
import { hasChangeRequests } from "@shared/forge";
import { inLanguage } from "@shared/i18n/current";
import { formatList } from "@shared/i18n/format";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { englishOf, type SaidPart, said, saidPart, wordSaid } from "@shared/i18n/said";
import { isForkReview } from "@shared/mergeReview";
import { opensPullRequest, type RepoView } from "@shared/repos";
import { mergeQuestionDecides, type StartDirection, startSetDirection } from "@shared/taskPolicies";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { offeredRebuildBases } from "../batches/line";
import { declarationsOf } from "../batches/repairSet";
import type { EventScreenModels } from "../decisions/eventScreen";
import {
  currentMergeVersion,
  MERGE_DECISION_DEADLINE_MS,
  MERGE_QUESTION_VERSION,
  type MergeDirection,
  type MergeReaders,
  type MergingSignIn,
  mergeAnswerVersion,
  readMergeQuestion,
  type StartHold,
  startHold,
} from "../decisions/mergeQuestion";
import { MergeReadings, RADAR_READING, WORDS_READING, wordsSha } from "../decisions/mergeReadings";
import { banHolding, heldByBan, permitsMerging } from "../decisions/mergeWords";
import { currentChange } from "../storage/changeProjection";
import {
  answerAsks,
  type DecisionStore,
  type MergeFactsDigest,
  type MergeReceipt,
} from "../storage/decisionStore";
import type { DirectionApproval, MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { MergeQuestionReads, type MergeReadsAhead } from "./mergeQuestionReads";
import { mergesInOwnBatch } from "./workShape";

export type MergeDecisionInputs = {
  models: EventScreenModels & { switchMark(): number };
  ledger: Pick<
    DecisionStore,
    | "merge"
    | "recordMerge"
    | "mergeReading"
    | "recordMergeReading"
    | "mergeReadingTold"
    | "recordMergeReadingTold"
  >;
  words(record: TaskRecord): string;
  directions(repo: string): MergeDirection[];
  /** The login a merge in this project is made with on its host; undefined while no sign-in serves it. */
  mergingLogin?(project: RepoView): string | undefined;
  /** An automation rule by its id, when it still exists: its name and schedule. */
  rule?(ruleId: string): { name: string; spec: AutomationSpec } | undefined;
  /** Told once per direction's words when they are kept as unsure or most votes abstained (`MergeReadings`). */
  onUnreadable?(direction: MergeDirection): void;
  /** Every current direction, whatever it applies to: what a read ahead reads (`readAhead`). */
  everyDirection?(): MergeDirection[];
  /** Hears each change that may turn a decision use on or off; the answer stops it. */
  onUsesChanged?(listener: () => void): () => void;
} & MergeReadsAhead;
type Host = Pick<CrewSupervisorOptions, "tasks" | "repos" | "copiesOf" | "now">;
/** What the question read of the offered card: its words and the risk radar it declared. */
type OfferedCard = { title: string; text: string; risk?: RiskDeclaration };
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const short = (value: unknown) => sha(value).slice(0, 16);
/** How many times an answer that only an unread direction stopped is asked before an approval ends on it. */
const UNREAD_ASKS = 3;
const heardAs = (d: MergeDirection) => `${d.id}:${wordsSha(d)}`;

function target(record: TaskRecord, review?: string) {
  const pull = review
    ? record.delivery?.mergeReviews?.find((item) => item.id === review)
    : record.delivery?.checkTarget;
  if (pull && isForkReview(pull)) return undefined;
  const own = currentChange(record.delivery, record.branch);
  const story = readyPresentation(record.delivery?.presentation);
  const repo = pull?.repoId ?? record.repoId;
  const head = review ? pull?.headSha : (record.delivery?.headSha ?? story?.head);
  return repo && head && (!review || pull)
    ? {
        head,
        repo,
        key: JSON.stringify([
          repo,
          pull?.host ?? null,
          pull?.owner ?? null,
          pull?.name ?? null,
          pull?.base ?? record.delivery?.prBase ?? null,
          pull?.headRepoId ?? pull?.headRepo ?? null,
          pull?.number ?? own.number ?? null,
          pull?.branch ?? own.branch,
        ]),
        pull,
      }
    : undefined;
}

export function mergeAnswerWords(receipt: MergeReceipt) {
  const d = receipt.direction;
  // A start-set task's line says what its setting does with the answer.
  const start = receipt.start;
  if (start) {
    const id = `d:${start.id}`;
    if (start.hold === "changed") return saidPart("mergeStartHoldChanged", { id });
    if (start.hold === "unread") return saidPart("mergeStartHoldUnread", { id });
    if (start.hold === "risk") return saidPart("mergeStartHoldRisk", { id });
    if (start.hold === "ask") return saidPart("mergeDirectionAsk", { id });
    if (start.hold === "unpermitted") return saidPart("mergeStartHoldUnpermitted", { id });
    if (start.hold === undefined) return startSetWords(start);
  }
  if (d && receipt.choice === `ask:d:${d.id}` && receipt.stoppedBy === d.id)
    return saidPart("mergeDirectionBanUnclear", { id: `d:${d.id}` });
  if (receipt.choice === "unsure" && receipt.stoppedBy)
    return saidPart(
      receipt.answer?.value === `merge:d:${receipt.stoppedBy}`
        ? "mergeDirectionReadingStopped"
        : "mergeDirectionUnread",
      { id: `d:${receipt.stoppedBy}` },
    );
  if (d && receipt.choice === `merge:d:${d.id}`)
    return saidPart("mergeDirectionSource", { id: `d:${d.id}`, words: d.words });
  if (d && receipt.choice === `ask:d:${d.id}`)
    return saidPart("mergeDirectionAsk", { id: `d:${d.id}` });
  return receipt.choice === "none"
    ? saidPart("mergeDirectionNone")
    : saidPart("mergeDirectionUnsure");
}

/** Where a task's merging by itself came from when a direction set it at start. */
export function startSetWords(start: Pick<StartDirection, "id" | "item">) {
  return start.item
    ? saidPart("mergeStartSetItem", { id: `d:${start.id}`, item: start.item })
    : saidPart("mergeStartSet", { id: `d:${start.id}` });
}

/**
 * The one line that says a direction's words were kept as unsure: named by
 * its id and opening words, since a long list of rules would crowd the feed.
 */
export function unreadableDirectionLine(direction: Pick<MergeDirection, "id" | "text">) {
  const words = direction.text.trim();
  const opening = words.length > 120 ? `${words.slice(0, 119).trimEnd()}…` : words;
  return said("mergeReadingUnclear", { id: `d:${direction.id}`, words: opening });
}

export class SupersededMergeOffer extends Error {}

/**
 * What a direction-issued approval becomes once the facts its answer read
 * changed: it stands on the answer at the same version, ends in words that
 * say what changed, naming when only a newer version ended it, or is asked
 * again on the next run because another offer or a further change took this
 * question's place.
 */
export type MergeRecheck =
  | { stands: DirectionApproval }
  | { ends: string; newerVersion?: true }
  | "again";

/** Only a direction heard from the person themself permits a merge (docs/decision-models.md). */
const permitsMerges = (d: MergeDirection): boolean =>
  Boolean(d.heard) && d.origin === "captain-turn";

/** Each change between two digests of what the merge question read, in the catalog's words. */
export function mergeFactChanges(
  was: MergeFactsDigest | undefined,
  now: MergeFactsDigest | undefined,
): SaidPart[] {
  // A receipt from before digests were kept names no part; the facts as a whole changed.
  if (!was || !now) return [saidPart("mergeRecheckFacts")];
  const changes: SaidPart[] = [];
  const before = new Map(was.directions.map((d) => [d.id, d]));
  const after = new Set(now.directions.map((d) => d.id));
  for (const d of now.directions) {
    const old = before.get(d.id);
    if (!old) changes.push(saidPart("mergeRecheckDirectionAdded", { id: `d:${d.id}` }));
    else if (old.sha !== d.sha)
      changes.push(saidPart("mergeRecheckDirectionChanged", { id: `d:${d.id}` }));
  }
  for (const d of was.directions)
    if (!after.has(d.id)) changes.push(saidPart("mergeRecheckDirectionGone", { id: `d:${d.id}` }));
  if (was.parts.words !== now.parts.words) changes.push(saidPart("mergeRecheckWords"));
  if (was.parts.rigor !== now.parts.rigor) changes.push(saidPart("mergeRecheckRigor"));
  if (was.parts.review !== now.parts.review) changes.push(saidPart("mergeRecheckReview"));
  // An answer from before the question read the account keeps no part for it.
  if (was.parts.account !== undefined && was.parts.account !== now.parts.account)
    changes.push(saidPart("mergeRecheckAccount"));
  if (was.parts.other !== now.parts.other) changes.push(saidPart("mergeRecheckOther"));
  return changes.length ? changes : [saidPart("mergeRecheckFacts")];
}

/** The changes as one English list: an approval's end reason is kept in the host's English. */
function changeList(changes: SaidPart[]): string {
  return inLanguage(SOURCE_LANGUAGE, () =>
    formatList(changes.map((change) => wordSaid(change) ?? "")),
  );
}

/** Why asking again at the same version did not keep the approval, after what changed. */
function recheckEnd(changes: string, receipt: MergeReceipt | undefined): string {
  const d = receipt?.direction;
  if (!receipt) return englishOf(said("mergeRecheckUnasked", { changes }));
  if (d && receipt.choice === `ask:d:${d.id}`)
    return englishOf(said("mergeRecheckAsk", { changes, id: `d:${d.id}` }));
  if (receipt.choice === "none") return englishOf(said("mergeRecheckNone", { changes }));
  return englishOf(said("mergeRecheckUnsure", { changes }));
}

/** Only the ledger, at this target and with its current facts, can attest to the decision. */
export class MergeDirections {
  private readonly pending = new Map<string, { head: string }>();
  /**
   * Directions whose words on merging are out to be read for the first time:
   * one may be a ban, so a setting merges nothing past it until that read
   * ended. A read that failed holds nothing after it (`settingHeld`). Each
   * read ahead keeps its own set, so one that ends never clears what another
   * still reads, with what settles once its set was read (`heard`).
   */
  private readonly unheard = new Map<ReadonlySet<string>, Promise<void>>();
  private readonly readers: MergeReaders;
  private readonly reads: MergeQuestionReads;
  constructor(
    private readonly host: Host,
    private readonly input: MergeDecisionInputs,
  ) {
    const kept = [
      input.models,
      input.ledger,
      () => (this.host.now ? this.host.now() : Date.now()),
      input.onUnreadable ? (d: MergeDirection) => input.onUnreadable?.(d) : undefined,
    ] as const;
    this.readers = {
      radar: new MergeReadings(RADAR_READING, ...kept),
      words: new MergeReadings(WORDS_READING, ...kept),
    };
    this.reads = new MergeQuestionReads(host.tasks, this, input);
  }
  /**
   * What `current` reads for every approval standing at a start, while it is still being read
   * ahead (`MergeQuestionReads`): whoever asks `current` for all of them waits for it first.
   */
  approvalsRead(): Promise<void> | undefined {
    return this.reads.out();
  }
  enabled() {
    return this.input.models.allowsUse("merge");
  }
  /**
   * Hears the merge use turned on, until the answer is called: no direction
   * is read while it is off, so it may then meet a ban nobody read.
   */
  onTurnedOn(listener: () => void): (() => void) | undefined {
    let on = this.enabled();
    return this.input.onUsesChanged?.(() => {
      const was = on;
      on = this.enabled();
      if (on && !was) listener();
    });
  }

  /**
   * Read each direction whose words have no kept reading yet, so a merge offer
   * finds every reading kept and asks only the merge question: run at start,
   * whenever a direction is added, revised or retired, and once the merge use
   * is turned on. Nothing is read while it is off. Whether any direction's words on merging had
   * no reading, since the merges those held (`unheard`) go on or end now.
   */
  async readAhead(): Promise<boolean> {
    if (!this.enabled() || !this.input.everyDirection) return false;
    // One at a time: a first start reads every direction, and each ask opens
    // a model session. A direction with a kept reading asks nothing (`MergeReadings.read`).
    // What the words say about merging comes first for all of them, since no
    // merge under a direction stands without it.
    const directions = this.input.everyDirection();
    const { words, radar } = this.readers;
    const kept = words.kept(directions);
    const unheard = new Set(directions.filter((d) => !kept[d.id]).map(heardAs));
    const found = unheard.size > 0;
    let ended = () => {};
    this.unheard.set(unheard, new Promise((resolve) => (ended = resolve)));
    const read = async (reader: typeof words | typeof radar) => {
      for (const d of directions) {
        if (!this.enabled()) return;
        await reader.readAhead(d, () => AbortSignal.timeout(MERGE_DECISION_DEADLINE_MS));
        if (reader === words) unheard.delete(heardAs(d));
      }
    };
    try {
      await read(words);
    } finally {
      this.unheard.delete(unheard);
      ended();
    }
    await read(radar);
    return found;
  }

  /** Whether any of these directions' words are still out to be read for the first time. */
  private stillUnheard(directions: readonly MergeDirection[]): boolean {
    const reads = [...this.unheard.keys()];
    return directions.some((d) => reads.some((unheard) => unheard.has(heardAs(d))));
  }

  /**
   * What a merge the app would make by itself waits for while a direction is
   * first read (`current`): it settles once the words now out were read, when
   * whoever waited asks again. Undefined when the merge waits for no such read.
   */
  heard(record: TaskRecord, review?: string): Promise<unknown> | undefined {
    return this.unheard.size > 0 && this.current(record, review) === "checking"
      ? Promise.all(this.unheard.values())
      : undefined;
  }

  /** Whether the merge question is asked of this task's merge cards. */
  decides(record: TaskRecord): boolean {
    const policy = this.host.tasks.policiesOf(record);
    return (
      mergeQuestionDecides(policy, this.enabled()) ||
      startSetDirection(policy, this.enabled()) !== undefined
    );
  }

  /** The version a merge the app makes by itself is kept to: the one the question is asked about. */
  questionHead(record: TaskRecord, review?: string): string | undefined {
    return this.decides(record) ? target(record, review)?.head : undefined;
  }

  /** How a merge in this project is made, by the forge its host's kind is served by. */
  private mergesWith(
    delivery: string,
    project: RepoView | undefined,
    batched: boolean,
  ): MergingSignIn | null {
    if (!opensPullRequest(delivery) || !project?.host) return null;
    const { kind, name } = project.host;
    return hasChangeRequests(kind) && name
      ? { host: name, login: this.input.mergingLogin?.(project) ?? null, batched }
      : { pushedTo: name };
  }

  private facts(record: TaskRecord, head: string, repo: string, own: boolean) {
    const policy = this.host.tasks.policiesOf(record);
    // A task set at start under a direction is asked too, only to hold (`startHold`).
    const start = startSetDirection(policy, this.enabled());
    if (!policy || (!mergeQuestionDecides(policy, this.enabled()) && !start)) return undefined;
    const project = this.host.repos.get(repo);
    const batch = project?.batch;
    // The run that started the work, not only the one that filed it: a
    // backlog task a sweep starts answers that sweep's direction.
    const run = this.host.tasks.capture.startingRun(record.id);
    const rule = run ? this.input.rule?.(run.ruleId) : undefined;
    const batchDelivery = own && mergesInOwnBatch(record, project);
    return {
      batchDelivery,
      // The project's own setting: a start-set task's own is the direction's.
      projectMerges: start ? project?.autonomy === true : policy.autonomy.value,
      mergesWith: this.mergesWith(policy.delivery.value, project, batchDelivery),
      ...(start ? { start } : {}),
      captainWords: this.input.words(record),
      automation: run
        ? {
            ruleId: run.ruleId,
            ...(run.run !== undefined ? { run: run.run } : {}),
            ...(rule
              ? {
                  name: rule.name,
                  schedule: inLanguage(SOURCE_LANGUAGE, () => automationWhenWords(rule.spec)),
                }
              : {}),
          }
        : null,
      batchFix: !!batch && declarationsOf(batch, { taskId: record.id, head }).length > 0,
      care: policy.rigor.value,
      reviewAtHead:
        record.delivery?.reviewSha === head ? (record.delivery.reviewVerdict ?? null) : null,
      directions: this.input
        .directions(repo)
        .map(({ id, revision, text, origin, scope, heard }) => ({
          id,
          revision,
          text,
          origin,
          scope,
          heard,
        })),
    };
  }

  private context(record: TaskRecord, repo: string, facts: ReturnType<MergeDirections["facts"]>) {
    const project = this.host.repos.get(repo);
    return sha([facts, project?.origin, record.shape?.into ?? project?.workingBranch]);
  }

  /** The same facts as `context`, part by part, so a later reading can name the part that changed. */
  private digest(
    record: TaskRecord,
    repo: string,
    facts: NonNullable<ReturnType<MergeDirections["facts"]>>,
  ): MergeFactsDigest {
    const project = this.host.repos.get(repo);
    const { mergesWith } = facts;
    return {
      parts: {
        words: short(facts.captainWords),
        rigor: short(facts.care),
        review: short(facts.reviewAtHead),
        account: short(
          mergesWith && "host" in mergesWith ? [mergesWith.host, mergesWith.login] : mergesWith,
        ),
        other: short([
          ...(facts.start ? [facts.start] : []),
          facts.batchDelivery,
          facts.projectMerges,
          facts.automation,
          facts.batchFix,
          project?.origin,
          record.shape?.into ?? project?.workingBranch,
        ]),
      },
      directions: facts.directions.map((d) => ({ id: d.id, revision: d.revision, sha: short(d) })),
    };
  }

  /** The change `current` reads the ledger for, as the ledger names it; undefined where it reads nothing. */
  ledgerTarget(record: TaskRecord, review?: string): string | undefined {
    return target(record, review)?.key;
  }

  current(record: TaskRecord, review?: string, at?: string): MergeReceipt | "checking" | undefined {
    const t = target(record, review);
    if (!t || (at && t.head !== at) || !this.enabled()) return undefined;
    // A second offer can describe different work at the same head. Its predecessor cannot dispatch while the new question is open.
    if (this.pending.get(`${record.id}:${t.key}`)?.head === t.head) return "checking";
    const last = this.input.ledger.merge(record.id, t.key);
    const receipt = last?.head === t.head ? last : undefined;
    let facts: ReturnType<MergeDirections["facts"]>;
    try {
      facts = this.facts(record, t.head, t.repo, !t.pull);
    } catch {
      return undefined;
    }
    if (!facts) return undefined;
    const fresh = receipt?.contextSha === this.context(record, t.repo, facts);
    if (!receipt || !fresh || !answerAsks(receipt)) {
      const held = this.settingHeld(t.head, facts, receipt);
      if (held) return held;
    }
    // An answer that failed, or that an earlier version of the questions gave, may have read no
    // words of a direction still being read ahead, so it holds the setting's merge like no
    // answer. Any other answer read every direction's words.
    if (
      (!receipt ||
        !fresh ||
        receipt.outcome === "failed" ||
        !currentMergeVersion(receipt.version)) &&
      (facts.projectMerges || facts.start) &&
      this.stillUnheard(facts.directions)
    )
      return "checking";
    if (!receipt || !fresh) return undefined;
    if (!receipt.direction) return receipt;
    const d = facts.directions.find(
      (d) => d.id === receipt.direction?.id && d.revision === receipt.direction.revision,
    );
    if (!d || (receipt.choice.startsWith("merge:") && !permitsMerges(d))) return undefined;
    return receipt.choice === `merge:d:${d.id}` || receipt.choice === `ask:d:${d.id}`
      ? receipt
      : undefined;
  }

  /**
   * The ask that stands where a setting would merge without an answer that
   * settled it: the project's own setting, or one set at the task's start.
   *
   * A ban recorded, reworded or first read after the answer would otherwise go
   * unheard. The answer weighed a ban on some merges only when it read those
   * same words at this question's version; until it is asked again, such a ban
   * may cover this change. An answer that left the merge to the person stands
   * the same way after the facts it read change, while the words of the
   * direction it named do. And a merge set at start stands on the cited
   * direction's words, so with no answer at this version of the question it
   * is left to the person unless they were read as permitting merges. While
   * they are out to be read for the first time nothing is settled yet: an ask
   * then would end a kept approval that the read may let go on.
   *
   * None of these is the answer an approval under a direction was taken on, so
   * that approval asks again instead (`recheck`), as a setting's does first
   * where only an earlier version's answer is `outdated`.
   */
  private settingHeld(
    head: string,
    facts: NonNullable<ReturnType<MergeDirections["facts"]>>,
    receipt: MergeReceipt | undefined,
  ): MergeReceipt | "checking" | undefined {
    const { directions, start } = facts;
    if (!facts.projectMerges && !start) return undefined;
    const words = this.readers.words.kept(directions);
    const answered = receipt && currentMergeVersion(receipt.version) ? receipt : undefined;
    const weighed = new Map(answered?.digest?.directions.map((d) => [d.id, d.sha]));
    const ban =
      banHolding(
        directions.filter((d) => weighed.get(d.id) !== short(d)),
        words,
        undefined,
      ) ?? banHolding(directions, words, answered?.answer);
    const direction = directions.find((d) => d.id === ban?.id);
    const asked = directions.find((d) => d.id === answered?.direction?.id);
    const asks =
      answered &&
      answerAsks(answered) &&
      (start || (asked && weighed.get(asked.id) === short(asked)))
        ? answered
        : undefined;
    const held = {
      row: 0,
      head,
      version: mergeAnswerVersion(MERGE_QUESTION_VERSION),
      stateSha: "",
      contextSha: "",
    };
    if (ban && direction && !(ban.unclear && asks))
      return {
        ...held,
        choice: `ask:d:${ban.id}`,
        ...(ban.unclear ? { stoppedBy: ban.id } : {}),
        direction: { id: ban.id, revision: direction.revision, words: direction.text },
        ...(start ? { start: { ...start, hold: "banned" } } : {}),
      };
    if (asks) return asks;
    if (!start || answered) return undefined;
    const cited = directions.find((d) => d.id === start.id && d.revision === start.revision);
    const said = cited && words[cited.id];
    if (permitsMerging(said)) return undefined;
    if (cited && !said && this.stillUnheard([cited])) return "checking";
    const hold = !cited ? "changed" : !said || said === "unsure" ? "unread" : "unpermitted";
    return { ...held, choice: "unsure", start: { ...start, hold } };
  }

  /**
   * Whether the direction behind an approval a newer version ended may still
   * approve that version once its crewmate offers it (INF-17450): the merge
   * question decides this task, and the direction still applies. An answer
   * needs no reading here, since the merge card it is about takes the place
   * of the note that waits on this.
   */
  mayApproveAgain(record: TaskRecord, ended: MergeAuthorization): boolean {
    if (!ended.newerVersion || !ended.direction) return false;
    if (!mergeQuestionDecides(this.host.tasks.policiesOf(record), this.enabled())) return false;
    const { id } = ended.direction;
    try {
      // The ended approval's own project: the task may have another project's change selected now.
      return this.input
        .directions(ended.target.repoId)
        .some((d) => d.id === id && permitsMerges(d));
    } catch {
      // Directions that cannot be read approve nothing, and a card release at
      // start reads this: its note shows instead of stopping the start.
      return false;
    }
  }

  offer(
    record: TaskRecord,
    review: string | undefined,
    card: { title: string; body: string },
    risk?: RiskDeclaration,
  ): Promise<MergeReceipt | undefined> {
    return this.ask(record, review, {
      title: card.title,
      text: cardWords(card.body),
      ...(risk ? { risk } : {}),
    });
  }

  /**
   * A direction-issued approval whose answer no longer reads as current
   * (`current`): when only the facts the question read changed - a
   * direction recorded, revised or retired, the captain's words, the
   * rigor or the review - the question is asked again at the same
   * version with the card's own words, and the approval stands on an
   * answer that names a current, heard direction of the captain's. An
   * answer only an unread direction stopped is asked again first
   * (`askUntilRead`). Any other answer, or a change the question cannot
   * be asked again for, ends it in words that say what changed.
   */
  async recheck(
    record: TaskRecord,
    review: string | undefined,
    approval: DirectionApproval,
  ): Promise<MergeRecheck> {
    const invalidated = { ends: englishOf(said("mergeDirectionInvalidated")) };
    if (!this.enabled()) return { ends: englishOf(said("mergeDirectionUseOff")) };
    const t = target(record, review);
    if (!t) return invalidated;
    if (t.head !== approval.head) return { ...invalidated, newerVersion: true };
    const receipt = this.input.ledger.merge(record.id, t.key);
    if (!receipt || receipt.row !== approval.row || receipt.head !== t.head) return invalidated;
    let facts: ReturnType<MergeDirections["facts"]>;
    try {
      facts = this.facts(record, t.head, t.repo, !t.pull);
    } catch {
      return invalidated;
    }
    if (!facts || receipt.contextSha === this.context(record, t.repo, facts)) return invalidated;
    const before = mergeFactChanges(receipt.digest, this.digest(record, t.repo, facts));
    if (!receipt.card) return { ends: recheckEnd(changeList(before), undefined) };
    let next: MergeReceipt | undefined;
    try {
      next = await this.askUntilRead(record, review, receipt.card);
    } catch (caught) {
      if (caught instanceof SupersededMergeOffer) return "again";
      throw caught;
    }
    const changes = changeList(next ? mergeFactChanges(receipt.digest, next.digest) : before);
    const d = next?.direction;
    if (next && d && next.choice === `merge:d:${d.id}`)
      return {
        stands: { ...approval, id: d.id, revision: d.revision, words: d.words, row: next.row },
      };
    return { ends: recheckEnd(changes, next) };
  }

  /**
   * Whether a setting's merge is held only because its answer came from an earlier version of the
   * questions, over what this version's has yet to settle: a ban on some merges it never weighed, or
   * the cited direction's words not read yet. The approval kept on that answer asks again
   * (`askAgain`) before it ends, as one under a direction does (`recheck`). What needs no answer - a
   * ban on every merge, or words kept as unsure or as permitting none - holds it as it stands.
   */
  outdated(record: TaskRecord, review: string | undefined, head: string): boolean {
    return this.outdatedCard(record, review, head) !== undefined;
  }

  /** The offered card such an answer read, which it is asked again with. */
  private outdatedCard(
    record: TaskRecord,
    review: string | undefined,
    head: string,
  ): OfferedCard | undefined {
    const t = target(record, review);
    if (!t || t.head !== head) return undefined;
    const receipt = this.input.ledger.merge(record.id, t.key);
    if (receipt?.head !== head || currentMergeVersion(receipt.version)) return undefined;
    const held = this.current(record, review, head);
    if (!held || held === "checking" || !answerAsks(held)) return undefined;
    const unsettled =
      held.start?.hold === "unread" ? this.stoppedUnread(held, t.repo) : held.stoppedBy;
    return unsettled ? receipt.card : undefined;
  }

  /**
   * Asks the question again for an approval a setting issued whose answer is `outdated`: whether an
   * answer at this version was recorded, which `current` then reads, or "again" when another offer
   * took this question's place.
   */
  async askAgain(
    record: TaskRecord,
    review: string | undefined,
    head: string,
  ): Promise<boolean | "again"> {
    const card = this.outdatedCard(record, review, head);
    if (!card) return false;
    try {
      return (await this.askUntilRead(record, review, card)) !== undefined;
    } catch (caught) {
      if (caught instanceof SupersededMergeOffer) return "again";
      throw caught;
    }
  }

  /**
   * An approval's question, asked again while only a direction the model could not read stopped its
   * answer. It is bounded, not left waiting, since an open batch carrying the change waits
   * for the answer (`ownBatches`), so one direction no model reads would hold its other changes.
   */
  private async askUntilRead(
    record: TaskRecord,
    review: string | undefined,
    card: OfferedCard,
  ): Promise<MergeReceipt | undefined> {
    const repo = target(record, review)?.repo;
    for (let asked = 1; ; asked++) {
      const next = await this.ask(record, review, card);
      if (!next || !repo || asked >= UNREAD_ASKS || !this.stoppedUnread(next, repo)) return next;
    }
  }

  /**
   * Whether only a reading that was not kept stopped this answer: most votes on the direction's
   * words abstained, or the read failed. A later read may well give one, so the answer is never
   * used again (`ask`). A kept unsure stands until the words change.
   */
  private stoppedUnread(receipt: MergeReceipt, repo: string): boolean {
    const { start, choice, stoppedBy } = receipt;
    const id = start ? start.hold === "unread" && start.id : choice === "unsure" && stoppedBy;
    const direction = id ? this.input.directions(repo).filter((d) => d.id === id) : [];
    const { words, radar } = this.readers;
    return direction.some(
      (d) => words.kept([d])[d.id] !== "unsure" && radar.kept([d])[d.id] !== "unsure",
    );
  }

  /**
   * Why a start-set task's merge waits for the person, read from any ban, the
   * cited direction as it stands now, its kept readings - never one read for
   * this offer only - and the question's own answer, whatever its outcome.
   */
  private startHeld(
    cited: StartDirection,
    directions: readonly MergeDirection[],
    result: { answer?: Pick<DecisionAnswer, "outcome" | "value"> },
    risk: RiskDeclaration | undefined,
    banned: boolean,
  ): { hold?: StartHold } {
    const current = directions.find((d) => d.id === cited.id);
    const { radar, words } = this.readers;
    const kept = current
      ? { radar: radar.kept([current])[current.id], words: words.kept([current])[current.id] }
      : {};
    const hold = startHold(cited, current, kept, result.answer, risk, banned);
    return hold ? { hold } : {};
  }

  private async ask(
    record: TaskRecord,
    review: string | undefined,
    offeredCard: OfferedCard,
  ): Promise<MergeReceipt | undefined> {
    const t = target(record, review);
    if (!t) return undefined;
    const facts = this.facts(record, t.head, t.repo, !t.pull);
    if (!facts) return undefined;
    const contextSha = this.context(record, t.repo, facts);
    const mark = this.input.models.switchMark();
    const token = { head: t.head },
      key = `${record.id}:${t.key}`;
    const previous = this.input.ledger.merge(record.id, t.key);
    this.pending.set(key, token);
    const controller = new AbortController();
    const reusable = (stateSha: string) =>
      previous?.head === t.head &&
      (previous.outcome === "answered" || previous.outcome === "abstained") &&
      currentMergeVersion(previous.version) &&
      previous.contextSha === contextSha &&
      previous.stateSha === stateSha &&
      !this.stoppedUnread(previous, t.repo)
        ? previous
        : undefined;
    let stateSha = sha([t.head, contextSha, offeredCard]);
    const fallback = {
      choice: "unsure" as const,
      outcome: "failed" as const,
      version: mergeAnswerVersion(MERGE_QUESTION_VERSION),
      model: undefined,
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const read = async () => {
        // With no applicable directions the host knows the answer, without a model call.
        if (!facts.directions.length)
          return { ...fallback, choice: "none" as const, outcome: "answered" as const };
        // A different repository or review base must not borrow the task checkout's files.
        if (t.repo !== record.repoId || (t.pull && !t.pull.base && t.pull.branch !== record.branch))
          return fallback;
        const project = this.host.repos.get(t.repo);
        const branch =
          t.pull?.base ?? record.delivery?.prBase ?? branchWorkGoesInto(record, project);
        // A new rebuild instruction names a possible base for a later commit, not a change to this head’s permission.
        const batchBases =
          facts.batchDelivery && project?.batch
            ? offeredRebuildBases(project.batch, record.id)
            : undefined;
        const files = await this.host
          .copiesOf?.(record.deviceId ?? null)
          .fileStats(record.id, t.head, branch, batchBases);
        if (!files || controller.signal.aborted) return fallback;
        const { risk, ...card } = offeredCard;
        const input = { ...facts, card, files, ...(risk ? { risk } : {}) };
        // Compare the actual question inputs, never the random fence around the card.
        stateSha = sha(input);
        return (
          reusable(stateSha) ??
          readMergeQuestion(this.input.models, this.readers, record.id, input, controller.signal)
        );
      };
      const result = await Promise.race([
        read().catch(() => fallback),
        new Promise<typeof fallback>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve(fallback);
          }, MERGE_DECISION_DEADLINE_MS);
        }),
      ]);
      const current = this.host.tasks.get(record.id);
      const now = current && target(current, review);
      if (this.pending.get(key) !== token || now?.head !== t.head || now.key !== t.key || !current)
        // i18n-exempt: a tool refusal served to the crewmate offering the merge
        throw new SupersededMergeOffer(
          "Another version or newer merge offer took the place of this card. Show the current offer instead.",
        );
      const latest = this.facts(current, t.head, t.repo, !t.pull);
      if (!latest) return undefined;
      if (
        this.input.models.switchMark() !== mark ||
        this.context(current, t.repo, latest) !== contextSha
      )
        // i18n-exempt: a tool refusal served to the crewmate offering the merge
        throw new SupersededMergeOffer(
          "The facts for this merge changed while its card was being checked. Show the current offer instead.",
        );
      const cached = reusable(stateSha);
      if (cached) return cached;
      const answer = "answer" in result ? result.answer : undefined;
      const { choice, stoppedBy, banned } = heldByBan(
        result,
        facts.directions,
        "words" in result ? result.words : this.readers.words.kept(facts.directions),
        facts.projectMerges || facts.start !== undefined,
      );
      const direction = facts.directions.find(
        (d) => choice === `merge:d:${d.id}` || choice === `ask:d:${d.id}`,
      );
      const receipt = this.input.ledger.recordMerge(
        record.id,
        t.key,
        this.host.now?.() ?? Date.now(),
        {
          head: t.head,
          version: result.version,
          stateSha,
          contextSha,
          choice,
          outcome: result.outcome,
          ...(answer
            ? {
                answer: {
                  value: answer.value,
                  outcome: answer.outcome,
                  ...(answer.source ? { source: answer.source } : {}),
                  ...(answer.reason ? { reason: answer.reason } : {}),
                  ...(answer.detail ? { detail: answer.detail } : {}),
                },
              }
            : {}),
          ...(stoppedBy ? { stoppedBy } : {}),
          ...(facts.start
            ? {
                start: {
                  ...facts.start,
                  ...this.startHeld(
                    facts.start,
                    facts.directions,
                    { answer },
                    offeredCard.risk,
                    banned,
                  ),
                },
              }
            : {}),
          card: offeredCard,
          digest: this.digest(current, t.repo, latest),
          ...(direction
            ? {
                direction: {
                  id: direction.id,
                  revision: direction.revision,
                  words: direction.text,
                },
              }
            : {}),
        },
        "model" in result ? result.model : undefined,
      );
      const line = said("mergeDirectionAtVersion", {
        head: t.head.slice(0, 12),
        answer: mergeAnswerWords(receipt),
      });
      this.host.tasks.note(record.id, englishOf(line), {
        news: true,
        data: { mergeDecision: receipt.row, head: t.head, said: line },
      });
      return receipt;
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (this.pending.get(key) === token) this.pending.delete(key);
    }
  }
}
