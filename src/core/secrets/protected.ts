import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { canReplaceSeal } from "@shared/secretSeal";
import type { PairedCopyAnswer, PairedCopyInput } from "@shared/secrets";
import { secretAllowsWhere } from "./approvalCard";
import {
  type FreshAuthentication,
  LocalApprovals,
  type LocalProof,
  RemoteApprovals,
  type RemoteDecision,
  type RowsDecision,
} from "./approvals";
import {
  type Authority,
  type AuthorityChange,
  type Evaluation,
  ProtectedAuthority,
} from "./authority";
import type { SourceOutput } from "./bringOutput";
import { BrokeredUses, type BrokerUseDescription } from "./brokeredUses";
import type { BrokeredUse, SecretBroker } from "./brokers";
import type { MoveSeal, StandbyFiles } from "./carriedApprovers";
import { type CustodyRefusal, canonical, RootKeys, type SecretCustody, sha256 } from "./custody";
import { prepareInside, type RunEnvironment } from "./insideRecipient";
import { type HistoryItem, type JournalEntry, UseJournal } from "./journal";
import type { DecisionEntries } from "./keptDecisions";
import { ReadAccess, type ReadPermission } from "./readAccess";
import {
  elsewhereOperations,
  leavesComputers,
  type PreparedRecipient,
  prepareRecipient,
  type RecipientFacts,
  type RecipientRefusal,
  type WorkingCopy,
} from "./recipient";
import type { RecoveryFiles } from "./recoveryArchive";
import {
  hasSecretHomeRecords,
  openSecretHome,
  type SecretHome,
  secretHistoryFiles,
} from "./recoveryHome";
import { type Replacement, replaceSecretHome } from "./recoveryReplacement";
import { type RecoveryBackup, type RecoverySave, RecoverySealing } from "./recoverySealing";
import type { RecoveryWindow } from "./recoveryWindow";
import {
  type ElsewhereCheck,
  type ElsewhereUse,
  type EndedUseReceipt,
  elsewhereInjection,
  type Injection,
  inputDigest,
  type Prepared,
  type PreparedUse,
  type SecretReference,
  type SecretsBackend,
  type UseAsker,
  type UseCheck,
  type UseCheckInput,
  type UseComputer,
  type UseFailure,
  type UseReceipt,
  type UseState,
  validInjection,
} from "./requests";
import { SavedTaskUses } from "./savedTaskUses";
import { SecretCopies } from "./secretCopies";
import { putWithCopies, sourceCurrent } from "./secretGiveCopies";
import { SecretWrites } from "./secretWrites";
import { checkSignedUses } from "./signedUses";
import { type TaskUse, type TaskUseSecret, TaskUses } from "./taskUses";
import { UseChecks } from "./useChecks";
import { UseConfirmations } from "./useConfirmations";
import {
  type PreparedSecret,
  preparedSecret,
  type SecretMetadataInput,
  SecretVault,
  type VaultEntry,
} from "./vault";

export type { BrokerUseDescription, PreparedSecret, RecoveryBackup, RecoverySave };

/** Whether this owner can serve uses, or why not. Every state but `available` refuses every use. */
export type SecretsAvailability = "available" | CustodyRefusal | "tampered";

export type ProtectedSecretsOptions = {
  /** The owner's private folder, outside every project: `<userData>/secrets`. */
  dir: string;
  custody: SecretCustody;
  /** Absent on a computer that cannot confirm the person (a headless start): human Allow waits. */
  authentication?: FreshAuthentication;
  /** The host environment a recipient's few base variables come from (`hostEnv`). */
  environment: () => NodeJS.ProcessEnv;
  now?: () => number;
  /** Trusted consumer adapters, supplied as code by composition, never from agent or saved input. */
  brokers?: readonly SecretBroker[];
  /** A task's app-made working copy here, and on the computer that runs work it is placed on, so
   * a saved decision follows the project (docs/secrets.md, "A decision that follows the project"). */
  workingCopy?: (task: string) => WorkingCopy | undefined;
  placedCopy?: (task: string, computer: string) => WorkingCopy | undefined;
  /**
   * The environment a task's programs run in here, none for a task in a
   * working copy (docs/secrets.md, "In a task's environment"). It throws for
   * one that is not open, so its run never starts on the computer instead.
   */
  environmentOf?: (task: string) => Promise<RunEnvironment | undefined>;
  /**
   * Infinitary's own command folders (`axi-bin`, `load-bin`), which a crew
   * use may never run (`task-command`, docs/secrets.md, "The crew's pre-check").
   */
  commandFolders?: () => readonly string[];
  /**
   * Whether the paired device an enrolled key came from may still approve
   * (`approvesSecretUses`): a computer whose Can control your first mate is
   * off keeps its key but its window is refused, so it is never named as where
   * to allow (docs/secrets.md, "Saved decisions"). Absent, every key counts.
   */
  approves?: (paired: string) => boolean;
  /**
   * Whether a secret set to Always allowed is allowed by that setting
   * (docs/secrets.md, "Always allowed"): false while the administrator's
   * policy turns it off (`disableSecretsWithoutAsking`), and then every saved
   * one applies to nothing. Absent, it applies.
   */
  standing?: () => boolean;
  /** The connection copies a replaced secret was written into (`putWithCopies`); it returns at once, inside the write. */
  copiesReplaced?: (refs: readonly string[]) => void;
  /**
   * Create the root key when nothing was ever sealed here. Only the trusted
   * controller's first Add sets it; an ordinary start never creates custody.
   */
  initialize?: boolean;
};

/** What a trusted approval screen shows: checked facts, and the requester's words beside them. */
export type UseDescription = {
  request: string;
  /** The operation key a saved Allow names (`recipient.ts`); decisions saved before Always allowed name this run by it. */
  operation: string;
  /** Every key a saved decision may name for this run (`PreparedRecipient.operations`). */
  operations: string[];
  facts: RecipientFacts;
  /** The computer the program runs on, when it is not this one. */
  computer?: UseComputer;
  secrets: PreparedSecret[];
  reason: string;
  evaluation: Evaluation;
  /**
   * The task Allow for this task would cover, when the card may offer it
   * (docs/secrets.md, "Allow for this task"): a task asked, the program runs
   * on this computer or on a computer that runs a covered run in place, and
   * no saved Ask covers the run.
   */
  forTask?: string;
  /** The task allowance this use ran under, with no card. */
  allowance?: string;
  /** Program and interpreter paths that run in place although the person could change them (`PreparedRecipient.checkedAgain`). */
  checkedAgain?: string[];
};

type Ready = {
  home: SecretHome;
  keys: RootKeys;
  vault: SecretVault;
  authority: ProtectedAuthority;
  journal: UseJournal;
  local: LocalApprovals;
  remote: RemoteApprovals;
  taskUses: { saved: SavedTaskUses; loaded: TaskUse[] };
};

type Ended = Exclude<UseState, "waiting" | "executing" | "completed">;
export type RecoveryRestore =
  | "restored"
  | "refused"
  | "invalid"
  | "busy"
  | "changed"
  | "locked"
  | "unavailable"
  | "unknown";
