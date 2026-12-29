import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { SetupClient } from "@shared/clientSetup";
import * as m from "@shared/i18n/messages.generated";
import { said } from "@shared/i18n/said";
import { checkClaudeClient } from "../claude/claudeCli";
import { checkCodexCli } from "../codex/codexCli";
import type { Computer, ComputerSignInsSide } from "../computers/computers";
import { contractChange } from "../connection/contractChanges";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import type { TaskService } from "../tasks/taskService";

const CLIENT_SETUP = contractChange("prompts-reach-you");
const exec = promisify(execFile);
type InstallerRun = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; windowsHide: boolean; timeout: number },
) => Promise<unknown>;
const vendor = { claude: "https://claude.ai/install", codex: "https://chatgpt.com/codex/install" };

const runUnattended: InstallerRun = (command, args, options) => {
  const done = exec(command, args, options);
  done.child.stdin?.end();
  return done;
};

export async function missingClients(): Promise<SetupClient[]> {
  const [claude, codex] = await Promise.all([checkClaudeClient(), checkCodexCli()]);
  const missing: SetupClient[] = [];
  if (claude.state === "missing") missing.push("claude");
  if (codex.state === "missing") missing.push("codex");
  return missing;
}

/** The order selects a vendor, never a URL, path or command. Fetch the entire installer before starting it. */
export async function runClientInstaller(
  client: SetupClient,
  run: InstallerRun = runUnattended,
  platform = hostPlatform(),
): Promise<void> {
  const windows = platform === "win32";
  const file = windows ? "install.ps1" : "install.sh";
  const cwd = await mkdtemp(join(tmpdir(), "infinitary-setup-"));
  // Codex also reads /dev/tty when Infinitary runs from a terminal, even with stdin closed.
  const env = hostEnv(client === "codex" ? { CODEX_NON_INTERACTIVE: "1" } : {});
  const options = { cwd, env, windowsHide: true, timeout: 5 * 60_000 };
  try {
    await run(
      windows ? "curl.exe" : "curl",
      [
        "-q",
        "--fail",
        "--silent",
        "--show-error",
        "--location",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--output",
        file,
        `${vendor[client]}.${windows ? "ps1" : "sh"}`,
      ],
      options,
    );
    if (windows)
      await run(
        "powershell.exe",
        // i18n-exempt: PowerShell switches for this process only, not interface text.
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file],
        options,
      );
    else await run(client === "claude" ? "bash" : "sh", [file], options);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

const installing = new Map<SetupClient, Promise<boolean>>();
type ClientCheck = (client: SetupClient) => Promise<{ state: string }>;
export function installClient(
  client: SetupClient,
  install: (client: SetupClient) => Promise<void> = runClientInstaller,
  check: ClientCheck = async (which) =>
    which === "claude" ? checkClaudeClient() : checkCodexCli(),
): Promise<boolean> {
  const busy = installing.get(client);
  if (busy) return busy;
  const done = (async () => {
    if ((await check(client)).state === "missing") await install(client);
    return (await check(client)).state === "ready";
  })()
    .catch(() => false)
    .finally(() => installing.delete(client));
  installing.set(client, done);
  return done;
}

const SETUP_PREFIX = "client-setup-";

function finishSetup(tasks: TaskService, id: string, ok: boolean): void {
  tasks.close(id, {
    actor: "host",
    status: ok ? "done" : "dropped",
    reason: ok ? "settled" : "failed",
    said: said(ok ? "accountsClientReady" : "accountsInstallFailed"),
  });
}

/** Only this home held the install reply, even when a work computer ran the command. */
export function closeInterruptedSetups(tasks: TaskService): void {
  for (const task of tasks.listActive()) {
    if (task.kind === "operation" && task.id.startsWith(SETUP_PREFIX))
      finishSetup(tasks, task.id, false);
  }
}

/** A setup operation needs no model account: the missing client may be the person's first. */
export function clientSetup(services: {
  tasks: TaskService;
  computerPort: {
    at: (
      id: string | null,
    ) => Pick<Computer, "supports"> & { signIns: Pick<ComputerSignInsSide, "clients"> };
  };
}) {
  const { tasks, computerPort } = services;
  const clientsAt = (device?: string) => {
    const computer = computerPort.at(device ?? null);
    return computer.supports(CLIENT_SETUP) ? computer.signIns.clients : undefined;
  };
  const running = new Map<string, Promise<boolean>>();
  return {
    missing: async (device?: string): Promise<SetupClient[]> => {
      return clientsAt(device)?.missing() ?? [];
    },
    install: (client: SetupClient, device?: string): Promise<boolean> => {
      const clients = clientsAt(device);
      if (!clients) return Promise.resolve(false);
      const key = JSON.stringify([client, device]);
      const existing = running.get(key);
      if (existing) return existing;
      const id = SETUP_PREFIX + randomUUID();
      const title = client === "claude" ? m.accountsInstallClaude() : m.accountsInstallCodex();
      tasks.create({
        id,
        kind: "operation",
        actor: "host",
        status: "active",
        activity: "running",
        repoId: null,
        prompt: "",
        title,
        deviceId: device ?? null,
      });
      const run = (async () => {
        let ok = false;
        try {
          ok = await clients.install(client);
        } catch {
          ok = false;
        }
        if (tasks.get(id)?.status === "active") finishSetup(tasks, id, ok);
        return ok;
      })().finally(() => running.delete(key));
      running.set(key, run);
      return run;
    },
  };
}
