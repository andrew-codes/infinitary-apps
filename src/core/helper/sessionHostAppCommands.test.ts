import { describe, expect, it } from "vitest";
import { placed, sessionHostHooks } from "../../../tests/helpers/sessionHostWorld";
import { isBridgedAppTool } from "../axi/appToolRegistry";
import { READER_RECORD_REFUSAL, sandboxedCrewSpec } from "../axi/crewCommandTool";
import { CONTRACT_CHANGES, changesWithout } from "../connection/contractChanges";
import type { BoundTool } from "../session/tools";
import type { SessionHostOptions } from "./sessionHost";

// Intent: INF-9584's approved plan, part 6 (`switch`), and direction d:d-ujycf8: a crewmate on
// every computer is served no bridged app tool. On a computer that runs work, the home's spec
// asks for commands, which that computer grants to the conversation's shell or runs through a
// command tool.

sessionHostHooks();

function channel() {
  const granted: string[][] = [];
  const tools: (readonly BoundTool[])[] = [];
  const homes: (((command: string) => Promise<Record<string, unknown>>) | undefined)[] = [];
  const commands: NonNullable<SessionHostOptions["commands"]> = {
    grant: () => ({ shell: { env: {}, path: [] } }),
    grantAppTools: (_task, bound, appHome) => {
      granted.push(bound.map((tool) => tool.name));
      tools.push(bound);
      homes.push(appHome);
      return { env: { INFINITARY_AXI_KEY: "/channel/key" }, path: ["/app/axi-bin"] };
    },
    close: () => {},
  };
  return { commands, granted, homes, tools };
}

describe("a conversation on a computer that runs work", () => {
  it("holds its bridged tools only as shell commands", async () => {
    const { commands, granted } = channel();
    const at = await placed({ commands });
    await at.open();
    const served = at.opened[0]?.tools?.map((tool) => tool.name) ?? [];
    const bridged = at.spec.tools.filter(isBridgedAppTool);
    expect(served.filter(isBridgedAppTool)).toEqual([]);
    expect(served.toSorted()).toEqual(
      at.spec.tools.filter((name) => !isBridgedAppTool(name)).toSorted(),
    );
    expect(granted.map((names) => names.toSorted())).toEqual([bridged.toSorted()]);
    expect(at.opened[0]?.shell?.path).toContain("/app/axi-bin");
  });

  // Intent: INF-16650's plan, part 1 (`agent-sql`): every crewmate but an unsafe data reader holds
  // `infinitary-task-axi sql`, and only as a command.
  it("holds the record query in its shell alone", async () => {
    const { commands, granted } = channel();
    const at = await placed({ commands, homeChanges: CONTRACT_CHANGES.names });
    at.spec.tools = [...at.spec.tools, "sql"];
    await at.open();
    const served = at.opened[0]?.tools?.map((tool) => tool.name) ?? [];
    expect(served).not.toContain("sql");
    expect(granted[0]).toContain("sql");
  });

  // Intent: direction d:d-ujycf8, every seat reaches the app's tools only as commands. A home from
  // before that asks for tools by name, and a computer whose task channel is down can grant no
  // command: neither opens a conversation with the tools missing or served another way.
  it("opens nothing for a home that asks for tools, or for commands it has no channel to carry", async () => {
    const asks = async (spec: Record<string, unknown>, commands = true) => {
      const { commands: grants, granted } = channel();
      const at = await placed(commands ? { commands: grants } : {});
      delete at.spec.appCommands;
      delete at.spec.appCommandTool;
      Object.assign(at.spec, spec);
      const refused = await at.open().then(
        () => undefined,
        (error: unknown) => (error as Error).message,
      );
      expect(at.opened).toEqual([]);
      expect(granted).toEqual([]);
      return refused;
    };
    const older = "The computer where the first mate lives runs an older Infinitary";
    expect(await asks({})).toContain(older);
    expect(await asks({ appCommands: true, fenced: true })).toContain(older);
    expect(await asks({ appCommands: true }, false)).toContain("has no task channel");
  });

  // Intent: INF-16001's approved plan, answer `rules`: a builder opens the moved rules on every
  // computer, so one that runs work answers a guide itself, with the task's folders there.
  it("answers a guide itself, in its shell alone, with the task's folders there", async () => {
    const { commands, granted, tools } = channel();
    const at = await placed({ commands, homeChanges: CONTRACT_CHANGES.names });
    at.spec.tools = [...at.spec.tools, "guide"];
    await at.open();
    const served = at.opened[0]?.tools?.map((tool) => tool.name) ?? [];
    expect(served).not.toContain("guide");
    expect(granted[0]).toContain("guide");
    const asked = at.home.asked.length;
    const guide = tools[0]?.find((tool) => tool.name === "guide");
    const answer = await guide?.run({ name: "evidence" }, new AbortController().signal);
    expect(answer?.text).toContain("A week after your task closes, the app removes this folder");
    const evidence = answer?.text.match(/Your evidence folder is (.+) \(create if missing\)/)?.[1];
    expect(evidence?.startsWith(`${at.dataDir}/`), evidence).toBe(true);
    expect(evidence?.endsWith("/evidence"), evidence).toBe(true);
    expect(at.home.asked).toHaveLength(asked);
  });

  // Intent: INF-15680's goal: under a Claude Code policy whose sandbox lets no command out, a
  // crewmate's command tool there, with no task channel, is refused infinitary-task-axi program
  // as the channel's command tool refuses it, and never asks the home to start one.
  it("refuses a program through its command tool under a sandbox policy, asking the home nothing", async () => {
    const at = await placed({ homeChanges: CONTRACT_CHANGES.names });
    at.spec.tools = [...at.spec.tools, "start_program"];
    await at.open();
    const opened = at.opened[0];
    if (!opened) throw new Error("no conversation opened");
    const line = `infinitary-task-axi program --title 'Two parts' --script 'await task({goal:"a"})'`;
    const answer = async (tools: readonly BoundTool[]) => {
      const tool = tools.find((each) => each.name === "app_command");
      if (!tool) throw new Error("no command tool");
      try {
        return (await tool.run({ command: line }, new AbortController().signal)).text;
      } catch (error) {
        return (error as Error).message;
      }
    };
    const startsAsked = () =>
      at.home.asked.filter(({ channel }) => channel === "inf:work:start-program").length;
    expect(await answer(sandboxedCrewSpec(opened).tools)).toContain(
      "so infinitary-task-axi program takes nothing here",
    );
    expect(startsAsked()).toBe(0);
    expect(await answer(opened.tools)).toContain("inf:work:start-program done");
    expect(startsAsked()).toBe(1);
  });
});