/** What a move asks of the owner on the old home (docs/devices.md, "Secrets in a move"). */
export type MoveOwner = Pick<
  ProtectedSecrets,
  "canConfirm" | "approvers" | "confirmMove" | "sealForMove" | "endMove"
>;
/** A start-over's outcome; `unneeded` when storage does not read lost or tampered. */
export type SecretsStartOver =
  | "started"
  | "unneeded"
  | "refused"
  | "busy"
  | "changed"
  | "locked"
  | "unavailable"
  | "unknown";

/**
 * The protected Secrets backend (docs/secrets.md): native root custody, a
 * sealed vault, protected rules, an exact recipient, a durable journal and
 * trusted approvals behind `SecretRequests`. It refuses whenever any of them is
 * unavailable - there is no plaintext, environment or unprotected fallback. The
 * app builds it on macOS and Linux from the host's native custody
 * (src/main/host/nativeSecrets.ts); without that capability every use refuses.
 */
export class ProtectedSecrets implements SecretsBackend {
  private readonly described = new Map<string, UseDescription>();
  /** The exact records a use that may be allowed for its task prepared: a task yes is granted at these, never at what is saved by then. */
  private readonly forTaskRecords = new Map<string, TaskUseSecret[]>();
  /**
   * Uses the captain allowed for their task, whose run starts where it is
   * (docs/secrets.md, "Allow for this task"): here the owner binds it again
   * in place, and a computer that runs work hears so with its values.
   */
  private readonly firstInPlace = new Set<string>();
  private readonly now: () => number;
  private readonly brokered: BrokeredUses;
  private readonly readAccess: ReadAccess;
  private readonly copies: SecretCopies;
  private readonly taskUses: TaskUses;
  private readEpoch = 0;
  private materialEpoch = 0;
  private readonly secretWrites = new SecretWrites();
  /** How many recoveries or start-overs began, one that failed included. */
  private recoveries = 0;
  private mutation: Promise<unknown> = Promise.resolve();
  private recovering = false;
  private retired = false;
  /** A native authority write threw, so only the next start can read whether it took. */
  private unsettled = false;
  private readonly sealing: RecoverySealing;
  private readonly checks: UseChecks;
  private readonly confirmations: UseConfirmations;

  private constructor(
    private readonly options: ProtectedSecretsOptions,
    readonly availability: SecretsAvailability,
    private readonly ready?: Ready,
  ) {
    this.now = options.now ?? Date.now;
    this.readAccess = new ReadAccess(this.now);
    this.copies = new SecretCopies(ready, {
      now: this.now,
      authentication: options.authentication,
      current: () => this.custodyCurrent(),
      change: (work) => this.change(work),
    });
    this.taskUses = new TaskUses(this.now, ready?.taskUses.loaded);
    this.brokered = new BrokeredUses(ready, {
      now: this.now,
      stopped: () => this.recovering || this.retired,
      writes: (refs) => this.secretWrites.of(refs),
      recoveries: () => this.recoveries,
      readEpoch: () => this.readEpoch,
      readAccess: this.readAccess,
      current: () => this.custodyCurrent(),
      authorizationCurrent: (authorityRevision) => this.authorizationCurrent(authorityRevision),
      standing: () => this.standing(),
    });
    this.sealing = new RecoverySealing(ready, {
      now: this.now,
      authentication: options.authentication,
      stopped: () => this.recovering || this.retired,
      current: () => this.custodyCurrent(),
      change: (write) => this.change(write),
      canConfirm: () => this.canConfirm(),
    });
    this.checks = new UseChecks(ready, {
      options,
      stopped: () => this.recovering || this.retired,
      current: () => this.custodyCurrent(),
      canConfirm: () => this.canConfirm(),
      approvers: () => this.approvers(),
      crewEntries: (from, env) => this.crewEntries(from, env),
      evaluate: (from, refs, run) => this.evaluate(from, refs, run),
      allowanceFor: (...run) => this.allowanceFor(...run),
    });
    this.confirmations = new UseConfirmations(ready, {
      forTask: (request) => this.described.get(request)?.forTask,
      shortReadEligible: (request) => this.brokered.get(request)?.description.shortReadEligible,
      readEpoch: () => this.readEpoch,
    });
    for (const broker of options.brokers ?? []) this.registerBroker(broker);
  }

  registerBroker(broker: SecretBroker): void {
    this.brokered.registerBroker(broker);
  }

  /**
   * Open the owner. Always answers: an owner that cannot open is a refusing one,
   * so a headless start with no custody reports `unavailable` honestly. Private
   * run folders a previous process left are removed first, whatever happens next.
   */
  static async open(options: ProtectedSecretsOptions): Promise<ProtectedSecrets> {
    const now = options.now ?? Date.now;
    await mkdir(options.dir, { recursive: true, mode: 0o700 });
    await rm(join(options.dir, "runs"), { recursive: true, force: true });
    const home = await openSecretHome(options.dir, options.custody);
    if (typeof home === "string") return new ProtectedSecrets(options, home);
    const keys = await RootKeys.open(home.custody, {
      initialize: options.initialize === true,
      hasRecords: await hasSecretHomeRecords(options.dir),
    });
    if (typeof keys === "string") return new ProtectedSecrets(options, keys);
    const authority = await ProtectedAuthority.load(home.dir, keys, home.custody).catch(
      () => "unavailable" as const,
    );
    if (typeof authority === "string") {
      keys.destroy();
      return new ProtectedSecrets(options, authority);
    }
    const saved = new SavedTaskUses(home.dir, keys, home.custody);
    return new ProtectedSecrets(options, "available", {
      home,
      keys,
      vault: new SecretVault(home.dir, keys, now),
      authority,
      journal: await UseJournal.open(home.dir, keys, now),
      local: new LocalApprovals(options.authentication, now),
      remote: new RemoteApprovals(now),
      taskUses: { saved, loaded: await saved.load() },
    });
  }

  async list(): Promise<SecretReference[]> {
    const entries = await this.metadata();
    return this.retired
      ? []
      : entries
          .filter((entry) => entry.discoverable)
          .map(({ ref, label, version, environment }) => ({
            ref,
            label,
            version: String(version),
            // Context for telling two of one name apart, never a filter.
            ...(environment ? { environment } : {}),
          }));
  }

  restored(): { intent: string; inputDigest: string; receipt: UseReceipt }[] {
    return this.ready?.journal.restored() ?? [];
  }

  /** The uses this opening ended because Infinitary stopped while they waited or ran (`UseJournal.cutOff`). */
  cutOff(): { intent: string; receipt: EndedUseReceipt }[] {
    return this.ready?.journal.cutOff() ?? [];
  }

  /** Whether Always allowed applies now (`ProtectedSecretsOptions.standing`). */
  standing(): boolean {
    try {
      return this.options.standing?.() !== false;
    } catch {
      return false;
    }
  }

  /** Whether every one of these secrets is set to Always allowed, while the policy lets it apply. */
  private setForEvery(ready: Pick<Ready, "authority">, refs: readonly string[]): boolean {
    const allowed = ready.authority.authority.alwaysAllowed ?? [];
    return refs.length > 0 && this.standing() && refs.every((ref) => allowed.includes(ref));
  }

