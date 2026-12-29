import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  PlacedSecretAskAnswer,
  PlacedSecretAskInput,
  PlacedSecretTakeAnswer,
  PlacedSecretUseAnswer,
  PlacedSecretUseInput,
} from "@shared/workSecrets";
import {
  type SecretAskAnswer,
  type SecretAskInput,
  type SecretAskStatus,
  validSecretAsk,
} from "../secrets/asks";
import type { SecretBringCommand } from "../secrets/bring";
import type { TaskPageKeys } from "../secrets/bringSource";
import { SECRET_BRING_WORDS, SECRET_GIVE_COMMAND_WORDS } from "../secrets/commandWords";
import { canonical } from "../secrets/custody";
import {
  type SecretGiveAnswer,
  type SecretGiveCommand,
  type SecretGiveStatus,
  validSecretGive,
} from "../secrets/give";
import { prepareInside, type RunEnvironment } from "../secrets/insideRecipient";
import {
  copiedSlots,
  type LaunchResult,
  type PreparedRecipient,
  prepareRecipient,
  type RecipientFacts,
  runsFromPrivateCopy,
} from "../secrets/recipient";
import {
  type InjectAnswer,
  type Injection,
  inputDigest,
  oneOperation,
  type SecretReference,
  type SecretsCommand,
  type UseCheck,
  type UseCheckInput,
  type UseReceipt,
  validInjection,
} from "../secrets/requests";
import { type SecretBringsHome, SecretBringsThere } from "./secretBrings";

/** How this computer reaches the home's Secrets for one task: the work requests, nothing else. */
export type SecretUsesHome = {
  list(): Promise<SecretReference[]>;
  use(input: PlacedSecretUseInput): Promise<PlacedSecretUseAnswer>;
  take(request: string): Promise<PlacedSecretTakeAnswer>;
};

/** How this computer asks the home to keep a secret for one task: the work request, nothing else. */
export type SecretAsksHome = (input: PlacedSecretAskInput) => Promise<PlacedSecretAskAnswer>;

export type SecretUsesThereOptions = {
  home: SecretUsesHome;
  /** This app's own folder for the private copies each run binds, never a task's folder. */
  runsDir: string;
  /** The environment a recipient keeps its few variables from (`hostEnv`). */
  environment: () => NodeJS.ProcessEnv;
  log?: (line: string) => void;
  /** Whether the home reads an end's count of removed files (`secret-run-files`); an older one refuses the field. */
  takesFilesRemoved?: () => boolean;
  /** Whether the home reads which files run in place although changeable (`secret-first-run-in-place`); an older one refuses the field. */
  takesCheckedAgain?: () => boolean;
  /** Whether the home reads a failed run's typed reason (`secret-use-failure`); an older one refuses it. */
  takesFailure?: () => boolean;
  /** The environment this task's programs run in here, none for one in a working copy. It throws for one that is not open. */
  environmentOf?: () => Promise<RunEnvironment | undefined>;
  /** Whether the home names a run's environment and decides by it (`secret-runs-inside`); without that no run starts in one. */
  takesEnvironment?: () => boolean;
  /** Infinitary's own command folders here, which a protected run may never name (`task-command`). */
  commandFolders?: readonly string[];
  /**
   * Where this task's receipts are kept on this computer's disk, never a
   * value (`PlacedTasks.secretReceipts`), so they outlive a restart here.
   */
  kept?: { read(): UseReceipt[]; write(receipts: UseReceipt[]): void };
};

type Ended = Extract<PlacedSecretUseInput, { op: "ended" }>["result"];

/**
 * A task's Secrets command on a computer that runs work (docs/secrets.md, "On
 * a computer that runs work"). The program, its interpreter and its file
 * arguments are bound here, where they run; the home checks the secrets,
 * meets the saved decisions, raises the approval and journals the use. Once
 * the use starts, the home hands its values here once, and the program starts
 * from this run's private copies with them in its environment; how it ended
 * goes back to the home. No value is written to disk or kept after the start.
 * A run the task's allowance covers (`inPlace` in the home's answer) is bound
 * again in place and starts where it is, so a script finds the files beside
 * it (docs/secrets.md, "Allow for this task").
 */
export class SecretUsesThere implements SecretsCommand {
  private readonly receiptsSeen = new Map<string, UseReceipt>();
  /** Each intent's input digest and its first answer, so asking again answers the same use. */
  private readonly intents = new Map<string, { digest: string; receipt: Promise<InjectAnswer> }>();
  /** The recipient each use bound here, and the run it was asked as, until the use ends. */
  private readonly running = new Map<string, PreparedRecipient>();

