import { FEEDBACK_COMMAND } from "@shared/feedback";
import { SHARE_COMMAND } from "@shared/listingShare";
import { INBOX_COMMAND, INFINITARY_COMMAND } from "../integrations/commandWords";
import { type AppToolOp, appToolAxi } from "./appToolCommands";
import { isAppToolCommand } from "./appToolRegistry";
import { browserAxi } from "./browserCommands";
import { captainAxi, withRenamedNotice } from "./captainCommands";
import { runTaskAxiCli, type TaskAxiCli } from "./cli";
import { type FeedbackOp, feedbackAxi } from "./feedbackCommands";
import { type FilesOp, filesAxi } from "./fileCommands";
import { integrationsAxi } from "./integrationCommands";
import { type LoadOp, loadAxi } from "./loadCommands";
import type {
  AxiCallMessage,
  AxiDoneMessage,
  AxiParentMessage,
  AxiRunMessage,
  BrowserOp,
  CaptainOp,
  InboxOp,
  IntegrationOp,
} from "./protocol";
import { type SecretsOp, secretsAxi } from "./secretsCommands";
import { type ShareOp, shareAxi } from "./shareCommands";
import { type StopsOp, stopsAxi } from "./stopCommands";

/**
 * Runs `infinitary-<tool>-axi` commands one after another in a thread of the
 * command process (docs/axi-commands.md, "The command process"). A command
 * reaches its task only through `call`, which the app answers for the task
 * whose key the command came with.
 */

type Port = {
  send: (message: AxiCallMessage | AxiDoneMessage) => void;
  listen: (listener: (message: AxiParentMessage) => void) => void;
};

type Connection = {
  call: (
    command: string,
    op:
      | BrowserOp
      | IntegrationOp
      | InboxOp
      | CaptainOp
      | SecretsOp
      | LoadOp
      | FilesOp
      | StopsOp
      | FeedbackOp
      | ShareOp
      | AppToolOp,
    input: unknown,
  ) => Promise<never>;
};

const TOOLS: Record<
  string,
  (version: string, connect: () => Promise<Connection>, cwd: string) => TaskAxiCli<Connection>
> = {
  "infinitary-browser-axi": browserAxi as never,
  "infinitary-integrations-axi": integrationsAxi as never,
  "infinitary-secrets-axi": secretsAxi as never,
  [INFINITARY_COMMAND]: captainAxi as never,
  // The old name, until the captain retires it: the same command, with a notice.
  [INBOX_COMMAND]: captainAxi as never,
  "infinitary-load-axi": loadAxi as never,
  "infinitary-files-axi": filesAxi as never,
  "infinitary-stops-axi": stopsAxi as never,
  [FEEDBACK_COMMAND]: feedbackAxi as never,
  [SHARE_COMMAND]: shareAxi as never,
};

/** One command to its end: `call` asks the app for it, and what it prints and its exit code come back. */
async function answer(
  message: AxiRunMessage,
  call: Connection["call"],
): Promise<{ stdout: string; exitCode: number }> {
  let stdout = "";
  const capture = {
    write: (chunk: string) => {
      stdout += chunk;
      return true;
    },
  };
  // The SDK names the command by the path the shell ran it from.
  process.argv[1] = message.bin;
  process.exitCode = 0;
  const make = Object.hasOwn(TOOLS, message.tool) ? TOOLS[message.tool] : undefined;
  const isBridged = !make && isAppToolCommand(message.tool);
  if (!make && !isBridged)
    return {
      stdout: `error: ${message.tool} is not a command this app runs\ncode: UNKNOWN_TOOL\n`,
      exitCode: 1,
    };
  const connect = async (): Promise<Connection> => ({ call });
  try {
    const tool = make
      ? make(message.version, connect, message.cwd)
      : (appToolAxi(
          message.tool,
          message.toolSpecs ?? [],
          message.version,
          connect as never,
          message.cwd,
        ) as unknown as TaskAxiCli<Connection>);
    await runTaskAxiCli(tool, message.argv, capture);
  } catch (error) {
    stdout += `error: ${error instanceof Error ? error.message : String(error)}\ncode: UNKNOWN\n`;
    process.exitCode = 1;
  }
  if (message.tool === INBOX_COMMAND) stdout = withRenamedNotice(stdout, message.argv);
  const code = Number(process.exitCode ?? 0);
  return { stdout, exitCode: Number.isInteger(code) ? code : 1 };
}

export function runCommands(port: Port): void {
  const waiting = new Map<number, (reply: never) => void>();
  let calls = 0;
  port.listen((message) => {
    if (message.type === "result") {
      const resolve = waiting.get(message.id);
      waiting.delete(message.id);
      resolve?.(message.reply as never);
      return;
    }
    waiting.clear();
    const { run } = message;
    const call: Connection["call"] = (command, op, input) =>
      new Promise<never>((resolve) => {
        calls += 1;
        waiting.set(calls, resolve);
        port.send({ type: "call", run, id: calls, command, op, input });
      });
    void answer(message, call).then((outcome) => port.send({ type: "done", run, ...outcome }));
  });
}