  /**
   * The saved decisions a run meets, with Always allowed only while the policy
   * lets it apply. The one reading every use and check takes.
   */
  private evaluate(
    ready: Pick<Ready, "authority">,
    refs: string[],
    run: Pick<PreparedRecipient, "facts" | "operations">,
  ): Evaluation {
    const saved = ready.authority.evaluate(refs, run.operations, this.standing());
    // No allow saved before covers a run whose secrets leave the person's computers; a Never still does.
    return saved.effect === "allow" && leavesComputers(run.facts)
      ? { effect: "ask", matched: [] }
      : saved;
  }

  /** Live owner facts, rechecked synchronously at delivery after all awaited validation. */
  private authorizationCurrent(authorityRevision: number): boolean {
    return (
      !this.recovering &&
      !this.retired &&
      this.ready?.authority.authority.revision === authorityRevision
    );
  }

  async prepare(
    input: Injection,
    request: string,
    _expires: number,
    asker?: UseAsker,
  ): Promise<Prepared> {
    return this.prepareProgram(input, request, undefined, asker);
  }

  /** Bring is a one-time protected use: saved Allow never releases a key to an import. */
  async prepareBringProgram(
    input: Injection,
    request: string,
    capture: { limitMs: number; authorized(): boolean; receive(output: SourceOutput): void },
  ): Promise<Prepared> {
    if (!validInjection(input)) return undefined;
    return this.prepareProgram(input, request, capture);
  }

  private async prepareProgram(
    input: Injection,
    request: string,
    capture?: { limitMs: number; authorized(): boolean; receive(output: SourceOutput): void },
    asker?: UseAsker,
  ): Promise<Prepared> {
    if (this.recovering || this.retired) return undefined;
    const ready = this.ready;
    if (!ready || !input.cwd || !(await this.custodyCurrent())) return undefined;
    const entries = await this.crewEntries(ready, input.env);
    if (!entries) return undefined;
    const runDir = join(this.options.dir, "runs", request);
    const base = this.options.environment();
    const place = asker ? this.options.workingCopy?.(asker.task) : undefined;
    const commands = this.options.commandFolders?.() ?? [];
    let environment: RunEnvironment | undefined;
    try {
      environment = asker ? await this.options.environmentOf?.(asker.task) : undefined;
    } catch {
      return undefined;
    }
    const run = {
      argv: input.argv,
      cwd: input.cwd as string,
      env: input.env,
      ...(place ? { place } : {}),
    };
    const recipientFor = (inPlace: boolean, dir = runDir) =>
      (environment
        ? prepareInside(run, environment, dir, inPlace)
        : prepareRecipient({ ...run, commands }, dir, base.PATH ?? "", capture, inPlace)
      ).catch(() => undefined);
    // A task whose allowance names these secrets runs in place when it covers
    // their records and no saved decision meets the run; otherwise the run is
    // prepared again as an exact run, from private copies.
    const holds =
      !capture &&
      !!asker &&
      this.taskUses.holds(
        asker.task,
        entries.map((entry) => entry.ref),
      );
    // A run whose every secret is set to Always allowed starts where it is too,
    // as its facts and keys are the exact run's (docs/secrets.md, "Always
    // allowed"); one a saved Never refuses is prepared again as an exact run.
    const refs = entries.map((entry) => entry.ref);
    const always = !capture && this.setForEvery(ready, refs);
    // Neither covers a run at a provider, which is bound once, as an exact run.
    const covers = (holds || always) && environment?.provider === undefined;
    let recipient = await recipientFor(covers);
    let allowance: TaskUse | undefined;
    const bySetting =
      always &&
      !!recipient &&
      !("refused" in recipient) &&
      this.evaluate(ready, refs, recipient).allowedBy === "setting";
    if (covers && !bySetting && recipient && !("refused" in recipient)) {
      allowance = holds
        ? this.allowanceFor(ready, asker, entries, recipient, undefined)
        : undefined;
      if (!allowance) {
        await recipient.dispose().catch(() => undefined);
        recipient = await recipientFor(false);
      }
    }
    if (!recipient || "refused" in recipient) {
      await rm(runDir, { recursive: true, force: true });
      return undefined;
    }
    return this.offerUse(
      ready,
      request,
      input,
      entries,
      recipient,
      base,
      undefined,
      !!capture,
      asker,
      allowance,
      () => recipientFor(true, `${runDir}-in-place`),
    );
  }

  /**
   * The task allowance that covers this run (docs/secrets.md, "Allow for this
   * task"): the asking task's, on the computer the program runs on (absent
   * for this one), naming every secret the run names at its exact record,
   * whatever program runs, and only where no saved decision covers the run,
   * so Never and Ask still win. The run's own program stays bound by its
   * recipient's facts, checked again right before it starts.
   */
  private allowanceFor(
    ready: Pick<Ready, "authority">,
    asker: UseAsker | undefined,
    entries: VaultEntry[],
    recipient: Pick<PreparedRecipient, "facts" | "operations">,
    computer: string | undefined,
  ): TaskUse | undefined {
    if (!asker || leavesComputers(recipient.facts)) return undefined;
    const saved = this.evaluate(
      ready,
      entries.map((entry) => entry.ref),
      recipient,
    );
    if (saved.effect !== "ask" || saved.matched.length > 0) return undefined;
    return this.taskUses.find(
      asker.task,
      computer,
      entries.map(({ ref, version, revision }) => ({ ref, version, revision })),
    );
  }

  /**
   * A use whose program runs on a computer that runs work (docs/secrets.md,
   * "On a computer that runs work"). That computer's recipient bound the
   * facts; this owner checks the secrets, meets the saved decisions on the
   * run's keys there (`elsewhereOperations`), journals the use, raises the
   * same approval, and after its last authorization check hands the values
   * to that computer once, which checks its bound facts again right before
   * the program starts. A run the asking task's allowance covers there runs
   * with no card, bound again in place (docs/secrets.md, "Allow for this
   * task"); only a computer that does so (`inPlace`) is offered or covered.
   */
  async prepareElsewhere(
    use: ElsewhereUse,
    request: string,
    _expires: number,
    asker?: UseAsker,
  ): Promise<Prepared> {
    if (this.recovering || this.retired) return undefined;
    const ready = this.ready;
    const input = elsewhereInjection(use);
    if (!ready || !input || !(await this.custodyCurrent())) return undefined;
    const entries = await this.crewEntries(ready, input.env);
    if (!entries) return undefined;
    const facts = structuredClone(use.facts);
    const place = asker ? this.options.placedCopy?.(asker.task, use.computer.id) : undefined;
    const recipient: PreparedRecipient = {
      facts,
      ...elsewhereOperations(use.computer.id, facts, place, use.checkedAgain),
      ...(use.checkedAgain?.length ? { checkedAgain: [...use.checkedAgain] } : {}),
      // That computer checks its bound files again right before the start.
      check: async () => true,
      launch: async (values, _base, authorized, launched) =>
        authorized() ? use.hand(request, values, authorized, launched) : "changed",
      dispose: async () => {},
    };
    const allowance =
      asker && use.computer.inPlace
        ? this.allowanceFor(ready, asker, entries, recipient, use.computer.id)
        : undefined;
    return this.offerUse(
      ready,
      request,
      input,
      entries,
      recipient,
      {},
      use.computer,
      false,
      asker,
      allowance,
    );
  }