  /**
   * Asks the home to keep a secret for this task (docs/secrets.md, "Asking to
   * keep a secret"), present only while the home says it takes asks from here:
   * the home raises its own card, and whether it was kept reaches the task's
   * inbox there once. No value crosses either way.
   */
  ask?: (input: SecretAskInput) => Promise<SecretAskAnswer>;
  /** Withdraws this task's waiting ask by its id; false when none waits. */
  cancelAsk?: (id: string) => Promise<boolean>;
  /** Reads this task's ask by its id, present only while the home answers it (`secret-ask-status`). */
  askStatus?: (id: string) => Promise<SecretAskStatus | undefined>;

  /** Hands a kept secret to one of the home's connections, present only while the home takes it (`secret-gives-elsewhere`). */
  give?: SecretGiveCommand["give"];
  giveStatus?: SecretGiveCommand["giveStatus"];
  cancelGive?: SecretGiveCommand["cancelGive"];

  /**
   * Brings secrets from another tool here into the home's Secrets
   * (docs/secrets.md, "Bringing secrets from another tool"), present only
   * while the home says it takes brings from here.
   */
  bring?: SecretBringCommand["bring"];
  bringStatus?: SecretBringCommand["bringStatus"];
  cancelBring?: SecretBringCommand["cancelBring"];
  /** The home's brings for this task while it takes them; one follower, so a press runs once. */
  private bringsHome: SecretBringsHome | undefined;
  private bringsTakeKeys = false;
  private bringsPages: (() => TaskPageKeys | { refused: string }) | undefined;
  private brings: SecretBringsThere | undefined;

  constructor(private readonly options: SecretUsesThereOptions) {
    // Nothing in this process follows a use asked before it started.
    for (const receipt of options.kept?.read() ?? [])
      this.receiptsSeen.set(receipt.request, afterRestart(receipt));
  }

  /**
   * The home takes brings from here, or no longer does (a conversation opened
   * again without them). `takesKeys` says whether it lists
   * `secret-bring-uses-elsewhere`, so a bring may hand kept keys to a program here,
   * and `pages` answers the keys the task's own browser here hides.
   */
  offerBrings(
    home: SecretBringsHome | undefined,
    takesKeys = false,
    pages?: () => TaskPageKeys | { refused: string },
  ): void {
    this.bringsHome = home;
    this.bringsTakeKeys = takesKeys;
    this.bringsPages = pages;
    if (!home) {
      this.bring = undefined;
      this.bringStatus = undefined;
      this.cancelBring = undefined;
      return;
    }
    const brings =
      this.brings ??
      new SecretBringsThere({
        home: (input) => {
          if (!this.bringsHome) throw new Error("The home no longer takes brings from here.");
          return this.bringsHome(input);
        },
        environment: this.options.environment,
        keysRunsDir: () => (this.bringsTakeKeys ? this.options.runsDir : undefined),
        pageKeys: () => this.bringsPages?.() ?? { refused: SECRET_BRING_WORDS.pagesNotHere },
        ...(this.options.log ? { log: this.options.log } : {}),
      });
    this.brings = brings;
    this.bring = (input, cwd) => brings.bring(input, cwd);
    this.bringStatus = (id) => brings.bringStatus(id);
    this.cancelBring = (id) => brings.cancelBring(id);
  }

  /**
   * The home takes asks from here, or no longer does (a conversation opened
   * again without them). `takesHow` says whether it draws an ask's how-to
   * (`secret-ask-how.md`): an older home gets the ask without it, and the
   * asker hears so. `takesStatus` says whether it answers a status read
   * (`secret-ask-status.md`).
   */
  offerAsks(home: SecretAsksHome | undefined, takesHow = false, takesStatus = false): void {
    if (!home) {
      this.ask = undefined;
      this.cancelAsk = undefined;
      this.askStatus = undefined;
      return;
    }
    this.ask = async (input) => {
      const copied: SecretAskInput = structuredClone(input);
      if (!validSecretAsk(copied)) throw new Error("Invalid ask.");
      const { how, ...rest } = copied;
      const dropped = how !== undefined && !takesHow;
      const answer = await home({ op: "ask", ...(dropped ? rest : copied) });
      if (!("ask" in answer)) throw new Error("The home answered an ask with something else.");
      return dropped && answer.ask.state === "waiting"
        ? { ...answer.ask, without: "how" }
        : answer.ask;
    };
    this.cancelAsk = async (id) => {
      const answer = await home({ op: "cancel", id });
      return "withdrawn" in answer && answer.withdrawn;
    };
    this.askStatus = takesStatus
      ? async (id) => {
          const answer = await home({ op: "status", id });
          if (!("status" in answer))
            throw new Error("The home answered a status with something else.");
          return answer.status ?? undefined;
        }
      : undefined;
  }

