import { describe, expect, it } from "vitest";
import { ComputerBehindError } from "../connection/contractChanges";
import { PlacedCopies } from "./placedCopies";

// Intent: several accounts on one code host (docs/forge.md, "Several
// accounts on one host"). A work computer's start names the project's own
// account, and a computer too old to take that name waits for its update
// rather than starting with whichever account it has.
describe("a placed start for a project with its own code-host account", () => {
  const WORK = "github.com+ad7a3515f6bf7c08";

  function copies(changes: string[], account: () => string | undefined = () => WORK) {
    const sent: unknown[] = [];
    const placed = new PlacedCopies({
      tasks: { get: () => ({ repoId: "repo-atlas" }) },
      devices: {
        version: () => ({ changes }),
        ask: async (_deviceId: string, channel: string, args: unknown) => {
          sent.push(args);
          return channel === "inf:working-copy:move-in"
            ? { outcome: "ready", dir: "/copies/t-atlas", branch: "fm/task-atlas" }
            : { dir: "/copies/t-atlas", branch: "fm/task-atlas", cloned: false };
        },
        takesCurrentWork: () => true,
      },
      paths: {},
      // A moved task's repository here; its first order goes before any read of it.
      homeRepo: async () => "/home/atlas",
      projectOrigin: () => "https://github.com/octo-work/atlas.git",
      projectAccount: (repoId: string) => (repoId === "repo-atlas" ? account() : undefined),
      projects: () => ["repo-atlas"],
      deviceName: () => "the other computer",
      projectName: () => "atlas",
      broadcastEvent: () => {},
      now: () => 1,
      log: () => {},
      closeThere: async () => {},
      copyRecordThere: async () => {},
    } as never);
    return { placed, sent };
  }

  it("names the project's account to a computer that lists the change", async () => {
    const { placed, sent } = copies(["forge-accounts"]);
    await placed.prepare("device-1", "t-atlas", "repo-atlas");
    expect(sent).toEqual([
      [
        expect.objectContaining({
          task: "t-atlas",
          project: { origin: "https://github.com/octo-work/atlas.git", account: WORK },
        }),
      ],
    ]);
  });

  it("asks an older computer to update and sends it nothing", async () => {
    const { placed, sent } = copies([]);
    const refused = await placed.prepare("device-1", "t-atlas", "repo-atlas").catch((e) => e);
    expect(refused).toBeInstanceOf(ComputerBehindError);
    expect(refused.message).toBe(
      "the other computer must be updated before it can work on a project that uses one of several accounts on its code host.",
    );
    expect(sent).toEqual([]);
  });

  it("needs the update no more once the project uses no named account", async () => {
    const setting = { account: WORK as string | undefined };
    const { placed } = copies([], () => setting.account);
    const refused = await placed.prepare("device-1", "t-atlas", "repo-atlas").catch((e) => e);
    expect(refused.stillRequired?.()).toBe(true);
    setting.account = undefined;
    expect(refused.stillRequired?.()).toBe(false);
  });

  it("sends no account and starts on an older computer when the project names none", async () => {
    const { placed, sent } = copies([], () => undefined);
    await placed.prepare("device-1", "t-atlas", "repo-atlas");
    expect(sent).toEqual([
      [expect.objectContaining({ project: { origin: "https://github.com/octo-work/atlas.git" } })],
    ]);
  });

  const moved = { repoId: "repo-atlas", head: "c".repeat(40), branch: "fm/task-atlas", pack: "p" };

  it("names the project's account on a moved task's order to a computer that lists the change", async () => {
    const { placed, sent } = copies(["forge-accounts"]);
    // The stand-in answers the order without asking for the work, so the move stops there.
    await expect(placed.moveIn("device-1", "t-atlas", "1", moved)).rejects.toThrow(
      "The moved work was not asked for.",
    );
    expect(sent).toEqual([
      [
        expect.objectContaining({
          task: "t-atlas",
          project: { origin: "https://github.com/octo-work/atlas.git", account: WORK },
        }),
      ],
    ]);
  });

  it("asks an older computer to update before a moved task goes there", async () => {
    const { placed, sent } = copies([]);
    const refused = await placed.moveIn("device-1", "t-atlas", "1", moved).catch((e) => e);
    expect(refused).toBeInstanceOf(ComputerBehindError);
    expect(sent).toEqual([]);
  });
});

// INF-18976's goal: a project's Runs in "works on the home and every computer that runs work", and
// "never falls back to a working copy", which an older computer would make without a word.
describe("a placed start for a task whose commands run in a container", () => {
  function copies(changes: string[], answer: object) {
    const sent: unknown[] = [];
    const placed = new PlacedCopies({
      tasks: { get: () => ({ repoId: "repo-atlas", runsIn: "podman" }) },
      devices: {
        version: () => ({ changes }),
        ask: async (_deviceId: string, _channel: string, args: unknown) => {
          sent.push(args);
          return answer;
        },
        takesCurrentWork: () => true,
      },
      paths: {},
      projectOrigin: () => "https://github.com/octo-work/atlas.git",
      projectAccount: () => undefined,
      homeRepo: async () => "/home/atlas",
      projects: () => ["repo-atlas"],
      projectName: () => "atlas",
      deviceName: () => "the other computer",
      broadcastEvent: () => {},
      now: () => 1,
      log: () => {},
    } as never);
    return { sent, start: () => placed.prepare("device-1", "t-atlas", "repo-atlas") };
  }
  const made = { dir: "/copies/t-atlas", branch: "fm/task-atlas", cloned: false };

  it("names the runtime to a computer that lists the change, and sends an older one nothing", async () => {
    const current = copies(["project-runs-in"], made);
    await current.start();
    expect(current.sent).toEqual([[expect.objectContaining({ runsIn: "podman" })]]);
    const older = copies([], made);
    await expect(older.start()).rejects.toThrow(ComputerBehindError);
    expect(older.sent).toEqual([]);
  });

  it("says which runtime the computer lacks, by the computer's name", async () => {
    const { start } = copies(["project-runs-in"], {
      refused: "preparation-failed",
      message: "Podman is not running here.",
      runtime: { runtime: "podman", state: "stopped" },
    });
    await expect(start()).rejects.toThrow(/Podman.*the other computer|the other computer.*Podman/);
  });
});