  /**
   * A bring's kept keys for a program on a computer that runs work
   * (docs/secrets.md, "A tool on a computer that runs work"): the run that
   * computer bound, as one-time a use as a bring here (`prepareBringProgram`),
   * so a saved Allow never skips the confirmation, and its keys go there once
   * through `use.hand`. No allowance or project key: a bring here has neither.
   */
  async prepareBringElsewhere(use: ElsewhereUse, request: string): Promise<Prepared> {
    if (this.recovering || this.retired) return undefined;
    const ready = this.ready;
    const input = elsewhereInjection(use);
    // A bring reads only what the program prints: no file argument is bound.
    if (!ready || !input || use.facts.inputs.length > 0 || !(await this.custodyCurrent()))
      return undefined;
    const entries = await this.crewEntries(ready, input.env);
    if (!entries) return undefined;
    const facts = structuredClone(use.facts);
    const recipient: PreparedRecipient = {
      facts,
      ...elsewhereOperations(use.computer.id, facts, undefined, use.checkedAgain),
      ...(use.checkedAgain?.length ? { checkedAgain: [...use.checkedAgain] } : {}),
      // That computer checks its bound files again right before the start.
      check: async () => true,
      launch: async (values, _base, authorized, launched) =>
        authorized() ? use.hand(request, values, authorized, launched) : "changed",
      dispose: async () => {},
    };
    return this.offerUse(ready, request, input, entries, recipient, {}, use.computer, true);
  }

  /** Every secret a crew request names, each one the crew may use; nothing when any is not. */
  private async crewEntries(
    ready: Pick<Ready, "vault">,
    env: Record<string, string>,
  ): Promise<VaultEntry[] | undefined> {
    const entries: VaultEntry[] = [];
    for (const ref of [...new Set(Object.values(env))].sort()) {
      const entry = await ready.vault.entry(ref);
      // Unknown and hidden references answer the same: unavailable, naming nothing.
      if (!entry?.discoverable) return undefined;
      entries.push(entry);
    }
    return entries;
  }

  /**
   * The checked crew use, here or on a computer that runs work: its saved
   * decision, digest and journal lines, and the launch behind every check.
   */
  private async offerUse(
    ready: Ready,
    request: string,
    input: Injection,
    entries: VaultEntry[],
    recipient: PreparedRecipient,
    base: NodeJS.ProcessEnv,
    computer?: UseComputer,
    freshOnly = false,
    asker?: UseAsker,
    allowance?: TaskUse,
    inPlace?: () => Promise<PreparedRecipient | RecipientRefusal | undefined>,
  ): Promise<Prepared> {
    const refs = entries.map((entry) => entry.ref);
    const authority = ready.authority.authority;
    const saved = this.evaluate(ready, refs, recipient);
    // Only a run that no saved decision covers can be allowed for its task:
    // here, or on a computer that binds a covered run again in place. One
    // without that change keeps today's card, since it would run the next
    // run from private copies, where the files beside a script are missing.
    const forTask =
      asker &&
      (!computer || computer.inPlace) &&
      !freshOnly &&
      !leavesComputers(recipient.facts) &&
      saved.effect === "ask" &&
      saved.matched.length === 0
        ? asker.task
        : undefined;
    const covered = forTask && allowance?.task === forTask ? allowance : undefined;
    const evaluation: Evaluation =
      freshOnly && saved.effect === "allow"
        ? { effect: "ask", matched: [] }
        : covered
          ? { effect: "allow", matched: [] }
          : saved;
    // Only the captain's card could allow it, and no allow can be carried out here.
    if (evaluation.effect === "ask" && (await secretAllowsWhere(this)) === "nowhere")
      return recipient.dispose().then(() => ({ refused: "confirmation" }));
    const versions = entries.map(({ ref, version, revision }) => ({ ref, version, revision }));
    const digest = sha256(
      canonical({
        home: authority.home,
        request,
        operation: recipient.operation,
        facts: recipient.facts,
        secrets: versions,
        authority: authority.revision,
        ...(freshOnly ? { delivery: "bring" } : {}),
      }),
    );
    try {
      await ready.journal.append({
        kind: "requested",
        request,
        intent: input.id,
        inputDigest: inputDigest(input),
        digest,
        secrets: refs,
        program: recipient.facts.executable.path,
        reason: input.reason,
        rule: evaluation.effect,
        ...(computer ? { computer: computer.label } : {}),
        ...(covered ? { forTask: true as const } : {}),
        ...(evaluation.allowedBy === "setting" ? { bySetting: true as const } : {}),
      });
      if (evaluation.effect === "allow" && !covered)
        await ready.journal.append({ kind: "approved", request, method: "rule" });
    } catch {
      // A use the journal cannot hold is never offered.
      await recipient.dispose();
      return undefined;
    }
    this.described.set(request, {
      request,
      operation: recipient.operation,
      operations: [...recipient.operations],
      facts: recipient.facts,
      ...(computer ? { computer: { id: computer.id, label: computer.label } } : {}),
      secrets: entries.map(preparedSecret),
      reason: input.reason,
      evaluation,
      ...(forTask && !covered ? { forTask } : {}),
      ...(covered ? { allowance: covered.id } : {}),
      ...(recipient.checkedAgain?.length ? { checkedAgain: [...recipient.checkedAgain] } : {}),
    });

    if (forTask && !covered) this.forTaskRecords.set(request, versions);

    let recorded = false;
    const end = async (
      state: Ended,
      removed: { filesRemoved?: number; failure?: UseFailure } = {},
    ) => {
      if (recorded) return;
      recorded = true;
      await ready.journal.append({ kind: "ended", request, state, ...removed }).catch(() => {});
    };
    // A waiting use is bound to its own facts only (INF-7339's plan, piece 4,
    // the captain's answer): its secrets' records, checked in `current`, and
    // the saved decisions that meet this run, evaluated again here, so another
    // secret's write or a rule for another run leaves it waiting. A restore or
    // start-over retires this owner. A run under a task allowance stops if that
    // allowance ended, or no longer names one of its secrets, before it started.
    const decided = canonical(saved);
    const writes = () => this.secretWrites.of(refs);
    const written = writes();
    const authorized = () =>
      !this.recovering &&
      !this.retired &&
      this.ready === ready &&
      writes() === written &&
      canonical(this.evaluate(ready, refs, recipient)) === decided &&
      (!covered || this.taskUses.stillCovers(covered.id, versions));
    // The run that starts: the card's, or the same run bound again in place
    // once its task's allowance was granted on that card.
    let running = recipient;
    const current = async (): Promise<boolean> => {
      if (!(await this.custodyCurrent()) || !authorized()) return false;
      for (const { ref, version, revision } of versions) {
        const entry = await ready.vault.entry(ref);
        if (
          !authorized() ||
          !entry?.discoverable ||
          entry.version !== version ||
          entry.revision !== revision
        )
          return false;
      }
      return (await running.check()) && authorized();
    };

    return {
      digest,
      rule: evaluation.effect,
      ...(evaluation.allowedBy === "setting" ? { allowedBy: "setting" as const } : {}),
      current,
      execute: async (began) => {
        try {
          await ready.journal.append({ kind: "consumed", request });
        } catch {
          // Consumption could not be made durable: nothing starts.
          await end("unavailable");
          return { state: "unavailable" };
        }
        const values: Record<string, Buffer> = {};
        try {
          for (const [name, ref] of Object.entries(input.env)) {
            const opened = await ready.vault.open(ref);
            const bound = versions.find((one) => one.ref === ref);
            if (
              !opened ||
              !bound ||
              opened.entry.version !== bound.version ||
              opened.entry.revision !== bound.revision
            ) {
              opened?.value.fill(0);
              await end("invalidated");
              return { state: "invalidated" };
            }
            values[name] = opened.value;
          }
          if (this.firstInPlace.has(request) && inPlace) {
            const placed = await this.boundInPlace(recipient, inPlace);
            if (!placed) {
              await end("invalidated");
              return { state: "invalidated" };
            }
            running = placed;
          }
          if (!(await current())) {
            await end("invalidated");
            return { state: "invalidated" };
          }
          const launched = await running
            .launch(values, base, authorized, began)
            .catch(() => "failed" as const);
          if (launched === "changed") {
            await end("invalidated");
            return { state: "invalidated" };
          }
          if (launched === "undeliverable") {
            await end("unavailable");
            return { state: "unavailable" };
          }
          if (launched === "failed") {
            await end("unknown");
            return { state: "unknown" };
          }
          // The system refused the start, so nothing ran and the run may be
          // asked again (docs/secrets.md, "Why a run failed").
          if ("notStarted" in launched) {
            const failure = { reason: "not-started", code: launched.notStarted } as const;
            await end("unavailable", { failure });
            return { state: "unavailable", failure };
          }
          const removed = {
            ...(launched.filesRemoved !== undefined ? { filesRemoved: launched.filesRemoved } : {}),
            ...(launched.failure ? { failure: launched.failure } : {}),
          };
          if ("signal" in launched) {
            await end("unknown", removed);
            return { state: "unknown", ...removed };
          }
          recorded = true;
          await ready.journal
            .append({ kind: "completed", request, exitCode: launched.exitCode, ...removed })
            .catch(() => {
              // The effect happened; the next open reads this use as unknown, which is honest.
            });
          return { exitCode: launched.exitCode, ...removed };
        } finally {
          for (const value of Object.values(values)) value.fill(0);
        }
      },
      dispose: async (ended) => {
        this.described.delete(request);
        this.forTaskRecords.delete(request);
        this.firstInPlace.delete(request);
        ready.remote.forget(request);
        try {
          if (running !== recipient) await running.dispose();
          await recipient.dispose();
        } catch (failure) {
          await end("unknown");
          throw failure;
        }
        if (ended !== "waiting" && ended !== "executing" && ended !== "completed") await end(ended);
      },
    };
  }