// Intent: INF-11366's approved plan, part 3, gap 2: the bare task command
// there shows the task's state as it does at the home, read from the home
// (`task-command-facts.md`).
describe("a bare task command on a computer that runs work", () => {
  // The facts the home's `appCommandHome` answers for `tasks`: its own task's row.
  const FACTS = { task: { key: "INF-7", title: "Fix the footer", status: "running" } };

  it("reads the home's facts for the bare command when the home lists task-command-facts", async () => {
    const { commands, homes } = channel();
    const at = await placed({ commands, homeChanges: CONTRACT_CHANGES.names });
    at.home.answer("inf:work:task-command-facts", { facts: FACTS });
    await at.open();
    const appHome = homes[0];
    expect(appHome).toBeDefined();
    expect(await appHome?.("tasks")).toEqual(FACTS);
  });

  // docs/axi-commands.md: with the home out of reach the bare command shows its verbs alone,
  // answered well inside the command's own limit rather than parked as busy.
  it("shows only the verbs when the home does not answer in time", {
    timeout: 20_000,
  }, async () => {
    const { commands, homes } = channel();
    const at = await placed({ commands, homeChanges: CONTRACT_CHANGES.names });
    const held = at.home.hold("inf:work:task-command-facts");
    await at.open();
    const started = Date.now();
    expect(await homes[0]?.("tasks")).toEqual({});
    // The bare command's process is stopped at 60 seconds (`PROCESS_BOUND_MS`).
    expect(Date.now() - started).toBeLessThan(15_000);
    held.open();
  });

  // Intent: INF-15538's approved plan, part 6 (`shell-less`): "a reader on commands reaches
  // nothing a reader on tools cannot", so a reader's bare command through its command tool
  // there shows none of the task state a crewmate's shows.
  it("shows a reader's bare command through its command tool none of the home's facts", async () => {
    const bare = async (fenced: boolean) => {
      const at = await placed({ homeChanges: CONTRACT_CHANGES.names });
      at.home.answer("inf:work:task-command-facts", { facts: FACTS });
      if (fenced) at.spec.fenced = true;
      await at.open();
      const tool = at.opened[0]?.tools?.find((each) => each.name === "app_command");
      if (!tool) throw new Error("no command tool");
      return (await tool.run({ command: "infinitary-task-axi" }, new AbortController().signal))
        .text;
    };
    expect(await bare(false)).toContain("Fix the footer");
    expect(await bare(true)).not.toContain("Fix the footer");
  });

  // Intent: INF-17646's plan, part followup-priority: "an unsafe data reader cannot file high",
  // so on a computer that runs work too its command's help offers it no priority to set. Only a
  // reader proposes work on an issue (docs/agents-reach.md, "A reader's offer rows").
  it("offers a crewmate followup's priority there and a reader its issue and offer", async () => {
    const help = async (fenced: boolean) => {
      const at = await placed({ homeChanges: CONTRACT_CHANGES.names });
      at.spec.appCommandTool = true;
      if (fenced) at.spec.fenced = true;
      await at.open();
      const tool = at.opened[0]?.tools?.find((each) => each.name === "app_command");
      if (!tool) throw new Error("no command tool");
      const command = "infinitary-task-axi followup --help";
      return (await tool.run({ command }, new AbortController().signal)).text;
    };
    const crewmate = await help(false);
    expect(crewmate).toContain("--priority");
    expect(crewmate).not.toContain("--issue");
    expect(crewmate).not.toContain("--offer");
    const reader = await help(true);
    expect(reader).toContain("--why");
    expect(reader).toContain("--issue");
    expect(reader).toContain("--offer");
    expect(reader).not.toContain("--priority");
  });

  // Intent: INF-16678's approved plan, part review-window-reads: "An unsafe data reader is
  // refused both reads, and the refusal says what passes", at the seat a computer that runs
  // work wires for it.
  it("refuses a reader's review window reads through its command tool there", async () => {
    const at = await placed({ homeChanges: CONTRACT_CHANGES.names });
    at.home.answer("inf:work:task-command-facts", { facts: FACTS });
    at.spec.fenced = true;
    await at.open();
    const tool = at.opened[0]?.tools?.find((each) => each.name === "app_command");
    if (!tool) throw new Error("no command tool");
    for (const command of [
      "infinitary-task-axi conversation --since 7",
      "infinitary-task-axi tasks --since 7",
    ]) {
      const answer = await tool.run({ command }, new AbortController().signal).then(
        (done) => done.text,
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      expect(answer, command).toContain(READER_RECORD_REFUSAL);
      expect(answer, command).toContain("code: REFUSED");
    }
  });

  it("serves only the verbs when the home is older", async () => {
    const { commands, homes } = channel();
    const at = await placed({ commands, homeChanges: changesWithout("task-command-facts") });
    await at.open();
    expect(homes).toEqual([undefined]);
  });
});
