import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { vi } from "vitest";
import {
  type AccountModel,
  accountModels,
  claudeConnection,
  evaluationClaudeEnv,
  type Options,
} from "../../scripts/evals/runner.ts";
import { CLAUDE_FOLDER_FILE } from "../../src/core/claude/claudeAuth.ts";
import type { Ticker } from "../../src/core/orchestrator/ticker.ts";
import { claudeAccountFolder, writeMockClaudeClient } from "../e2e/mockClaudeClient.ts";
import { mockModelsJson } from "../e2e/mockModels.ts";
import { servedCall } from "./scriptedCalls.ts";

/** The run's options. A Claude role names a disposable Claude account (`disposableClaudeFolder`). */
export function options(root: string, backend: "pi" | "claude" = "pi"): Options {
  const role = {
    accountId: "disposable",
    accountLabel: "Disposable account",
    provider: backend === "pi" ? "fm-mock" : "anthropic-claude",
    model: backend === "pi" ? "mock-1" : "claude-opus-5-5",
    backend,
  };
  const userData = join(root, "profile");
  if (backend === "claude") {
    const record = join(userData, "accounts", role.provider, role.accountId);
    mkdirSync(record, { recursive: true });
    writeFileSync(
      join(userData, "accounts", "registry.json"),
      JSON.stringify({
        version: 1,
        pins: {},
        accounts: [
          {
            id: role.accountId,
            providerId: role.provider,
            kind: "subscription_oauth",
            label: role.accountLabel,
            enabled: true,
            createdAt: 1,
          },
        ],
      }),
    );
    writeFileSync(
      join(record, CLAUDE_FOLDER_FILE),
      JSON.stringify({ version: 1, configDir: disposableClaudeFolder(root) }),
    );
  }
  return {
    version: "hermetic-proof",
    sourceHash: "hermetic-proof",
    roles: { firstmate: role, builder: role },
    out: join(root, "out"),
    userData,
  };
}
/**
 * The disposable Claude account's own folder, in the boxed HOME: the folder a stand-in crewmate's
 * client runs in, passed as the run's `crewFolder`.
 */
export function disposableClaudeFolder(root: string): string {
  return claudeAccountFolder(join(root, "home"), "disposable");
}
/**
 * The production Claude session on the boxed mock client, in a throwaway HOME reaching `port`,
 * opened in the folder the runner resolved for the role.
 */
export function boxedClaudeFactory(root: string, port: number) {
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  const stub = writeMockClaudeClient(home, {
    turns: { baseUrl: `http://127.0.0.1:${port}`, credential: "subscription" },
  });
  return async (role: AccountModel, _dir: string, clock: Ticker, folder?: string) => {
    if (folder === undefined) throw new Error("The runner names no folder for this Claude role");
    return claudeConnection(role, folder, clock, () =>
      evaluationClaudeEnv({
        HOME: home,
        CFFIXED_USER_HOME: home,
        PATH: process.env.PATH,
        INFINITARY_CLAUDE_CLI: stub,
      }),
    );
  };
}
/** A disposable profile whose two api-key accounts reach the local mock provider through Pi. */
export function disposablePiAccounts(opts: Options, port: number): void {
  vi.stubEnv("PI_OFFLINE", "1");
  const profile = opts.userData as string;
  mkdirSync(join(profile, "accounts"), { recursive: true });
  mkdirSync(join(profile, "auth"), { recursive: true });
  const models = JSON.parse(mockModelsJson(port));
  models.providers.openrouter = models.providers["fm-mock"];
  delete models.providers["fm-mock"];
  writeFileSync(join(profile, "auth", "models.json"), JSON.stringify(models));
  writeFileSync(
    join(profile, "accounts", "registry.json"),
    JSON.stringify({
      version: 1,
      pins: {},
      accounts: ["firstmate", "builder"].map((role) => ({
        id: role,
        providerId: "openrouter",
        kind: "api_key",
        label: `Disposable ${role}`,
        enabled: true,
        createdAt: 1,
      })),
    }),
  );
  opts.roles = accountModels(
    profile,
    { accountId: "firstmate", provider: "openrouter", model: "mock-1" },
    { accountId: "builder", provider: "openrouter", model: "mock-1" },
  );
}

type ScriptedCall = { name: string; args: Record<string, unknown> };
/** A chat-completions request's messages, a tool result's text joined whole. */
type ScriptedMessage = { role: string; text: string };

/**
 * A local chat-completions endpoint, in the stream shape the mock provider serves. Given one
 * call, its first reply calls that tool; given a script, each reply calls the tool the script
 * picks from the request's messages, as the command the seat is served where it holds no such
 * tool. Every other reply is plain text. A read, such as an account's own list of models, is
 * answered not found and is no request of the seat's.
 */
export async function scriptedEndpoint(
  script: ScriptedCall | ((messages: ScriptedMessage[]) => ScriptedCall | undefined),
) {
  let requests = 0;
  const server = createServer((req, res) => {
    if (req.method !== "POST") return void res.writeHead(404).end();
    const body: Buffer[] = [];
    req.on("data", (part: Buffer) => body.push(part));
    req.on("end", () => {
      const request = ++requests;
      const asked = JSON.parse(Buffer.concat(body).toString("utf8")) as {
        messages?: { role: string; content?: unknown }[];
        tools?: { function: { name: string } }[];
      };
      const messages = (asked.messages ?? []).map(({ role, content }) => ({
        role,
        text: Array.isArray(content)
          ? content.map((part: { text?: string }) => part.text ?? "").join("")
          : String(content ?? ""),
      }));
      const scripted =
        typeof script === "function" ? script(messages) : request === 1 ? script : undefined;
      const offered = (asked.tools ?? []).map((tool) => tool.function.name);
      const call = scripted && servedCall(scripted, offered);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const base = { id: `chatcmpl-${request}`, object: "chat.completion.chunk", model: "mock-1" };
      const chunk = (delta: unknown, finish: string | null = null) =>
        res.write(
          `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
        );
      chunk({ role: "assistant" });
      if (call)
        chunk({
          tool_calls: [
            {
              index: 0,
              id: `call_${request}`,
              type: "function",
              function: { name: call.name, arguments: JSON.stringify(call.args) },
            },
          ],
        });
      else chunk({ content: "Nothing more to do." });
      chunk({}, call ? "tool_calls" : "stop");
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as import("node:net").AddressInfo).port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