  /**
   * The card's run bound again in place, for its first run under the task
   * allowance the card granted: the same facts and operation key, or nothing,
   * and the use ends invalidated, as a run that changed after its card does.
   */
  private async boundInPlace(
    shown: PreparedRecipient,
    bind: () => Promise<PreparedRecipient | RecipientRefusal | undefined>,
  ): Promise<PreparedRecipient | undefined> {
    const placed = await bind();
    if (!placed || "refused" in placed) return undefined;
    if (placed.operation === shown.operation && canonical(placed.facts) === canonical(shown.facts))
      return placed;
    await placed.dispose().catch(() => undefined);
    return undefined;
  }

  /**
   * Whether this use, approved with Allow for this task, starts where it is:
   * a computer that runs work binds it again in place when it takes the
   * values (docs/secrets.md, "Allow for this task").
   */
  startsInPlace(request: string): boolean {
    return this.firstInPlace.has(request);
  }

  prepareBrokered(...use: Parameters<BrokeredUses["prepareBrokered"]>) {
    return this.brokered.prepareBrokered(...use);
  }

  async authenticate(
    request: string,
    digest: string,
    expires: number,
    proof: unknown,
  ): Promise<boolean> {
    const ready = this.ready;
    if (!ready) return false;
    const epoch = this.readEpoch;
    let device: string | undefined;
    const broker = this.brokered.get(request);
    const localRead =
      broker?.description.shortReadEligible === true &&
      ready.local.consume(
        proof,
        `short-read:${request}`,
        this.confirmations.shortReadDigest(digest),
      );
    const script = this.described.get(request);
    const eligible = !localRead && script?.forTask !== undefined;
    const localTask = eligible
      ? ready.local.consume(
          proof,
          `task-use:${request}`,
          this.confirmations.taskUseDigest(request, digest),
        )
      : false;
    const local = localRead || localTask || ready.local.consume(proof, `use:${request}`, digest);
    // A device's signed task yes is the same grant as this computer's own
    // (INF-10968's plan, part 3): only for a use the owner marked eligible.
    let forTask = localTask;
    const remoteRead = broker?.description.shortReadEligible
      ? ready.remote.spendKind(proof, request, digest, "short")
      : undefined;
    const shortRead = localRead || remoteRead !== undefined;
    if (!local) {
      const authority = ready.authority.authority;
      const deviceTask = eligible ? ready.remote.spendTask(proof, request, digest) : undefined;
      forTask = deviceTask !== undefined;
      device =
        remoteRead ??
        ready.remote.spendKind(proof, request, digest, "always") ??
        deviceTask ??
        ready.remote.spend(proof, request, digest) ??
        ready.remote.consume(proof, {
          home: authority.home,
          request,
          digest,
          devices: authority.devices,
        });
      if (!device) return false;
    }
    try {
      await ready.journal.append({
        kind: "approved",
        request,
        method: local ? "local" : "remote",
        ...(device ? { device } : {}),
      });
    } catch {
      return false;
    }
    if (shortRead && broker) {
      if (epoch !== this.readEpoch || this.now() >= expires) return false;
      broker.permission = this.readAccess.grant({
        key: broker.key,
        label: broker.description.facts.label,
        destination: broker.description.facts.destination,
        secrets: broker.description.secrets.map((secret) => secret.ref),
      });
      broker.permissionEpoch = epoch;
      broker.permissionExpires = this.readAccess.find(broker.key)?.expires;
    }
    if (forTask && script?.forTask) {
      const program = script.facts.interpreter ?? script.facts.executable;
      const records = this.forTaskRecords.get(request);
      if (!records || !(await this.stillSaved(ready, records)) || this.recovering || this.retired)
        return false;
      this.taskUses.grant({
        task: script.forTask,
        // A run on a computer that runs work is allowed there only.
        ...(script.computer ? { computer: { ...script.computer } } : {}),
        program: program.path,
        secrets: records,
      });
      // A yes that could not be saved still holds until Infinitary stops.
      await this.saveTaskUses();
      // The captain's choice on INF-7917's plan: the run on the card starts
      // where it is too, as the later runs this allowance covers do.
      this.firstInPlace.add(request);
    }
    return true;
  }

