import { randomBytes, timingSafeEqual } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AXI_ADDRESS_ENV, AXI_BASH_ENV, AXI_KEY_ENV, AXI_VERSION_ENV } from "../../src/core/axi/channel.ts";
import { ownTaskCommand } from "../../src/core/axi/names.ts";
import { AXI_KEY_HEADER } from "../../src/core/axi/protocol.ts";
import type { TaskShell } from "../../src/core/session/session.ts";

/**
 * Where an evaluated seat's own shell reaches the app (docs/account-evaluation.md, "The app's
 * tools as commands"): never the app that runs the evaluation, only its case's own isolated host.
 */

/**
 * The variables that tie a shell to a task of a running app, which a crewmate's shell carries
 * (`AxiChannel.grant`), under their Infinitary names and the older ones the launcher still reads.
 */
const TASK_CHANNEL_ENV = [
  AXI_ADDRESS_ENV,
  AXI_KEY_ENV,
  AXI_VERSION_ENV,
  AXI_BASH_ENV,
  "FM3000_AXI_ADDRESS",
  "FM3000_AXI_KEY",
  "FM3000_AXI_VERSION",
];

/**
 * Leave the task channel of the shell that started the evaluation, and the person's own door to
 * the app, for the length of a live run: every program the run starts, an evaluated model's own
 * shell among them, inherits this process's environment, so a task command it runs would
 * otherwise reach the real app as the crewmate that started the run, and the person's
 * `infinitary-axi` would reach it as the person. The launcher reads the door from the data folder
 * `INFINITARY_DATA` names, so it is pointed at a folder that never holds one. Returns what puts
 * the environment back.
 */
export function leaveTaskShell(out: string, env: NodeJS.ProcessEnv = process.env): () => void {
  const names = [...TASK_CHANNEL_ENV, "INFINITARY_DATA"];
  const kept = new Map(names.map((name) => [name, env[name]]));
  for (const name of TASK_CHANNEL_ENV) delete env[name];
  // A case's folder is named by its id, which never starts with a dot, so nothing writes here.
  env.INFINITARY_DATA = join(out, ".no-app");
  return () => {
    for (const [name, value] of kept)
      if (value === undefined) delete env[name];
      else env[name] = value;
  };
}

/** The app's own launchers, which the case's shell runs as a crewmate's shell runs them. */
export const AXI_BIN = fileURLToPath(new URL("../../resources/axi-bin", import.meta.url));

/** What one task command printed and its exit code, as the channel answers it. */
export type CaseCommand = (command: string, argv: string[], cwd: string) => Promise<{ exitCode: number; stdout: string }>;

/** A case's own task channel, open while its session runs. */
export type CaseChannel = { shell: TaskShell; close: () => Promise<void> };

/** The longest request a launcher sends, as the app's channel bounds it. */
const REQUEST_MAX = 1024 * 1024;

const refused = (message: string, code: string) => ({ exitCode: 1, stdout: `error: ${message}\ncode: ${code}\n` });

/**
 * Open a case's own task channel: a loopback address and a key file in the case's folder `dir`,
 * which the app's launchers in `AXI_BIN` reach as they reach the app's, each task command answered
 * by `run`. It checks a request as the app's channel does (`AxiChannel.handle`): a POST to `/run`
 * naming this address, with no origin, carrying this key.
 */
export async function openCaseChannel(dir: string, version: string, run: CaseCommand): Promise<CaseChannel> {
  const key = randomBytes(32).toString("hex");
  const keyFile = join(dir, "case-channel.key");
  writeFileSync(keyFile, `${AXI_KEY_HEADER}: ${key}\n`, { mode: 0o600, flag: "wx" });
  let address = "";
  const answered = async (request: IncomingMessage) => {
    const sent = request.headers[AXI_KEY_HEADER];
    if (
      request.method !== "POST" ||
      request.url !== "/run" ||
      request.headers.host !== address ||
      request.headers.origin !== undefined ||
      typeof sent !== "string" ||
      sent.length !== key.length ||
      !timingSafeEqual(Buffer.from(sent), Buffer.from(key))
    ) {
      request.resume();
      return refused("This is not a request a task command of this case makes.", "NO_CHANNEL");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > REQUEST_MAX) return refused("The command's arguments are too long.", "VALIDATION_ERROR");
      chunks.push(chunk);
    }
    const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
    try {
      return await run(ownTaskCommand(form.get("tool") ?? ""), form.getAll("arg"), form.get("cwd") ?? "");
    } catch (error) {
      return refused(error instanceof Error ? error.message : String(error), "FAILED");
    }
  };
  const server = createServer((request, response) => {
    void answered(request).then(({ exitCode, stdout }) => {
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end(`${exitCode}\n${stdout}`);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  address = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    shell: {
      env: { [AXI_ADDRESS_ENV]: address, [AXI_KEY_ENV]: keyFile, [AXI_VERSION_ENV]: version },
      path: [AXI_BIN],
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** The channel supplies its own variables, but Claude must find the workspace's shell wrapper before the app's launcher. */
export function withCaseShell(own: TaskShell | undefined, shell: TaskShell): TaskShell {
  return { env: { ...own?.env, ...shell.env }, path: [...(own?.path ?? []), ...shell.path] };
}
