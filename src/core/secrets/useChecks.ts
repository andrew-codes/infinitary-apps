import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { secretAllowsWhere } from "./approvalCard";
import type { Authority, Evaluation, ProtectedAuthority } from "./authority";
import { prepareInside, type RunEnvironment } from "./insideRecipient";
import {
  copiedSlots,
  elsewhereOperations,
  leavesComputers,
  type PreparedRecipient,
  prepareRecipient,
  type RecipientFacts,
  runsFromPrivateCopy,
  type WorkingCopy,
} from "./recipient";
import {
  type ElsewhereCheck,
  elsewhereInjection,
  type UseAsker,
  type UseCheck,
  type UseCheckInput,
  type UseComputer,
  validInjection,
} from "./requests";
import type { TaskUse } from "./taskUses";
import type { SecretVault, VaultEntry } from "./vault";

type Ready = { vault: SecretVault; authority: ProtectedAuthority };

/**
 * What a program use would meet, answered before anyone asks for it
 * (docs/secrets.md, "The crew's pre-check"). Nothing here journals, approves
 * or runs a use. The protected owner (`protected.ts`) keeps custody and the
 * saved decisions, and hands in the same readings its own uses are prepared
 * with, so a check answers what the use would meet.
 */
export class UseChecks {
  constructor(
    private readonly ready: Ready | undefined,
    private readonly host: {
      options: {
        dir: string;
        environment: () => NodeJS.ProcessEnv;
        workingCopy?: (task: string) => WorkingCopy | undefined;
        placedCopy?: (task: string, computer: string) => WorkingCopy | undefined;
        commandFolders?: () => readonly string[];
        environmentOf?: (task: string) => Promise<RunEnvironment | undefined>;
      };
      /** Whether the owner is recovering or retired: `check` and `checkElsewhere` answer unavailable then. */
      stopped: () => boolean;
      current: () => Promise<boolean>;
      canConfirm: () => Promise<boolean>;
      approvers: () => Authority["devices"];
      crewEntries: (ready: Ready, env: Record<string, string>) => Promise<VaultEntry[] | undefined>;
      evaluate: (
        ready: Ready,
        refs: string[],
        run: Pick<PreparedRecipient, "facts" | "operations">,
      ) => Evaluation;
      allowanceFor: (
        ready: Ready,
        asker: UseAsker | undefined,
        entries: VaultEntry[],
        recipient: Pick<PreparedRecipient, "facts" | "operations">,
        computer: string | undefined,
      ) => TaskUse | undefined;
    },
  ) {}