  /**
   * Whether each record is still the one saved. The revision is compared too:
   * a secret removed and added again under its reference starts at version 1
   * again, so a version alone can name a record the card never showed.
   */
  private async stillSaved(ready: Ready, records: readonly TaskUseSecret[]): Promise<boolean> {
    for (const record of records) {
      const entry = await ready.vault.entry(record.ref);
      if (
        !entry?.discoverable ||
        entry.version !== record.version ||
        entry.revision !== record.revision
      )
        return false;
    }
    return true;
  }

  // Trusted controller only. None of what follows is reachable from the agent facade.

  describeBrokered(request: string): BrokerUseDescription | undefined {
    return this.brokered.describeBrokered(request);
  }

  takeBrokerResult(request: string): unknown {
    return this.brokered.takeBrokerResult(request);
  }

  readPermissions(): ReadPermission[] {
    return this.readAccess.list();
  }

  /** The task allowances held now, for Settings. */
  taskAllowances(): TaskUse[] {
    return this.taskUses.list();
  }

  /**
   * Ends one task allowance by its id, or every allowance one task holds, and
   * tells whether one ended. It covers nothing from the call on. Only with
   * `saved` is the end sure to outlast a restart: an end custody refused can
   * come back, so a caller the person asked tells them.
   */
  async endTaskAllowance(
    which: { id: string } | { task: string },
  ): Promise<{ ended: boolean; saved: boolean }> {
    const ended = this.taskUses.end(which);
    return { ended, saved: await this.saveTaskUses() };
  }

  /** Ends each allowance whose task closed at or after the time it was given, as at a start after tasks closed meanwhile. */
  async endClosedTaskAllowances(closed: (task: string, since: number) => boolean): Promise<void> {
    let ended = false;
    for (const { id, task, since } of this.taskUses.list())
      if (closed(task, since)) ended = this.taskUses.end({ id }) || ended;
    // A start that could not read them holds none, and must not save that over them.
    if (ended) await this.saveTaskUses();
  }

  /** Saves the allowances held now, retrying what an earlier save could not write; false when custody refused them. */
  private async saveTaskUses(): Promise<boolean> {
    return (await this.ready?.taskUses.saved.save(() => this.taskUses.list())) ?? true;
  }

  confirmTaskUse(
    request: string,
    digest: string,
    expires: number,
    reason: string | { reason: string; asked: () => boolean },
  ): Promise<LocalProof | undefined> {
    return this.confirmations.confirmTaskUse(request, digest, expires, reason);
  }

  endReadAccess(id?: string): void {
    this.readEpoch += 1;
    this.readAccess.end(id);
  }

  confirmShortRead(
    request: string,
    digest: string,
    expires: number,
    reason: string | { reason: string; asked: () => boolean },
  ): Promise<LocalProof | undefined> {
    return this.confirmations.confirmShortRead(request, digest, expires, reason);
  }

  /** The checked facts of a waiting use, for the trusted approval screen. */
  describe(request: string): UseDescription | undefined {
    const description = this.described.get(request);
    return description ? structuredClone(description) : undefined;
  }

  /** Metadata for the trusted Settings view, including entries hidden from agents. */
  async metadata(): Promise<VaultEntry[]> {
    if (this.retired) return [];
    try {
      const entries = (await this.ready?.vault.list()) ?? [];
      return this.retired ? [] : entries;
    } catch (error) {
      // A read already in flight can meet retirement's cleared derived keys.
      if (this.retired) return [];
      throw error;
    }
  }

  /**
   * Whether a native authority write whose outcome is unknown retired this
   * owner (docs/secrets.md, "Protected rules"): unlocking cannot bring it
   * back, and only Infinitary's next start reconciles the write.
   */
  needsRestart(): boolean {
    return this.unsettled;
  }

  /** Report a lock or a replaced root without opening a new owner or changing system locking. */
  async status(): Promise<SecretsAvailability> {
    if (this.recovering || this.retired) return "unavailable";
    if (!this.ready) return this.availability;
    try {
      const read = await this.ready.home.custody.read("root");
      if (read.kind !== "value") return read.kind === "absent" ? "lost" : read.kind;
      const same = sha256(read.bytes).slice(0, 16) === this.ready.keys.fingerprint;
      read.bytes.fill(0);
      return this.retired || this.recovering ? "unavailable" : same ? "available" : "lost";
    } catch {
      return "unavailable";
    }
  }

  /**
   * What the store lacks before Secrets can keep anything here, read without
   * a prompt: only while `status` reads uninitialized or unavailable, so a
   * store holding the root key is never asked. A caller that just read
   * `status` passes it, sparing a second native read of the root key.
   */
  async setup(state?: SecretsAvailability): ReturnType<NonNullable<SecretCustody["setup"]>> {
    if (!this.options.custody.setup) return undefined;
    const now = state ?? (await this.status().catch(() => "unavailable" as const));
    if (now !== "uninitialized" && now !== "unavailable") return undefined;
    return this.options.custody.setup().catch(() => undefined);
  }

  confirmUse(
    request: string,
    digest: string,
    expires: number,
    reason: string | { reason: string; asked: () => boolean },
  ): Promise<LocalProof | undefined> {
    return this.confirmations.confirmUse(request, digest, expires, reason);
  }

  confirmUseAndAuthority(
    use: { request: string; digest: string; expires: number },
    authority: { digest: string; expires: number },
    reason: string | { reason: string; asked: () => boolean },
  ): Promise<{ use: LocalProof; authority: LocalProof } | undefined> {
    return this.confirmations.confirmUseAndAuthority(use, authority, reason);
  }

  confirmUses(
    uses: readonly { request: string; digest: string; expires: number }[],
    kind: "once" | "task",
    reason: string | { reason: string; asked: () => boolean },
    authority?: { digest: string; expires: number },
  ): Promise<{ uses: LocalProof[]; authority?: LocalProof } | undefined> {
    return this.confirmations.confirmUses(uses, kind, reason, authority);
  }

  /**
   * One device's signature over several waiting uses (docs/secrets.md,
   * "Remote decisions"): a proof for each, in order, that `approve` passes
   * once for that use, granting its task's allowance too for a task yes, or
   * none when the signature does not cover exactly these uses with their
   * kept challenges; a device removed or set up again since it read them
   * signs nothing that passes.
   */
  async confirmRemoteUses(
    decision: RowsDecision,
    uses: readonly { request: string; digest: string }[],
    computer?: string,
  ) {
    const ready = this.ready;
    if (!ready) return undefined;
    const keys = decision.kind === "always" ? await this.metadata() : [];
    if (this.ready !== ready) return undefined;
    const checked = checkSignedUses(this, ready.remote, decision, uses, keys, computer);
    if (!checked) return undefined;
    const { proofs, refs, authority } = checked;
    if (decision.kind !== "always" || !computer) return { proofs, refs };
    // Bind the setting to the signed uses before starting any program. A concurrent
    // authority write, including removing this device, invalidates the whole save.
    const next = ready.authority.allowKeys(refs, computer, keys);
    const epoch = this.materialEpoch;
    const save = () =>
      this.writeAuthority(
        next,
        (current) =>
          current === ready &&
          this.standing() &&
          epoch === this.materialEpoch &&
          this.authorizationCurrent(authority.revision) &&
          ready.remote.launchedAlways(proofs),
      );
    return { proofs, refs, save };
  }