  /** The home hands kept secrets to its connections for a task here, or does not (`secret-gives-elsewhere.md`); `takesPlaces`: to its other key fields too (`secret-give-places.md`). */
  offerGives(home: SecretAsksHome | undefined, takesPlaces = false): void {
    if (!home) {
      this.give = undefined;
      this.giveStatus = undefined;
      this.cancelGive = undefined;
      return;
    }
    const other = () => new Error("The home answered a give with something else.");
    this.give = async (input) => {
      const copied = structuredClone(input);
      if (!validSecretGive(copied)) throw new Error("Invalid give request.");
      if ("place" in copied.to && !takesPlaces)
        return {
          give: copied.id,
          state: "unavailable",
          refused: "not-offered",
          help: SECRET_GIVE_COMMAND_WORDS.placesNotThere,
        };
      const answer = await home({ op: "give", ...copied });
      if (!("give" in answer)) throw other();
      return answer.give as SecretGiveAnswer;
    };
    this.giveStatus = async (id) => {
      const answer = await home({ op: "give-status", id });
      if (!("giveStatus" in answer)) throw other();
      return (answer.giveStatus as SecretGiveStatus | null) ?? undefined;
    };
    this.cancelGive = async (id) => {
      const answer = await home({ op: "give-cancel", id });
      return "withdrawn" in answer && answer.withdrawn;
    };
  }

  list(): Promise<SecretReference[]> {
    return this.options.home.list();
  }

  receipts(): UseReceipt[] {
    return [...this.receiptsSeen.values()].map((receipt) => ({ ...receipt }));
  }