  /**
   * The crew's pre-check (docs/secrets.md, "The crew's pre-check"): the same
   * checks `prepare` makes before any card - every named secret, the working
   * folder, the program, its interpreter and file arguments - and the saved
   * decision the exact run meets, without journaling, approving or running
   * anything. A failure names which check, never a path or a value; an
   * unknown and a hidden secret answer alike. `asker` is the task whose
   * channel asked, so the decision it reads is the one its request would meet.
   * It refuses what `offerUse` would.
   */
  async check(input: UseCheckInput, asker?: UseAsker): Promise<UseCheck> {
    if (this.host.stopped()) return { problem: "unavailable" };
    const ready = this.ready;
    if (!ready || !(await this.host.current())) return { problem: "unavailable" };
    if (!input.cwd) return { problem: "folder" };
    if (!validInjection({ ...input, id: "check", reason: "Check before asking" }))
      return { problem: "variable" };
    const entries = await this.host.crewEntries(ready, input.env);
    if (!entries) return { problem: "secret" };
    const runDir = join(this.host.options.dir, "runs", `check-${randomUUID()}`);
    const place = asker ? this.host.options.workingCopy?.(asker.task) : undefined;
    try {
      const run = {
        argv: input.argv,
        cwd: input.cwd,
        env: input.env,
        ...(place ? { place } : {}),
      };
      const bind = async () => {
        const environment = asker && (await this.host.options.environmentOf?.(asker.task));
        if (environment) return prepareInside(run, environment, runDir);
        const commands = this.host.options.commandFolders?.() ?? [];
        const { PATH = "" } = this.host.options.environment();
        return prepareRecipient({ ...run, commands }, runDir, PATH);
      };
      const recipient = await bind().catch(() => undefined);
      if (!recipient) return { problem: "unavailable" };
      if ("refused" in recipient) return { problem: recipient.refused };
      const { facts } = recipient;
      const refs = entries.map((entry) => entry.ref);
      const evaluated = this.host.evaluate(ready, refs, recipient);
      const saved = evaluated.effect;
      // A run the asking task's allowance covers answers allow, as its use runs with no card.
      const covered =
        saved === "ask" &&
        this.host.allowanceFor(ready, asker, entries, recipient, undefined) !== undefined;
      const decision = covered ? "allow" : saved;
      if (decision === "ask" && (await secretAllowsWhere(this.host)) === "nowhere")
        return { problem: "confirmation" };
      // A run the setting allows starts where it is, as a covered one does.
      const bySetting = evaluated.allowedBy === "setting";
      const inPlace = covered || bySetting;
      const copies = inPlace ? [] : copiedSlots(facts);
      // Run in place, only a script and file arguments leave their copies.
      const leavesCopies = copies.some((slot) => slot === "script" || slot === "files");
      return {
        decision,
        ...(bySetting
          ? { allowedBy: "setting" as const }
          : covered
            ? { allowedBy: "task" as const }
            : {}),
        program: facts.executable.path,
        ...(facts.interpreter ? { interpreter: facts.interpreter.path } : {}),
        files: facts.inputs.map((file) => file.path),
        folder: facts.cwd,
        ...(!inPlace && runsFromPrivateCopy(facts) ? { privateCopy: true as const } : {}),
        ...(copies.length > 0 ? { copies } : {}),
        // Allow for this task on its card starts this run where it is.
        ...(decision === "ask" &&
        evaluated.matched.length === 0 &&
        asker &&
        leavesCopies &&
        !leavesComputers(facts)
          ? { firstInPlace: true as const }
          : {}),
      };
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  }

  /**
   * The crew's pre-check for a run on a computer that runs work: that
   * computer checked the folder, program and files and bound their facts;
   * this owner checks each named secret and the saved decision the exact run
   * there meets, without journaling, approving or running anything. A run
   * the asking task's allowance covers there answers allow, as its use would
   * run with no card, where that computer runs a covered run in place.
   */
  async checkElsewhere(
    computer: UseComputer,
    facts: RecipientFacts,
    asker?: UseAsker,
    checkedAgain: readonly string[] = [],
  ): Promise<ElsewhereCheck> {
    if (this.host.stopped()) return { problem: "unavailable" };
    const ready = this.ready;
    if (!ready || !(await this.host.current())) return { problem: "unavailable" };
    const input = elsewhereInjection({
      id: "check",
      reason: "Check before asking",
      facts,
      computer,
      hand: async () => "undeliverable",
    });
    if (!input) return { problem: "unavailable" };
    const refs = [...new Set(Object.values(input.env))].sort();
    const entries: VaultEntry[] = [];
    for (const ref of refs) {
      const entry = await ready.vault.entry(ref);
      if (!entry?.discoverable) return { problem: "secret" };
      entries.push(entry);
    }
    const place = asker ? this.host.options.placedCopy?.(asker.task, computer.id) : undefined;
    const { operations } = elsewhereOperations(computer.id, facts, place, checkedAgain);
    const evaluated = this.host.evaluate(ready, refs, { facts, operations });
    const decision = evaluated.effect;
    // A run the setting allows runs in place there, where that computer binds one so.
    if (evaluated.allowedBy === "setting")
      return {
        decision,
        allowedBy: "setting",
        ...(computer.inPlace ? { inPlace: true as const } : {}),
      };
    if (
      decision === "ask" &&
      computer.inPlace &&
      this.host.allowanceFor(ready, asker, entries, { facts, operations }, computer.id)
    )
      return { decision: "allow", inPlace: true, allowedBy: "task" };
    // The card offers Allow for this task as `offerUse` decides it.
    return decision === "ask" &&
      evaluated.matched.length === 0 &&
      asker &&
      computer.inPlace &&
      !leavesComputers(facts)
      ? { decision, firstInPlace: true }
      : { decision };
  }

  /**
   * Metadata-only rehearsal for the `inf:secrets:rehearse` request: which rules
   * a use would meet and its checked facts, without journaling, approving or
   * running anything. No surface calls it since the crew's pre-check (`check`)
   * took its place; the request goes with the contract's next major.
   */
  async rehearse(
    input: UseCheckInput,
  ): Promise<{ evaluation: Evaluation; operation: string; facts: RecipientFacts } | undefined> {
    const ready = this.ready;
    if (
      !ready ||
      !input.cwd ||
      !validInjection({ ...input, id: "rehearsal", reason: "Check rules without running" })
    )
      return undefined;
    const runDir = join(this.host.options.dir, "runs", `rehearsal-${randomUUID()}`);
    try {
      const recipient = await prepareRecipient(
        { argv: input.argv, cwd: input.cwd, env: input.env },
        runDir,
        this.host.options.environment().PATH ?? "",
      ).catch(() => undefined);
      if (!recipient || "refused" in recipient) return undefined;
      const refs = [...new Set(Object.values(input.env))].sort();
      return {
        evaluation: this.host.evaluate(ready, refs, recipient),
        operation: recipient.operation,
        facts: recipient.facts,
      };
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  }
}