  /** The nonce an enrolled device signs with its decision on this use. */
  challenge(
    request: string,
    digest: string,
    expires: number,
  ): { nonce: string; expires: number; home: string } | undefined {
    const ready = this.ready;
    if (!ready || (!this.described.has(request) && !this.brokered.has(request))) return undefined;
    const challenge = ready.remote.challenge(request, digest, expires);
    return challenge ? { ...challenge, home: ready.authority.authority.home } : undefined;
  }

  authority(): Authority | undefined {
    return this.ready?.authority.authority;
  }

  /** The enrolled devices that can sign a decision now; a key with no paired device always can. */
  approvers(): Authority["devices"] {
    const approves = this.options.approves;
    return (this.authority()?.devices ?? []).filter(
      (device) => device.paired === undefined || !approves || approves(device.paired),
    );
  }

  /** The next revision and the digest the captain approves before it is saved. */
  proposeAuthority(next: AuthorityChange): { authority: Authority; digest: string } | undefined {
    return this.ready?.authority.proposal(next);
  }

  async confirmAuthority(
    digest: string,
    expires: number,
    reason: string,
  ): Promise<LocalProof | undefined> {
    return this.ready?.local.confirm("authority", digest, expires, reason);
  }

  proposeAuthorityAddition(
    ref: string,
    paired: string,
    expires: number,
    permitted: () => boolean,
    entries: DecisionEntries,
  ) {
    const addition = this.ready?.authority.addition(ref, paired, expires, this.now, entries);
    if (!addition) return undefined;
    const epoch = this.materialEpoch;
    return {
      challenge: addition.challenge,
      save: async (proof: RemoteDecision | undefined) =>
        (await this.writeAuthority(
          addition.authority,
          () =>
            permitted() &&
            this.standing() &&
            epoch === this.materialEpoch &&
            addition.consume(proof),
        )) === "stored",
    };
  }

  proposeAuthorityRemoval(next: AuthorityChange, paired: string, expires: number) {
    const removal = this.ready?.authority.removal(next, paired, expires, this.now);
    if (!removal) return undefined;
    return {
      challenge: removal.challenge,
      save: async (proof: RemoteDecision | undefined) =>
        (await this.writeAuthority(removal.authority, () => removal.consume(proof))) === "stored",
    };
  }

  proposeEnrollment(next: AuthorityChange, controller: string, expires: number) {
    const signed = this.ready?.authority.signedEnrollment(next, controller, expires, this.now);
    if (!signed) return undefined;
    return {
      challenge: signed.challenge,
      save: async (proof: RemoteDecision | undefined, active: () => boolean) =>
        (await this.writeAuthority(signed.authority, () => active() && signed.consume(proof))) ===
        "stored",
    };
  }

  /** The unsigned exception can close while the card is open or queued,
   * even without a new revision (local confirmation or control can return). */
  async saveEnrollmentConfirmedOn(
    next: Pick<Authority, "rules" | "devices">,
    controller: string,
    revision: number,
    allowed: (homeConfirms: boolean) => boolean,
  ) {
    const proposal = this.ready?.authority.enrollment(next, controller);
    if (!proposal) return "refused";
    return this.writeAuthority(
      proposal.authority,
      async ({ authority }) =>
        authority.authority.revision === revision && allowed(await this.canConfirm()),
    );
  }

  async saveAuthority(authority: Authority, proof: unknown) {
    return this.writeAuthority(authority, ({ local }) =>
      local.consume(proof, "authority", sha256(canonical(authority))),
    );
  }

  private async writeAuthority(
    authority: Authority,
    authorize: (ready: Ready) => boolean | Promise<boolean>,
  ) {
    return this.change(async () => {
      const ready = this.ready;
      if (!ready || !(await this.custodyCurrent())) return "unavailable";
      if (!(await authorize(ready))) return "refused";
      try {
        const saved = await ready.authority.save(authority);
        if (saved === "stored") this.endReadAccess();
        return saved;
      } catch (error) {
        // The native head may have moved; reopening must reconcile the pending record.
        this.retired = true;
        this.unsettled = true;
        // Retired, this owner runs nothing more; no one ended the task
        // allowances, so the next start finds them saved.
        this.endReadAccess();
        throw error;
      }
    });
  }

  check(input: UseCheckInput, asker?: UseAsker): Promise<UseCheck> {
    return this.checks.check(input, asker);
  }

  checkElsewhere(
    computer: UseComputer,
    facts: RecipientFacts,
    asker?: UseAsker,
    checkedAgain?: readonly string[],
  ): Promise<ElsewhereCheck> {
    return this.checks.checkElsewhere(computer, facts, asker, checkedAgain);
  }

  rehearse(input: UseCheckInput): ReturnType<UseChecks["rehearse"]> {
    return this.checks.rehearse(input);
  }

  /** Trusted secure entry's write. Never an agent operation, and there is no reveal. */
  async putSecret(
    ref: string,
    label: string,
    value: Buffer,
    options: SecretMetadataInput & {
      expectedVersion?: number;
      expectedRevision?: string | null;
    } = {},
  ): Promise<VaultEntry | undefined> {
    return this.change(async () => {
      const vault = this.ready?.vault;
      if (!(await this.custodyCurrent()) || !vault) return undefined;
      const previous = await vault.entry(ref);
      if (
        (options.expectedVersion !== undefined &&
          options.expectedVersion !== (previous?.version ?? 0)) ||
        (options.expectedRevision !== undefined &&
          options.expectedRevision !== (previous?.revision ?? null))
      )
        return undefined;
      if (!(await sourceCurrent(vault, options.source))) return undefined;
      // The epoch voids an approval being saved; secretWrites ends uses of this secret, even at a reused version.
      this.materialEpoch += 1;
      this.endReadAccess();
      // Only this secret leaves the allowances naming it; another secret's write, such as a sign-in renewing its token, leaves them.
      this.taskUses.end({ ref });
      return this.secretWrites.write(ref, async () => {
        await this.saveTaskUses();
        const put = { ref, label, value, options, previous };
        return putWithCopies(vault, put, this.secretWrites, this.options.copiesReplaced);
      });
    });
  }

  async forgetSecret(
    ref: string,
    expectedVersion?: number,
    expectedRevision?: string,
  ): Promise<boolean> {
    return this.change(async () => {
      if (!(await this.custodyCurrent())) return false;
      const current = await this.ready?.vault.entry(ref);
      if (
        (expectedVersion !== undefined && current?.version !== expectedVersion) ||
        (expectedRevision !== undefined && current?.revision !== expectedRevision)
      )
        return false;
      this.materialEpoch += 1;
      this.endReadAccess();
      this.taskUses.end({ ref });
      return this.secretWrites.write(ref, async () => {
        await this.saveTaskUses();
        await this.ready?.vault.remove(ref);
        return true;
      });
    });
  }

  backupRecovery(
    write: ((files: RecoveryFiles) => Promise<RecoverySave>) | RecoveryWindow,
  ): Promise<RecoveryBackup> {
    return this.sealing.backupRecovery(write);
  }

