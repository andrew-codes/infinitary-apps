import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import type { AgyScenario, AgyStep } from "../../../tests/helpers/agyStandIn";
import {
  placedContractCleanup,
  placedContractWorld,
} from "../../../tests/helpers/placedContractWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type ContractWorld,
  describeSessionContract,
} from "../../../tests/helpers/sessionContract";
import { appPathsFor } from "../paths";
import { antigravityAvailableModels } from "./antigravityModels";
import { createAntigravitySessionFactory } from "./session";

// Five times the slowest case's fastest run on the Linux check machine
// (1.1 s), rounded up (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });

type Exchange = {
  pid?: number;
  method?: string;
  params?: { sessionId?: string; prompt?: { text?: string }[] };
  listedWhenOpened?: string[];
  toolResult?: { content?: { text?: string }[] };
};

describeSessionContract({
  name: "Antigravity held on a computer that runs work (approved work-computer plan)",
  backend: "antigravity",
  roles: ["crewmate"],
  stopsSafely: false,
  advancesSessionClock: false,
  cleanup: placedContractCleanup,
  world: async () => {
    const dir = scratchDir("infinitary-placed-agy-contract-");
    const scenario = join(dir, "scenario.json");
    const log = join(dir, "acp.jsonl");
    const offered = antigravityAvailableModels()[0];
    if (!offered) throw new Error("The shipped Antigravity catalog is empty.");
    const model = { provider: offered.provider, id: offered.id };
    const turns: AgyStep[][] = [];
    const configure = () =>
      writeFileSync(
        scenario,
        JSON.stringify({
          models: [offered],
          currentModel: model.id,
          resume: true,
          recordProcess: true,
          watchTurns: true,
          mcpHttp: "unadvertised",
          turns,
        } satisfies AgyScenario),
      );
    configure();
    const exchanges = (): Exchange[] =>
      existsSync(log)
        ? readFileSync(log, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : [];
    const asks = () => exchanges().filter(({ method }) => method === "session/prompt");
    const backend = createAntigravitySessionFactory({
      clientVersion: "0.8.14",
      launch: () => ({
        command: process.execPath,
        args: [join(import.meta.dirname, "../../../tests/helpers/agyStandIn.ts"), scenario, log],
      }),
    });
    let asked = 0;
    const inner: ContractWorld = {
      factory: backend,
      binding: { backend: "antigravity", accountId: "acct_google_ai" },
      foreignBinding: { backend: "claude", accountId: "claude" },
      model,
      homeDir: dir,
      paths: appPathsFor(dir),
      advance: () => {},
      answer(reply) {
        asked = asks().length;
        turns[asked] =
          reply === "hang"
            ? [{ wait: "cancel" }]
            : typeof reply === "object" && "text" in reply
              ? [{ say: reply.text }]
              : typeof reply === "object" && "tool" in reply
                ? [{ tool: { name: reply.tool, args: reply.args ?? {} } }, { say: reply.answer }]
                : typeof reply === "object" && "refuse" in reply && reply.refuse === 401
                  ? [{ signedOut: true }]
                  : (() => {
                      throw new Error("This reply is not part of Antigravity’s rolling contract.");
                    })();
        configure();
      },
      async reached() {
        await expect.poll(() => asks().length).toBeGreaterThan(asked);
      },
      async holds() {
        throw new Error("Antigravity crewmate steers wait until the next turn.");
      },
      served() {
        const rows = exchanges();
        const history = new Map<string, string[]>();
        let tools = 0;
        const served: ReturnType<ContractWorld["served"]> = [];
        for (const row of rows) {
          if (row.listedWhenOpened) tools = row.listedWhenOpened.length;
          if (row.method === "session/prompt") {
            const sessionId = row.params?.sessionId ?? "";
            const parts = row.params?.prompt?.flatMap(({ text }) => (text ? [text] : [])) ?? [];
            const prior = history.get(sessionId) ?? [];
            const system = parts[0]?.includes("\n<instructions>\n") ? (parts.shift() ?? "") : "";
            const said = [...prior, ...parts];
            history.set(sessionId, said);
            served.push({
              system,
              tools,
              said: said.join("\n"),
              coding: false,
              thinking: false,
              maxOutputTokens: undefined,
            });
          }
          if (row.toolResult) {
            const request = served.at(-1);
            if (!request) throw new Error("The program read a tool result before any prompt.");
            served.push({
              ...request,
              said: row.toolResult.content?.map(({ text }) => text).join("\n") ?? "",
            });
          }
        }
        return served;
      },
      records: () => [],
      stamps: async () => [],
      released: () =>
        exchanges().every(({ pid }) => {
          if (!pid) return true;
          try {
            process.kill(pid, 0);
            return false;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
            return true;
          }
        }),
    };
    return placedContractWorld(inner);
  },
});
