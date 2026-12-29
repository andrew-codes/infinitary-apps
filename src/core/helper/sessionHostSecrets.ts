import { randomUUID } from "node:crypto";
import type { PlacedSpec } from "@shared/work";
import {
  type PlacedSecretAskInput,
  placedSecretAskAnswerSchema,
  placedSecretBringAnswerSchema,
  placedSecretTakeAnswerSchema,
  placedSecretUseAnswerSchema,
} from "@shared/workSecrets";
import { contractChange, listsChange } from "../connection/contractChanges";
import { hostEnv } from "../hostEnv";
import { SECRET_BRING_WORDS } from "../secrets/commandWords";
import { SecretUsesThere } from "./secretUses";
import type { SessionHostAsks } from "./sessionHostAsks";
import type { Held } from "./sessionHostHeld";
import type { SessionHostOptions } from "./sessionHostOptions";
import { secretsCommand } from "./toolCallbacks";

/** A home that draws an ask's how-to (`secret-ask-how.md`). */
const SECRET_ASK_HOW = contractChange("secret-ask-how");
/** A home that answers a status read of an ask (`secret-ask-status.md`). */
const SECRET_ASK_STATUS = contractChange("secret-ask-status");
/** A home that hands a kept secret to one of its connections for a task here (`secret-gives-elsewhere.md`). */
const SECRET_GIVES_ELSEWHERE = contractChange("secret-gives-elsewhere");
const SECRET_GIVE_PLACES = contractChange("secret-give-places");
/** A home that hands a bring's kept keys to its program here (`secret-bring-uses-elsewhere.md`). */
const SECRET_BRING_USES_ELSEWHERE = contractChange("secret-bring-uses-elsewhere");
/** A home that takes a key this task's own browser shows (`secret-bring-pages.md`). */
const SECRET_BRING_PAGES = contractChange("secret-bring-pages");
/** A home that reads how many files a Secrets run left to be removed (`secret-run-files.md`). */
const SECRET_RUN_FILES = contractChange("secret-run-files");
/** A home that meets the earlier keys of a program run in place (`secret-first-run-in-place.md`). */
const SECRET_FIRST_RUN_IN_PLACE = contractChange("secret-first-run-in-place");
/** A home that reads a failed Secrets run's typed reason (`secret-use-failure.md`). */
const SECRET_USE_FAILURE = contractChange("secret-use-failure");

/** A home that names a run's environment and decides by it (`secret-runs-inside.md`). */
const SECRET_RUNS_INSIDE = contractChange("secret-runs-inside");

/** What the uses lean on of `SessionHost`, which holds the tasks. */
type SecretsHost = {
  readonly home: Pick<SessionHostAsks, "asks" | "call">;
  log(line: string): void;
};

/** The Secrets uses a `SessionHost`'s tasks run on this computer (docs/secrets.md, "On a computer that runs work"). */
export class SessionHostSecrets {
  /** Each task's Secrets uses here, kept across its grants so an intent answers its first use. */
  private readonly secretUses = new Map<string, SecretUsesThere>();

  constructor(
    private readonly options: Pick<
      SessionHostOptions,
      "tasks" | "commandFolders" | "homeChanges" | "commands" | "environments"
    >,
    private readonly host: SecretsHost,
  ) {}

  /**
   * The task's Secrets uses here: each asked of the home, which decides it and
   * hands an approved use's values once; never kept in a call's record.
   */
  usesOf(held: Held, runsDir: string, spec: PlacedSpec): SecretUsesThere {
    const catalog = secretsCommand(this.host.home.asks(held));
    const uses =
      this.secretUses.get(held.task) ??
      new SecretUsesThere({
        runsDir,
        environment: () => hostEnv(),
        ...(this.options.commandFolders ? { commandFolders: this.options.commandFolders } : {}),
        takesFilesRemoved: () =>
          listsChange(this.options.homeChanges?.() ?? null, SECRET_RUN_FILES),
        takesCheckedAgain: () =>
          listsChange(this.options.homeChanges?.() ?? null, SECRET_FIRST_RUN_IN_PLACE),
        environmentOf: async () => this.options.environments?.insideOf(held.task),
        takesEnvironment: () =>
          listsChange(this.options.homeChanges?.() ?? null, SECRET_RUNS_INSIDE),
        takesFailure: () => listsChange(this.options.homeChanges?.() ?? null, SECRET_USE_FAILURE),
        kept: {
          read: () => this.options.tasks.secretReceipts(held.task),
          write: (receipts) => this.options.tasks.keepSecretReceipts(held.task, receipts),
        },
        log: (line) => this.host.log(line),
        home: {
          list: () => catalog.list(),
          use: async (input) =>
            placedSecretUseAnswerSchema.parse(
              await this.host.home.call(held, "inf:work:secret-use", {
                callId: randomUUID(),
                input,
              }),
            ),
          take: async (request) =>
            placedSecretTakeAnswerSchema.parse(
              await this.host.home.call(held, "inf:work:secret-take", {
                callId: randomUUID(),
                request,
              }),
            ),
        },
      });
    this.secretUses.set(held.task, uses);
    // Its asks to keep a secret, raised on the home's own card, while the home takes them.
    const asks = spec.secretAsks
      ? async (input: PlacedSecretAskInput) =>
          placedSecretAskAnswerSchema.parse(
            await this.host.home.call(held, "inf:work:secret-ask", {
              callId: randomUUID(),
              input,
            }),
          )
      : undefined;
    uses.offerAsks(
      asks,
      listsChange(this.options.homeChanges?.() ?? null, SECRET_ASK_HOW),
      listsChange(this.options.homeChanges?.() ?? null, SECRET_ASK_STATUS),
    );
    uses.offerGives(
      listsChange(this.options.homeChanges?.() ?? null, SECRET_GIVES_ELSEWHERE) ? asks : undefined,
      listsChange(this.options.homeChanges?.() ?? null, SECRET_GIVE_PLACES),
    );
    // Its brings from another tool here, kept by the home's Secrets, while the home takes them.
    uses.offerBrings(
      spec.secretBrings
        ? async (input) =>
            placedSecretBringAnswerSchema.parse(
              await this.host.home.call(held, "inf:work:secret-bring", {
                callId: randomUUID(),
                input,
              }),
            )
        : undefined,
      listsChange(this.options.homeChanges?.() ?? null, SECRET_BRING_USES_ELSEWHERE),
      () =>
        listsChange(this.options.homeChanges?.() ?? null, SECRET_BRING_PAGES)
          ? (this.options.commands?.pageKeys?.forTask(held.task) ?? {
              refused: SECRET_BRING_WORDS.pagesNotHere,
            })
          : { refused: SECRET_BRING_WORDS.pagesNotThere },
    );
    return uses;
  }

  /**
   * The task's conversation closed for good, so its uses answer nothing more.
   * A program already started keeps running and still tells the home how it
   * ended; a report that arrives after the home hears this conversation
   * closed finds that use already ended as unknown.
   */
  forget(task: string): void {
    this.secretUses.delete(task);
  }
}
