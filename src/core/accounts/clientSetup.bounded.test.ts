import { existsSync } from "node:fs";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { expect, it } from "vitest";
import { DeviceSignIns } from "../devices/deviceSignIns";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  clientSetup,
  closeInterruptedSetups,
  installClient,
  runClientInstaller,
} from "./clientSetup";

// docs/subscriptions-tab.md: an Install click may only start that client's own user installer, then check it again.
it("runs a single fixed installer only for a missing client and confirms its result", async () => {
  for (const client of ["claude", "codex"] as const)
    for (const platform of ["darwin", "linux", "win32"] as const)
      for (const state of ["present", "installed", "missing", "download failed"]) {
        const windows = platform === "win32";
        const file = windows ? "install.ps1" : "install.sh";
        const prefix = client === "claude" ? "https://claude.ai/" : "https://chatgpt.com/codex/";
        const commands: string[][] = [];
        const folders = new Set<string>();
        let nonInteractive: string | undefined;
        const run = () =>
          runClientInstaller(
            client,
            async (program, args, { cwd, env }) => {
              folders.add(cwd);
              if (program === "sh") nonInteractive = env.CODEX_NON_INTERACTIVE;
              commands.push([program, ...args]);
              if (state === "download failed") throw new Error("Could not download the installer");
            },
            platform,
          );
        const check = async () =>
          state === "present" || (state === "installed" && commands.length === 2)
            ? { state: "ready" }
            : { state: "missing" as const };
        const first = installClient(client, run, check);
        const second = installClient(client, run, check);
        expect(second).toBe(first);
        expect(await first).toBe(state === "present" || state === "installed");
        if (state === "present") {
          expect(commands).toEqual([]);
          continue;
        }
        expect(commands[0]?.[0]).toBe(windows ? "curl.exe" : "curl");
        expect(commands[0]?.at(-1)).toBe(prefix + file);
        expect(commands).toHaveLength(state === "download failed" ? 1 : 2);
        if (commands.length === 2) {
          expect(commands[1]?.[0]).toBe(
            windows ? "powershell.exe" : client === "claude" ? "bash" : "sh",
          );
          expect(commands[1]?.at(-1)).toBe(file);
          // Codex can read the controlling terminal even without stdin (docs/run.md).
          if (client === "codex" && !windows) expect(nonInteractive).toBe("1");
        }
        expect(folders.size).toBe(1);
        for (const folder of folders) expect(existsSync(folder)).toBe(false);
      }
});

// A restarted home cannot resume an installer, even if the command ran elsewhere (docs/subscriptions-tab.md).
it("drops only active setup operations on restart, with a translatable failure", () => {
  const db = openInMemoryDatabase();
  try {
    const before = new TaskService({ db, strict: true });
    const dropped: string[] = [];
    const kept: string[] = [];
    for (const deviceId of [undefined, "studio"])
      for (const kind of ["operation", "work"] as const)
        for (const setup of [false, true]) {
          const id = `${setup ? "client-setup" : "project-setup"}-${kind}-${deviceId ?? "home"}`;
          seedTask(before, {
            id,
            kind,
            title: setup ? "Install Codex CLI" : "Set up a project",
            status: "running",
            // Boot requeues work with no recorded session before installer recovery runs.
            ...(kind === "work" ? { sessionFile: `${id}.jsonl` } : {}),
            ...(deviceId ? { deviceId } : {}),
          });
          (kind === "operation" && setup ? dropped : kept).push(id);
        }
    const after = new TaskService({ db, strict: true });
    closeInterruptedSetups(after);
    for (const id of dropped) {
      expect(after.get(id)).toMatchObject({ status: "dropped", closedReason: "failed" });
      expect(after.timeline(id).at(-1)?.data?.said).toEqual({ m: "accountsInstallFailed" });
    }
    expect(
      after
        .listActive()
        .map((task) => task.id)
        .sort(),
    ).toEqual(kept.sort());
  } finally {
    db.close();
  }
});

// docs/subscriptions-tab.md: a missing client is installed on the named computer, with a task and a fresh reading.
it("records one operation and refreshes the target group without forwarding a command", async () => {
  const db = openInMemoryDatabase();
  const calls: unknown[][] = [];
  const signIns = new DeviceSignIns({
    devices: () => [{ id: "studio", kind: "work", name: "Studio", pairedAt: 1 }],
    work: {
      inReach: () => true,
      onWorkDevice: () => () => {},
      version: () => ({
        takesWork: true,
        contract: PROTOCOL_VERSION,
        changes: ["prompts-reach-you"],
      }),
      ask: async (...args) => {
        calls.push(args);
        return args[1] === "inf:sign-ins:list"
          ? { providers: [], accounts: [], quota: null }
          : true;
      },
    },
    emit: () => {},
    broadcastEvent: () => {},
  });
  try {
    const tasks = new TaskService({ db, strict: true });
    const setup = clientSetup({
      tasks,
      computerPort: {
        at: (device) => ({
          supports: (change) => change === "prompts-reach-you" && device === "studio",
          signIns: { clients: signIns.clients(device ?? "") },
        }),
      },
    });
    expect(await setup.install("codex", "older")).toBe(false);
    expect(tasks.list()).toEqual([]);
    const first = setup.install("codex", "studio");
    expect(tasks.list()).toMatchObject([
      { kind: "operation", deviceId: "studio", status: "active" },
    ]);
    expect(setup.install("codex", "studio")).toBe(first);
    expect(await first).toBe(true);
    expect(tasks.list()).toMatchObject([{ kind: "operation", deviceId: "studio", status: "done" }]);
    expect(calls).toEqual([
      ["studio", "inf:sign-ins:install-client", ["codex"]],
      ["studio", "inf:sign-ins:list", []],
    ]);
  } finally {
    signIns.dispose();
    db.close();
  }
});
