import { randomUUID } from "node:crypto";
import type { Client, Tool } from "@modelcontextprotocol/client";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationKeyGiven, IntegrationKeyPlace } from "../../binding";
import type { IntegrationKeys } from "../../secrets";
import { listed } from "./mcpActions";
import type { mcpProgramKeys } from "./mcpProgramKeys";
import { McpConnectError } from "./mcpRefusals";
import {
  type McpRuns,
  McpRunsError,
  parseRuns,
  runsWithKey,
  runsWithKeys,
  runsWithoutKeys,
  STAYS_ON_LINE,
} from "./runs";
import type { McpSavedServer } from "./store";
import { takeLists } from "./toolCall";

type Commit = (save: () => void) => void;

type SwapHost<L> = Pick<ReturnType<typeof mcpProgramKeys>, "keepValues" | "forgetKept"> & {
  keys: () => IntegrationKeys | undefined;
  policyRefusal: (line: string) => string | undefined;
  /** The candidate that would take each edited server's place, by that server's id. */
  editing: Map<string, string>;
  /** Lines not saved yet, whose keys nothing may forget. */
  adding: Map<string, Pick<McpSavedServer, "name" | "runs" | "network">>;
  runsLength: number;
  connect: (server: Pick<McpSavedServer, "id" | "name" | "runs">) => Promise<L>;
  serverOf: (id: string) => McpSavedServer;
  save: (current: McpSavedServer, patch: Partial<McpSavedServer>) => void;
  /** Puts a started link in the live one's place at once; settles when the old one has closed. */
  replaceLink: (id: string, link: L) => Promise<void>;
};

/** Changing the command of a saved server that runs a program: an edited line, or one more kept key. */
export function mcpCommandSwap<L extends { client: Client; tools: ReadonlyMap<string, Tool> }>(
  host: SwapHost<L>,
) {
  const { editing, adding, serverOf } = host;

  /**
   * Start a server's new command beside its live one, then save it and swap:
   * one that cannot start, list its tools or be saved leaves the live link,
   * the saved line and its keys as they were, and forgets what was kept for
   * it. `make` answers the new line, handing `holds` each reference it kept.
   */
  const swap = async (
    before: McpSavedServer,
    line: string,
    make: (holds: (refs: string[]) => void) => Promise<string>,
    commit: Commit,
  ): Promise<void> => {
    const { id } = before;
    // The candidate has its own broker identity; probing it cannot replace the live link.
    const candidateId = randomUUID();
    const keys = host.keys();
    // Before its keys are kept or the candidate starts.
    const refused = host.policyRefusal(line);
    if (refused) throw new McpConnectError(refused);
    editing.set(id, candidateId);
    adding.set(candidateId, { name: before.name, runs: line });
    let kept: string[] = [];
    let link: L | undefined;
    try {
      const runs = await make((refs) => {
        kept = refs;
      });
      if (runs.length > host.runsLength) throw new McpConnectError(m.integrationsMcpEditTooLong());
      if (runs === before.runs) return;
      adding.set(candidateId, { name: before.name, runs });
      link = await host.connect({ id: candidateId, name: before.name, runs });
      const discovered = await listed(link.client);
      const current = serverOf(id);
      if (current.runs !== before.runs || editing.get(id) !== candidateId)
        throw new McpConnectError(m.integrationsMcpEditChanged());
      const lists = takeLists(link, discovered, current);
      commit(() => host.save(current, { runs, health: "ok", ...lists }));
      const stopped = host.replaceLink(id, link);
      link = undefined;
      kept = [];
      await stopped;
      const earlier = parseRuns(before.runs);
      if (keys && earlier.kind === "program")
        await host.forgetKept(keys, Object.values(earlier.keys));
    } catch (error) {
      // A candidate can print its environment before it answers.
      throw error instanceof McpConnectError || error instanceof McpRunsError
        ? error
        : new McpConnectError(m.integrationsMcpEditCannotConnect());
    } finally {
      await link?.client.close().catch(() => undefined);
      adding.delete(candidateId);
      if (editing.get(id) === candidateId) editing.delete(id);
      if (keys && kept.length > 0) await host.forgetKept(keys, kept);
    }
  };

  /** Swap in a line the person edited, its typed values kept in Secrets first. */
  const editLine = (before: McpSavedServer, line: string, commit: Commit): Promise<void> =>
    swap(
      before,
      line,
      async (holds) => {
        const keys = host.keys();
        const parsed = parseRuns(line);
        const needsSecrets =
          parsed.kind === "program" &&
          Object.keys(parsed.env).some((key) => !STAYS_ON_LINE.has(key));
        const moved =
          needsSecrets && keys?.shown()
            ? await host.keepValues(keys, before.name, line)
            : undefined;
        if (needsSecrets && !moved) throw new McpConnectError(m.integrationsMcpEditSecretsLocked());
        holds(moved?.kept ?? []);
        return moved?.runs ?? runsWithKeys(line, {});
      },
      commit,
    );

  const giveKey = async (
    id: string,
    { variable, keep }: IntegrationKeyGiven,
    commit: Commit,
  ): Promise<void> => {
    const before = serverOf(id);
    if (parseRuns(before.runs).kind !== "program")
      throw new McpConnectError(m.integrationsMcpEditUnavailable());
    if (editing.has(id)) throw new McpConnectError(m.integrationsMcpEditChanged());
    await swap(
      before,
      before.runs,
      async (holds) => {
        const ref = await keep(`${before.name}: ${variable}`);
        if (!ref) throw new McpConnectError(m.integrationsMcpEditSecretsLocked());
        holds([ref]);
        return runsWithKey(before.runs, variable, ref);
      },
      commit,
    );
  };

  const keyPlace = (at: { id: string } | { runs: string }): IntegrationKeyPlace => {
    const line = "id" in at ? serverOf(at.id).runs : at.runs;
    let runs: McpRuns;
    try {
      runs = parseRuns(line);
    } catch {
      return { refused: "runs" };
    }
    if (host.policyRefusal(line)) return { refused: "policy" };
    if (runs.kind !== "program") return { refused: "not-a-program" };
    if (Object.keys(runs.env).some((name) => !STAYS_ON_LINE.has(name))) return { refused: "runs" };
    return { program: runsWithoutKeys(line), keys: { ...runs.keys } };
  };

  return { editLine, giveKey, keyPlace };
}
