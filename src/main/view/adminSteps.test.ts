import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { asAView } from "@core/askedFromAView";
import * as hostKey from "@core/devices/hostKey";
import { preferHostKey } from "@core/devices/hostTrust";
import type { runSsh } from "@core/devices/ssh";
import { renderWake } from "@core/orchestrator/wakes";
import { HomeAdminSteps } from "@core/terminalStep/homeAdminSteps";
import { TerminalSteps } from "@core/terminalStep/terminalSteps";
import type { AdminOffer, AdminRequest, AdminSource } from "@shared/adminStep";
import {
  type DeviceView,
  deviceKindSchema,
  deviceSystemSchema,
  type ThisMac,
} from "@shared/devices";
import { REMOTE_LOGIN_TIME_LIMIT_MS } from "@shared/remoteLogin";
import { type CaptainAction, captainActionResult } from "@shared/requiredActions";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AdminConnection, readAdminStep, runAdminStep } from "./adminSteps";

// docs/required-actions.md, “Running from another computer”: a paired window
// confirms the step, not a general remote shell or a password for the command.
const key = preferHostKey([
  {
    type: "ssh-ed25519",
    publicKey: "AAAAC3NzaC1lZDI1NTE5AAAAIK0e7+7n5s0Q3m3v7wq1s9k1o3Yd0V5lqS0nq8o0k0aQ",
  },
])!;
const source = {
  kind: "terminal",
  task: "server-upkeep",
  card: "card-upkeep",
  generation: 2,
} as const;
const command = "sudo /usr/bin/id -u";
const program = { program: "ssh", args: [] };
const run = vi.hoisted(() => vi.fn<typeof runSsh>());
vi.mock("@core/devices/ssh", async (original) => ({
  ...(await original<typeof import("@core/devices/ssh")>()),
  runSsh: run,
}));