  /** Whether this computer can confirm the person now; a headless start cannot. */
  async canConfirm(): Promise<boolean> {
    try {
      return (await this.options.authentication?.available()) === true;
    } catch {
      return false;
    }
  }

  /** Whether it cannot because this person's account has no password (`FreshAuthentication.lacksPassword`). */
  async lacksPassword(): Promise<boolean> {
    try {
      return (await this.options.authentication?.lacksPassword?.()) === true;
    } catch {
      return false;
    }
  }

  copyValue(
    ref: string,
    shown: { version: number; revision: string },
    reason: (label: string) => string,
    write: (value: Buffer) => Promise<boolean>,
  ) {
    return this.copies.copyValue(ref, shown, reason, write);
  }

  pairedCopy(
    paired: string,
    input: PairedCopyInput,
    active?: () => boolean,
  ): Promise<PairedCopyAnswer> {
    return this.copies.pairedCopy(paired, input, active);
  }

  sealedState(): Promise<{ home: string; revisions: string[] } | undefined> {
    return this.sealing.sealedState();
  }

  sealForStandbys<T>(seal: (files: RecoveryFiles, home: string) => T): Promise<T | "unavailable"> {
    return this.sealing.sealForStandbys(seal);
  }

  confirmMove(
    move: string,
    lock: { device: string; key: string; pq?: string },
    reason: string,
    remote?: Parameters<RecoverySealing["confirmMove"]>[3],
  ): Promise<"confirmed" | "refused" | "unavailable"> {
    return this.sealing.confirmMove(move, lock, reason, remote);
  }

  endMove(move: string): void {
    this.sealing.endMove(move);
  }

  sealForMove<T>(move: string, seal: MoveSeal<T>): Promise<T | "unavailable"> {
    return this.sealing.sealForMove(move, seal);
  }

  /**
   * A home started from a copy takes the values sealed to this computer's own
   * lock (docs/devices.md, "Secrets on a computer that keeps a copy"): the
   * archive opens only with the key that lock opened, and becomes a new home
   * of Secrets exactly as a restore does - a fresh root, no saved decisions
   * and no approving devices. Where Secrets here hold none of their own it
   * asks no confirmation, since the captain confirmed this computer's lock on
   * it when it was named; replacing values this computer keeps (`replaceOwn`)
   * asks a fresh confirmation, as a restore does. The one exception to the
   * empty start is a move's: `files.carried` names the approving devices
   * sealed beside the archive and this computer's lock, which opened it, and
   * the new home starts with them only when they were sealed for that very
   * lock (docs/devices.md, "Approving devices in a move").
   */
  adoptStandby(
    files: StandbyFiles,
    pause: () => Promise<(() => void) | undefined>,
    replaceOwn = false,
  ): Promise<RecoveryRestore> {
    return this.replaceHome({ operation: "standby", files, replaceOwn }, pause);
  }

  restoreRecovery(
    source: RecoveryFiles | RecoveryWindow,
    pause: () => Promise<(() => void) | undefined>,
  ): Promise<RecoveryRestore> {
    return this.replaceHome(
      "archive" in source
        ? { operation: "restore-recovery", files: source }
        : { operation: "restore-recovery", window: source },
      pause,
    );
  }

  /** Starting over keeps history only when the old root can still authenticate it. */
  startOver(
    pause: () => Promise<(() => void) | undefined>,
    window?: RecoveryWindow,
  ): Promise<SecretsStartOver> {
    return this.change(async () => {
      if (this.retired) return "unavailable";
      const reading = await this.status();
      if (reading === "available" || reading === "uninitialized") return "unneeded";
      if (
        reading === "locked" ||
        (reading === "unavailable" &&
          (window || !canReplaceSeal(this.options.custody.seal?.state())))
      )
        return reading;
      const result = await this.replace({ operation: "start-over", window }, pause);
      return result === "restored" ? "started" : result === "invalid" ? "unavailable" : result;
    });
  }

  private replaceHome(input: Replacement, pause: () => Promise<(() => void) | undefined>) {
    // Take a private copy before joining the writer queue; the picker still owns its buffers.
    if ("files" in input)
      input.files = {
        ...input.files,
        archive: Buffer.from(input.files.archive),
        key: Buffer.from(input.files.key),
      };
    return this.change(() => this.replace(input, pause)).finally(() => {
      if ("files" in input) {
        input.files.archive.fill(0);
        input.files.key.fill(0);
      }
    });
  }

  private async replace(
    input: Replacement,
    pause: () => Promise<(() => void) | undefined>,
  ): Promise<RecoveryRestore> {
    if (this.retired) return "unavailable";
    try {
      return await replaceSecretHome(input, {
        dir: this.options.dir,
        custody: this.options.custody,
        authentication: this.options.authentication,
        now: this.now,
        ready: this.ready,
        current: () => this.custodyCurrent(),
        pause,
        busy: () => this.brokered.holdsResults(),
        begin: () => {
          this.recovering = true;
          this.recoveries += 1;
          this.materialEpoch += 1;
          this.endReadAccess();
          this.taskUses.end();
        },
        retire: () => {
          this.retired = true;
          this.ready?.keys.destroy();
          this.described.clear();
          this.forTaskRecords.clear();
          this.brokered.clear();
        },
      });
    } finally {
      this.recovering = false;
      // A replacement that did not happen still ended them (`begin`).
      if (!this.retired) await this.saveTaskUses();
    }
  }

  private change<T>(write: () => Promise<T>): Promise<T> {
    const next = this.mutation.then(write);
    this.mutation = next.catch(() => {});
    return next;
  }

  history(): HistoryItem[] {
    return this.ready?.journal.history() ?? [];
  }

  /** A bring's lines in the use journal (`bring.ts`): metadata only, never a value. */
  async journalBring(entry: JournalEntry): Promise<void> {
    if (!this.ready || this.retired || this.recovering)
      throw new Error("Secrets history is unavailable.");
    await this.ready.journal.append(entry);
  }

  async storageUse(): Promise<number> {
    let bytes = 0;
    for (const path of await secretHistoryFiles(this.options.dir)) bytes += (await stat(path)).size;
    return bytes;
  }

  exportHistory(): string | undefined {
    return this.ready?.journal.export();
  }

  async clearHistory(): Promise<"cleared" | "busy" | "unavailable"> {
    return this.change(async () => {
      if (this.retired || this.recovering) return "unavailable";
      if (!this.ready) return "unavailable";
      // All generations are removed inside the journal's writer turn, never
      // after a new request has been allowed to create the current file again.
      return this.ready.journal.clear(await secretHistoryFiles(this.options.dir));
    });
  }

  /** Custody is read again at every consumption: a locked or replaced root stops the use. */
  private async custodyCurrent(): Promise<boolean> {
    const ready = this.ready;
    if (!ready || this.recovering || this.retired) return false;
    try {
      const read = await ready.home.custody.read("root");
      if (read.kind !== "value") return false;
      const same = sha256(read.bytes).slice(0, 16) === ready.keys.fingerprint;
      read.bytes.fill(0);
      return same && !this.retired && !this.recovering;
    } catch {
      return false;
    }
  }
}