  /** The same checks a request meets, here and at the home, with nothing recorded, approved or run. */
  async check(input: UseCheckInput): Promise<UseCheck> {
    const copied: UseCheckInput = structuredClone(input);
    if (!validInjection({ ...copied, id: "check", reason: "Check before asking" }))
      throw new Error("Invalid check request.");
    if (!copied.cwd) return { problem: "folder" };
    const runDir = join(this.options.runsDir, `check-${randomUUID()}`);
    try {
      const recipient = await this.bind(copied, runDir);
      if (!recipient) return { problem: "unavailable" };
      if ("refused" in recipient) return { problem: recipient.refused };
      const { facts } = recipient;
      const answer = await this.options.home.use({
        op: "check",
        facts,
        ...this.checkedAgain(recipient),
      });
      if (!("check" in answer)) return { problem: "unavailable" };
      if ("problem" in answer.check) return { problem: answer.check.problem };
      const copies = answer.check.inPlace ? [] : copiedSlots(facts);
      return {
        decision: answer.check.decision,
        ...(answer.check.allowedBy ? { allowedBy: answer.check.allowedBy } : {}),
        program: facts.executable.path,
        ...(facts.interpreter ? { interpreter: facts.interpreter.path } : {}),
        files: facts.inputs.map((file) => file.path),
        folder: facts.cwd,
        // A home without `secret-run-files` never says a run is covered in place;
        // an output folder keeps that run's files too, so it hears the same words.
        ...(!answer.check.inPlace && runsFromPrivateCopy(facts)
          ? { privateCopy: true as const }
          : {}),
        ...(copies.length > 0 ? { copies } : {}),
        // The home says its card offers Allow for this task, which starts the
        // run where it is; in place, only a script and file arguments leave their copies.
        ...(answer.check.firstInPlace &&
        copies.some((slot) => slot === "script" || slot === "files")
          ? { firstInPlace: true as const }
          : {}),
      };
    } catch {
      // An answer's text may name what it could not reach; none crosses here.
      return { problem: "unavailable" };
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  }

  async inject(input: Injection): Promise<InjectAnswer> {
    // Copy before awaiting: the requesting program cannot change what is asked.
    const copied: Injection = structuredClone(input);
    if (!validInjection(copied)) throw new Error("Invalid injection request.");
    const digest = inputDigest(copied);
    const known = this.intents.get(copied.id);
    if (known) {
      oneOperation(known.digest === digest);
      const first = await known.receipt;
      const receipt = this.receiptsSeen.get(first.request);
      if (!receipt) return first;
      const told = first.allowedBy ? { allowedBy: first.allowedBy } : {};
      return first.privateCopy && !this.ended(receipt)
        ? { ...receipt, privateCopy: true, ...told }
        : { ...receipt, ...told };
    }
    const asked = this.askHome(copied);
    this.intents.set(copied.id, { digest, receipt: asked });
    // A use that could not be asked may be asked again under the same intent.
    asked.catch(() => this.intents.delete(copied.id));
    return asked;
  }

  /**
   * The home's receipt, or this task's kept one when the home no longer
   * knows the use as this task's here (either side started again since),
   * read as the home's journal reads a use a restart cut off.
   */
  async status(request: string): Promise<UseReceipt | undefined> {
    const answer = await this.options.home.use({ op: "status", request });
    const receipt = this.seen("receipt" in answer ? answer.receipt : null);
    if (receipt) return receipt;
    const kept = this.receiptsSeen.get(request);
    if (!kept || this.running.has(request)) return kept ? { ...kept } : undefined;
    return this.seen(afterRestart(kept));
  }

  async cancel(request: string): Promise<UseReceipt | undefined> {
    const answer = await this.options.home.use({ op: "cancel", request });
    return this.seen("receipt" in answer ? answer.receipt : null);
  }

  private ended(receipt: UseReceipt): boolean {
    return receipt.state !== "waiting" && receipt.state !== "executing";
  }

  private async askHome(input: Injection): Promise<InjectAnswer> {
    if (!input.cwd) return { request: input.id, state: "unavailable" };
    const runDir = join(this.options.runsDir, randomUUID());
    const recipient = await this.bind(input, runDir).catch(() => undefined);
    if (!recipient || "refused" in recipient) {
      await rm(runDir, { recursive: true, force: true });
      return { request: input.id, state: "unavailable" };
    }
    let answer: PlacedSecretUseAnswer;
    try {
      answer = await this.options.home.use({
        op: "inject",
        id: input.id,
        reason: input.reason,
        facts: recipient.facts,
        ...this.checkedAgain(recipient),
      });
    } catch (error) {
      await recipient.dispose().catch(() => undefined);
      throw error;
    }
    const receipt = this.seen("receipt" in answer ? answer.receipt : null) ?? {
      request: input.id,
      state: "unavailable" as const,
    };
    const told = "allowedBy" in answer && answer.allowedBy ? { allowedBy: answer.allowedBy } : {};
    if (this.ended(receipt) || this.running.has(receipt.request)) {
      await recipient.dispose().catch(() => undefined);
      return { ...receipt, ...told };
    }
    let bound = recipient;
    const inPlace = "inPlace" in answer && answer.inPlace === true;
    if (inPlace) {
      bound = await this.bindInPlace(input, recipient.facts);
      await recipient.dispose().catch(() => undefined);
    }
    this.running.set(receipt.request, bound);
    void this.follow(receipt.request, bound, inPlace ? undefined : input);
    return !inPlace && runsFromPrivateCopy(recipient.facts)
      ? { ...receipt, privateCopy: true, ...told }
      : { ...receipt, ...told };
  }

  private checkedAgain(recipient: PreparedRecipient): { checkedAgain?: string[] } {
    return recipient.checkedAgain?.length && this.options.takesCheckedAgain?.()
      ? { checkedAgain: [...recipient.checkedAgain] }
      : {};
  }

  /**
   * The same run bound again in place, for a run the task's allowance covers:
   * the program, or a script's interpreter, is bound by digest and checked
   * again right before it starts, while the script and file arguments are
   * read where they are. Its facts must be the ones the home covered; any
   * difference, or a run that no longer binds, starts nothing and ends as
   * changed.
   */
  private async bindInPlace(input: Injection, sent: RecipientFacts): Promise<PreparedRecipient> {
    const runDir = join(this.options.runsDir, randomUUID());
    const placed = await this.bind(input, runDir, true).catch(() => undefined);
    if (placed && !("refused" in placed) && canonical(placed.facts) === canonical(sent))
      return placed;
    if (placed && !("refused" in placed)) await placed.dispose().catch(() => undefined);
    await rm(runDir, { recursive: true, force: true });
    return {
      facts: sent,
      operation: "",
      operations: [],
      check: async () => false,
      launch: async () => "changed",
      dispose: async () => {},
    };
  }

  /**
   * Take the use's values once the home starts it, start the program with
   * them, and tell the home how it ended; or end here with the state the use
   * reached without them.
   */
  private async follow(
    request: string,
    asked: PreparedRecipient,
    input: Injection | undefined,
  ): Promise<void> {
    let recipient = asked;
    try {
      const taken = await this.options.home.take(request);
      if ("state" in taken) {
        // Values another ask already took may have reached a program: unknown.
        if (taken.state === "taken") await this.end(request, { outcome: "lost" });
        else this.seen({ request, state: taken.state });
        return;
      }
      // The captain allowed it for its task on its card: it starts where it is,
      // bound again to the facts the card showed (docs/secrets.md, "Allow for this task").
      if (taken.inPlace && input) {
        recipient = await this.bindInPlace(input, asked.facts);
        this.running.set(request, recipient);
        await asked.dispose().catch(() => undefined);
      }
      const values = Object.fromEntries(
        Object.entries(taken.values).map(([name, value]) => [name, Buffer.from(value, "base64")]),
      );
      this.seen({ request, state: "executing" });
      let ended: Ended;
      try {
        // The home checked the saved decisions as it handed the values over.
        const result: LaunchResult = await recipient.launch(
          values,
          this.options.environment(),
          () => true,
        );
        ended = result === "changed" || result === "undeliverable" ? { outcome: result } : result;
        if ("filesRemoved" in ended && !this.options.takesFilesRemoved?.()) {
          const { filesRemoved: _filesRemoved, ...older } = ended;
          ended = older;
        }
        if (!this.options.takesFailure?.()) ended = withoutReason(ended);
      } catch {
        ended = { outcome: "failed" };
      } finally {
        for (const value of Object.values(values)) value.fill(0);
      }
      await this.end(request, ended);
    } catch {
      // The home was not reached: it ends the use itself when no take arrives.
      this.options.log?.("a Secrets use's values did not arrive from the home");
    } finally {
      this.running.delete(request);
      await recipient.dispose().catch(() => undefined);
      if (recipient !== asked) await asked.dispose().catch(() => undefined);
      await this.status(request).catch(() => undefined);
    }
  }

  private async end(request: string, result: Ended): Promise<void> {
    await this.options.home.use({ op: "ended", request, result });
  }

  private async bind(input: UseCheckInput, runDir: string, inPlace = false) {
    const run = { argv: input.argv, cwd: input.cwd ?? "", env: input.env };
    const environment = await this.options.environmentOf?.();
    if (environment) {
      if (!this.options.takesEnvironment?.())
        throw new Error("The home does not take a run in an environment.");
      return prepareInside(run, environment, runDir, inPlace);
    }
    return prepareRecipient(
      { ...run, commands: this.options.commandFolders ?? [] },
      runDir,
      this.options.environment().PATH ?? "",
      undefined,
      inPlace,
    );
  }

  private seen(receipt: UseReceipt | null): UseReceipt | undefined {
    if (!receipt) return undefined;
    const kept = { ...receipt };
    this.receiptsSeen.set(kept.request, kept);
    try {
      this.options.kept?.write(this.receipts());
    } catch {
      // The receipt still answers from memory; only a restart here forgets it.
      // i18n-exempt: a log line, never shown
      this.options.log?.("a Secrets receipt could not be kept on disk");
    }
    return { ...kept };
  }
}

/**
 * A receipt no process here follows any more, as the home's journal reads a
 * use a restart cut off (docs/secrets.md, "Journal and reconciliation"): one
 * still waiting is `invalidated`, and one executing is `unknown`, since its
 * program may have run.
 */
function afterRestart(receipt: UseReceipt): UseReceipt {
  if (receipt.state === "waiting") return { ...receipt, state: "invalidated" };
  if (receipt.state === "executing") return { ...receipt, state: "unknown" };
  return { ...receipt };
}

/**
 * The same end for a home whose build lists no `secret-use-failure`: no typed
 * reason, and a start the system refused as the failed start it read before.
 */
function withoutReason(ended: Ended): Ended {
  if ("notStarted" in ended) return { outcome: "failed" };
  if (!("failure" in ended)) return ended;
  const { failure: _failure, ...older } = ended;
  return older;
}