afterEach(() => {
  run.mockReset();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function pair(saved?: CaptainAction) {
  const app = { platform: "linux" };
  const device: Pick<DeviceView, "kind" | "system" | "onThisMac" | "id"> = {
    kind: "view",
    system: "macos",
    id: "laptop",
  };
  const mac: Extract<ThisMac, { role: "view" }> = {
    role: "view",
    deviceId: device.id,
    contact: "in-reach",
    joinedAt: 1,
    heardAt: 2,
    caughtUp: 0,
    readOnly: null,
    adminSteps: true,
    address: "studio.local",
    name: "Studio",
  };
  const terminal = { command, on: ["this-mac"] };
  const action: CaptainAction = saved ?? {
    generation: 2,
    presentedGeneration: 2,
    state: "deferred",
    cardId: source.card,
    activatedAt: 1,
    requirements: [
      {
        source: "check",
        offer: "offer",
        action: {
          id: "access",
          title: "Check administrator access",
          target: "Studio",
          consequence: "The check needs administrator access.",
          instructions: ["Check the account running this step."],
          prerequisites: [],
          criterion: "The command prints 0.",
          completion: { kind: "terminal" },
          terminal,
        },
      },
    ],
  };
  const state = { showing: true, ready: true, linger: true, allowed: false };
  const messages: string[] = [];
  const wakes: string[] = [];
  const completed: string[] = [];
  const terminalSteps = new TerminalSteps({
    task: (id) => (id === source.task ? { key: "INF-7", status: "open", action } : undefined),
    ready: () => state.ready,
    complete: (id, _generation, receipt) => {
      action.ran = receipt;
      action.state = "confirmed";
      state.ready = false;
      completed.push(id);
      return true;
    },
    opened: (_id, run) => {
      if (run) action.opened = run;
      else delete action.opened;
    },
    say: (_id, text) => messages.push(text),
    offerAgain: () => {},
    tell: (wake) => {
      wakes.push(renderWake(wake));
    },
    computers: () => [{ id: "this-mac", name: "Studio", opens: true }],
    inFrontOf: () => false,
    open: () => {
      throw new Error("A remote press must not open a terminal.");
    },
  });
  if (saved?.opened) terminalSteps.lost(source.task);
  const needsLinger = vi.fn(async () => state.linger);
  const readPasswordFree = vi.fn(async () => state.allowed);
  const home = new HomeAdminSteps({
    host: { app, needsLinger },
    standIns: { user: "sam", ownSshPort: 49282 },
    devices: () => [device, { ...device, id: "second" }],
    showing: (id) => state.showing && id === source.card,
    terminalSteps,
    fileEvents: { remote: () => undefined },
    updateChecker: { readPasswordFree },
  });
  const requests: AdminRequest[] = [];
  const ask = (request: AdminRequest, view = "laptop") => {
    requests.push(request);
    return asAView(() => home.ask(request), { view });
  };
  const connection: AdminConnection = { current: () => mac, ask };
  const read = async (what: AdminSource = source): Promise<AdminOffer> => {
    const offer = await readAdminStep(connection, what);
    if (!offer) throw new Error("Missing administrator command");
    return structuredClone(offer);
  };
  return {
    app,
    device,
    mac,
    state,
    action,
    terminal,
    messages,
    wakes,
    terminalSteps,
    needsLinger,
    readPasswordFree,
    completed,
    ask,
    requests,
    connection,
    read,
  };
}

describe("the window's administrator step", () => {
  it("checks every pairing kind and system, including a phone, the same computer and a withdrawn control", async () => {
    vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    const f = pair();
    for (const system of deviceSystemSchema.options)
      for (const kind of deviceKindSchema.options)
        for (const local of [false, true]) {
          Object.assign(f.device, { system, kind, onThisMac: local });
          const can = !local && kind !== "work" && system !== "android" && system !== "ios";
          expect((await f.ask({ kind: "read", source })).kind).toBe(can ? "read" : "changed");
        }
  });

  it("allows one receipt on the presenting computer and completes only its current terminal step on zero", async () => {
    vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    for (const exit of [null, ...Array.from({ length: 256 }, (_, code) => code)])
      for (const replaced of [false, true])
        for (const manual of [false, true]) {
          const f = pair();
          if (manual)
            f.action.requirements[0]!.action.completion = {
              kind: "manual",
              label: "I ran it myself",
            };
          const { step } = await f.read();
          const start = { kind: "start", step } as const;
          const [grant, race] = await Promise.all([f.ask(start), f.ask(start, "second")]);
          if (grant.kind !== "started") throw new Error("Current step could not start");
          expect(race.kind).toBe("changed");
          const finish = { kind: "finish", runId: grant.runId, exit } as const;
          expect((await f.ask(finish, "second")).kind).toBe("changed");
          expect((await f.ask({ ...finish, runId: randomUUID() })).kind).toBe("changed");
          expect(f.completed).toEqual([]);
          if (replaced) f.action.generation++;
          expect((await f.ask(finish)).kind).toBe("finished");
          expect((await f.ask(finish)).kind).toBe("changed");
          expect(f.completed).toEqual(exit === 0 && !replaced && !manual ? [source.task] : []);
          expect(f.action.opened).toBeUndefined();
        }
  });

  // OpenSSH counts the three connections of each key scan against the
  // first mate's loopback, even when different cards or windows asked.
  it("shares a successful key read across concurrent reviews, rechecks and grants on one first mate only", async () => {
    vi.useFakeTimers();
    const probe = vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    const f = pair();
    const [{ step }] = await Promise.all([
      f.read(),
      f.read({ kind: "updates" }),
      f.read({ kind: "linger" }),
    ]);
    for (const exit of [17, 0]) {
      expect((await f.read()).step).toEqual(step);
      const grant = await f.ask({ kind: "start", step }, "second");
      if (grant.kind !== "started") throw new Error("Missing run");
      await f.ask({ kind: "finish", runId: grant.runId, exit }, "second");
    }
    expect(probe).toHaveBeenCalledTimes(1);
    const other = pair();
    probe.mockResolvedValueOnce({ refusal: "remote-login-off" });
    expect(await other.ask({ kind: "start", step })).toEqual({ kind: "changed" });
    expect((await other.read()).step.key).toEqual(key);
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it("refuses every changed step, folder, computer, server key, wait and card before granting a run", async () => {
    vi.useFakeTimers();
    const probe = vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    const f = pair();
    const { step } = await f.read();
    for (const other of [
      { ...step, user: "another" },
      { ...step, platform: "darwin" as const },
      { ...step, key: null },
      { ...step, terminal: { command: "sudo id", on: ["this-mac"] } },
      { ...step, terminal: { ...step.terminal, folder: "/tmp" } },
      { ...step, terminal: { ...step.terminal, on: ["second"] } },
      { ...step, source: { ...source, generation: 1 } },
      { ...step, source: { ...source, card: "card-earlier" } },
    ])
      expect((await f.ask({ kind: "start", step: other })).kind).toBe("changed");
    await vi.advanceTimersByTimeAsync(30_000);
    probe.mockResolvedValueOnce({ refusal: "remote-login-off" });
    expect((await f.ask({ kind: "start", step })).kind).toBe("changed");
    for (const ready of [false, true])
      for (const showing of [false, true])
        for (const named of [false, true]) {
          Object.assign(f.state, { ready, showing });
          f.terminal.on = [named ? "this-mac" : "second"];
          const answer = await f.ask({ kind: "start", step });
          expect(answer.kind).toBe(ready && showing && named ? "started" : "changed");
          if (answer.kind === "started")
            await f.ask({ kind: "finish", runId: answer.runId, exit: null });
        }
  });

  it("keeps manual steps for missing SSH or Windows, and rechecks both Linux permissions at the press", async () => {
    const probe = vi
      .spyOn(hostKey, "readOwnHostKey")
      .mockResolvedValue({ refusal: "remote-login-off" });
    const f = pair();
    expect((await f.read()).step.key).toBeNull();
    f.app.platform = "win32";
    probe.mockResolvedValue(key);
    expect((await f.read()).step).toMatchObject({ platform: "win32", key: null });
    expect(await readAdminStep(f.connection, { kind: "linger" })).toBeNull();
    f.app.platform = "linux";
    const boot = await f.read({ kind: "linger" });
    const updates = await f.read({ kind: "updates" });
    expect(boot.step.terminal.command).toBe("sudo loginctl enable-linger sam");
    expect(updates.step.terminal.command).toBe(
      "sudo /opt/infinitary/resources/updater/infinitary-allow-updates on",
    );
    f.state.linger = false;
    f.state.allowed = true;
    for (const offer of [boot, updates])
      expect((await f.ask({ kind: "start", step: offer.step })).kind).toBe("changed");
  });

  it("refuses a step whose owner can no longer verify it, without reporting an uncertain run", async () => {
    vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    const f = pair();
    for (const kind of ["linger", "updates"] as const) {
      const { step } = await f.read({ kind });
      const read = kind === "linger" ? f.needsLinger : f.readPasswordFree;
      read.mockRejectedValueOnce(new Error("Permission reading unavailable"));
      expect(await f.ask({ kind: "start", step })).toEqual({ kind: "changed" });
    }
    const { step } = await f.read();
    vi.spyOn(f.terminalSteps, "remote").mockImplementationOnce(() => {
      throw new Error("Retired step");
    });
    expect(await f.ask({ kind: "start", step })).toEqual({ kind: "changed" });
    expect(f.action.opened).toBeUndefined();
  });

  it("names SSH in the busy refusal, thread, failure wake and completed record", async () => {
    vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    const f = pair();
    const { step } = await f.read();
    for (const exit of [17, 0]) {
      const grant = await f.ask({ kind: "start", step });
      if (grant.kind !== "started") throw new Error("Missing run");
      expect(f.action.opened?.ssh).toBe(true);
      const press = JSON.stringify({
        task: source.task,
        generation: source.generation,
        on: step.terminal.on,
      });
      expect(f.terminalSteps.check(press, source.task)).toMatchObject({
        refused: "words",
        words: "This step is already running over SSH on Studio.",
      });
      await f.ask({ kind: "finish", runId: grant.runId, exit });
      expect(f.messages.at(-1)).toBe(`It ran over SSH on Studio and exited with status ${exit}.`);
    }
    expect(captainActionResult(f.action)).toBe("Ran over SSH");
    expect(f.wakes).toHaveLength(1);
    expect(f.wakes[0]).toContain("Run command over SSH");
    expect(f.wakes[0]).toContain("status 17. SSH output is not returned.");
    expect(f.wakes[0]).not.toMatch(/printed nothing|Run in Terminal/);
  });

  // Replay the receipt model's success and wrong-owner traces, plus the
  // interleavings where the original grant can no longer finish its step.
  it("keeps a late receipt from completing a manual confirmation or a new run after timeout or restart", async () => {
    vi.useFakeTimers();
    vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    for (const interruption of ["none", "manual", "timeout", "restart"]) {
      let f = pair();
      const { step } = await f.read();
      const start = { kind: "start", step } as const;
      const first = await f.ask(start);
      if (first.kind !== "started") throw new Error("Missing first grant");
      const late = { kind: "finish", runId: first.runId, exit: 0 } as const;
      expect((await f.ask(late, "second")).kind).toBe("changed");
      if (interruption === "none") {
        await f.ask(late);
        expect(f.completed).toEqual([source.task]);
        continue;
      }
      if (interruption === "manual") {
        f.action.state = "confirmed";
        delete f.action.opened;
        f.state.ready = false;
        await f.ask(late);
        expect(captainActionResult(f.action)).toBe("Confirmed by you");
        expect(f.completed).toEqual([]);
        continue;
      }
      if (interruption === "restart") f = pair(structuredClone(f.action));
      else await vi.advanceTimersByTimeAsync(REMOTE_LOGIN_TIME_LIMIT_MS + 30_000);
      const second = await f.ask(start, "second");
      if (second.kind !== "started") throw new Error("Missing new grant");
      expect((await f.ask(late)).kind).toBe("changed");
      expect(f.completed).toEqual([]);
      expect(f.action.opened?.runId).toBe(second.runId);
      await f.ask({ ...late, runId: second.runId }, "second");
      expect(f.completed).toEqual([source.task]);
    }
  });

  it("checks the selected target before SSH and clears input even on an early refusal", async () => {
    vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    run.mockRejectedValue(new Error("Unexpected connection"));
    for (const change of [
      { deviceId: "second" },
      { name: "Other" },
      { address: "elsewhere.local" },
      { contact: "lost" },
      { readOnly: "older-there" },
      { controlOff: true },
      { adminSteps: undefined },
    ]) {
      const f = pair();
      const offer = await f.read();
      Object.assign(f.mac, change);
      const bytes = Buffer.from(randomUUID());
      expect(await runAdminStep(f.connection, program, offer, bytes)).toBe("changed");
      expect(bytes.every((byte) => byte === 0)).toBe(true);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("bounds the wait for sudo and distinguishes an unsupported prompt from a stalled SSH sign-in", async () => {
    vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    for (const signedIn of [false, true]) {
      const f = pair();
      const bytes = Buffer.from(randomUUID());
      const sink = new Writable({ write: (_chunk, _encoding, done) => done() });
      const write = vi.spyOn(sink, "write");
      const activity = Object.assign(() => {}, { end: vi.fn() });
      run.mockImplementationOnce(async (options) => {
        const line = options.command?.at(-1) ?? "";
        const marker = /verifying:([a-f0-9-]+)/.exec(line)?.[1];
        const end = options.stdin?.(sink, activity);
        if (signedIn && marker) {
          options.onLine?.(`verifying:${marker}`, activity);
          options.onStderr?.(`[sudo: password:${marker}] Verification code: `);
        }
        sink.destroy();
        await end;
        return { code: null, stopped: "inactive", stdout: "", stderr: "" };
      });
      const result = await runAdminStep(f.connection, program, await f.read(), bytes);
      expect(result).toBe(signedIn ? "password" : "unreachable");
      expect(write).not.toHaveBeenCalled();
      expect(activity.end).not.toHaveBeenCalled();
      expect(f.requests.every((request) => request.kind === "read")).toBe(true);
      expect(bytes.every((byte) => byte === 0)).toBe(true);
    }
    for (const [options] of run.mock.calls) expect(options.idleTimeoutMs).toBe(30_000);
  });

  it("delivers only one password to the session prompt, then only the current command's permit, and erases both byte buffers", async () => {
    vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
    for (const event of [
      "sudo-rs",
      "sudo-rs-split",
      "closed",
      "rejected",
      "changed",
      "switch",
      "grant-lost",
      "success",
      "failure",
      "lost",
    ]) {
      const f = pair();
      const offer = await f.read();
      const value = randomUUID();
      const bytes = Buffer.from(value);
      const writes: string[] = [];
      const held: Buffer[] = [];
      const sink = new Writable({
        write(chunk: Buffer, _encoding, cb) {
          writes.push(chunk.toString());
          held.push(chunk);
          cb();
        },
      });
      const activity = Object.assign(() => {}, { end: vi.fn() });
      let marker: string | undefined;
      run.mockImplementationOnce(async (options) => {
        const line = options.command?.at(-1) ?? "";
        marker = /ready:([a-f0-9-]+)/.exec(line)?.[1];
        const path = options.options
          ?.find((word) => word.startsWith("UserKnownHostsFile="))
          ?.split('"')[1];
        if (!marker || !path || !options.stdin) throw new Error("Missing SSH handshake");
        expect(readFileSync(path, "utf8")).toContain(key.publicKey);
        expect(options.address).toBe("sam@studio.local");
        expect(line).toContain(command);
        expect(JSON.stringify(options)).not.toContain(value);
        const end = options.stdin(sink, activity);
        options.onStderr?.("Password:");
        expect(writes).toEqual([]);
        const answer = { code: 1, stdout: "", stderr: "" };
        if (event === "closed") {
          sink.destroy();
          await end;
          return { ...answer, code: 255 };
        }
        const token = `password:${marker}`;
        // Ubuntu 26.04's sudo-rs keeps PAM's question after the custom prompt.
        const prompt = event.startsWith("sudo-rs") ? `[sudo: ${token}] Password: ` : token;
        if (event !== "sudo-rs") {
          for (let i = 1; i < prompt.length; i++) {
            options.onStderr?.(prompt.slice(0, i));
            expect(writes).toHaveLength(0);
          }
        }
        options.onStderr?.(prompt);
        if (!writes.length) {
          sink.destroy();
          await end;
          return { ...answer, code: null, stopped: "inactive" };
        }
        if (event === "rejected") {
          options.onStderr?.(`${prompt}\nSorry, try again.\n${prompt}`);
          await end;
          return answer;
        }
        if (event === "changed") f.action.generation++;
        if (event === "switch") f.mac.address = "elsewhere.local";
        options.onLine?.(`ready:${marker}`, activity);
        await end;
        options.onStderr?.(prompt);
        options.onLine?.(`running:${marker}`, activity);
        return { ...answer, code: event === "lost" ? 255 : event === "failure" ? 1 : 0 };
      });
      if (event === "grant-lost") {
        f.connection.ask = async (request) => {
          if (request.kind === "start") throw new Error("Lost grant reply");
          return f.ask(request);
        };
        await expect(runAdminStep(f.connection, program, offer, bytes)).rejects.toThrow(
          "Lost grant reply",
        );
        expect(writes).toEqual([`${value}\n`]);
        expect(bytes.every((byte) => byte === 0)).toBe(true);
        expect(f.completed).toEqual([]);
        continue;
      }
      const result = await runAdminStep(f.connection, program, offer, bytes);
      expect(result).toBe(
        {
          closed: "unreachable",
          rejected: "password",
          changed: "changed",
          switch: "changed",
          success: "done",
          "sudo-rs": "done",
          "sudo-rs-split": "done",
          failure: "failed",
          lost: "unknown",
        }[event],
      );
      const success = event === "success" || event.startsWith("sudo-rs");
      const permit = success || ["failure", "lost"].includes(event);
      expect(writes).toEqual(
        event === "closed" ? [] : [`${value}\n`, ...(permit ? [`run:${marker}\n`] : [])],
      );
      expect(
        [bytes, ...held.slice(0, 1)].every((buffer) => buffer.every((byte) => byte === 0)),
      ).toBe(true);
      expect(JSON.stringify([f.requests, f.messages])).not.toContain(value);
      expect(f.completed).toEqual(success ? [source.task] : []);
      expect(activity.end).toHaveBeenCalledTimes(["closed", "rejected"].includes(event) ? 0 : 1);
    }
  });
});
