import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DeviceView } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { SET_ASIDE_ORDER } from "@shared/setAside";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { giveToAnother, takeBack } from "../../../tests/helpers/anothersFolders";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { deleteTree } from "../workspace/workspaceService";
import { JOINING_FILE } from "./joinHere";
import { MOVED_AWAY_DIR } from "./record";
import { setAsideOnWork } from "./setAside";
import { homeSetAside } from "./setAsideHome";

/**
 * INF-17241's goal on every computer the first mate reaches, as AGENTS.md's
 * "Cover every setup" asks: the home lists what moves set aside on its own
 * computer and on each computer in reach that runs work, and Remove reaches
 * the one the person named (docs/devices.md, "What a move set aside"). The
 * computers answer with the code their work run answers with.
 */

const CHANGE = "set-aside-records";
const MOVE = "move-1";

function put(path: string, value: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

/** A computer's data folder holding what `MOVE` set aside there. */
function computer(name: string): { homeData: string; aside: string } {
  const homeData = join(realpathSync(scratchDir(`infinitary-set-aside-${name}-`)), "userData");
  const aside = join(homeData, MOVED_AWAY_DIR, MOVE);
  put(join(aside, "handed-over", "crewmates", "t1", "notes.md"), "notes");
  mkdirSync(join(homeData, "work"), { recursive: true });
  return { homeData, aside };
}

/** Every file left in a trash folder, below its removal's own folder and the part it renamed. */
const trashed = (trash: string): string[] =>
  readdirSync(trash, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(trash.length + 1))
    .map((path) => path.split("/").slice(2).join("/"));

type Answer = (args: unknown) => Promise<unknown>;
type Device = { id: string; name: string; changes: string[]; reached: boolean; answer: Answer };

const answering = (homeData: string): Answer =>
  setAsideOnWork({
    dataDir: join(homeData, "work"),
    homeKey: "home-key",
    deleteInBackground: deleteTree,
    log: () => {},
  });

function home(homeData: string, devices: Device[]) {
  const asked: string[] = [];
  const named = (id: string) => devices.find((device) => device.id === id);
  const control = homeSetAside({
    paths: { userData: homeData, worktreeTrashDir: join(homeData, "worktree-trash") },
    devices: {
      list: () =>
        devices.map(
          ({ id, name }) => ({ id, name, kind: "mac" }) as Pick<DeviceView, "id" | "kind" | "name">,
        ),
      takeOver: () => null,
    },
    homeName: () => "Studio",
    workDevices: {
      inReach: (id) => named(id)?.reached ?? false,
      version: (id) => ({ contract: "1.0", takesWork: true, changes: named(id)?.changes ?? [] }),
      ask: async (id, channel, args) => {
        asked.push(id);
        expect(channel).toBe(SET_ASIDE_ORDER);
        // As the link carries it: JSON both ways.
        const answer = await named(id)?.answer(JSON.parse(JSON.stringify(args)));
        return JSON.parse(JSON.stringify(answer));
      },
    },
    workspace: { deleteInBackground: deleteTree },
  });
  return { control, asked };
}

const places = (view: Awaited<ReturnType<ReturnType<typeof home>["control"]["view"]>>) =>
  view.map(({ computer: name, deviceId, move }) => [name, deviceId ?? null, move]);

afterEach(() => {
  vi.useRealTimers();
});

describe("what moves set aside, over every computer in reach", () => {
  it("lists the first mate's own and each computer that answers, and leaves out the rest", async () => {
    const own = computer("home");
    const mini = computer("mini");
    const never = () => new Promise<never>(() => {});
    const answer = answering(mini.homeData);
    let settled = () => {};
    const answered = new Promise<void>((resolve) => {
      settled = resolve;
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { control, asked } = home(own.homeData, [
      {
        id: "mini",
        name: "Mac mini",
        changes: [CHANGE],
        reached: true,
        answer: (args) => answer(args).finally(() => settled()),
      },
      { id: "away", name: "Laptop", changes: [CHANGE], reached: false, answer: never },
      { id: "older", name: "Old Mac", changes: [], reached: true, answer: never },
      { id: "silent", name: "Linux box", changes: [CHANGE], reached: true, answer: never },
      {
        id: "failing",
        name: "Windows PC",
        changes: [CHANGE],
        reached: true,
        answer: () => Promise.reject(new Error("the link closed")),
      },
    ]);

    const viewing = control.view();
    // The wait for the silent computer ends only once the other has answered, so
    // how long its real file reads take on a busy runner never decides the answer.
    await answered;
    await vi.runOnlyPendingTimersAsync();
    expect(places(await viewing)).toEqual([
      ["Studio", null, MOVE],
      ["Mac mini", "mini", MOVE],
    ]);
    expect(asked.sort()).toEqual(["failing", "mini", "silent"]);
  });

  it("removes the one named on its own computer, and answers what is left", async () => {
    const own = computer("home");
    const mini = computer("mini");
    const { control } = home(own.homeData, [
      {
        id: "mini",
        name: "Mac mini",
        changes: [CHANGE],
        reached: true,
        answer: answering(mini.homeData),
      },
    ]);

    expect(places(await control.remove({ deviceId: "mini", move: MOVE }))).toEqual([
      ["Studio", null, MOVE],
    ]);
    expect([existsSync(mini.aside), existsSync(own.aside)]).toEqual([false, true]);

    expect(await control.remove({ move: MOVE })).toEqual([]);
    expect(existsSync(own.aside)).toBe(false);
  });

  it("carries a computer's refusal back, with its folder untouched", async () => {
    const own = computer("home");
    const mini = computer("mini");
    // A join there that is not settled, whose undo reads the folder.
    put(
      join(mini.homeData, JOINING_FILE),
      JSON.stringify({ id: MOVE, deviceId: "service-device", paused: false }),
    );
    const { control } = home(own.homeData, [
      {
        id: "mini",
        name: "Mac mini",
        changes: [CHANGE],
        reached: true,
        answer: answering(mini.homeData),
      },
    ]);

    await expect(control.remove({ deviceId: "mini", move: MOVE })).rejects.toThrow(
      m.settingsGeneralSetAsideNeededError(),
    );
    expect(existsSync(join(mini.aside, "handed-over", "crewmates", "t1", "notes.md"))).toBe(true);
    expect((await control.view()).map(({ computer: name, needed }) => [name, needed])).toEqual([
      ["Studio", false],
      ["Mac mini", true],
    ]);
  });

  // INF-19672: a folder in an old copy that this account cannot delete, as a container's root
  // leaves one, stayed in the trash while Remove said the copy was removed. Rule: Remove deletes
  // the rest, then says which computer could not delete what and why, as Remove of kept files does.
  it("deletes the rest and says what stayed and why, on the first mate's computer and another", async () => {
    const own = computer("home");
    const mini = computer("mini");
    const { control } = home(own.homeData, [
      {
        id: "mini",
        name: "Mac mini",
        changes: [CHANGE],
        reached: true,
        answer: answering(mini.homeData),
      },
    ]);
    for (const { aside } of [own, mini]) {
      put(join(aside, "handed-over", "mod", "cache", "go.sum"), "h1:");
      giveToAnother(join(aside, "handed-over", "mod", "cache"));
    }
    onTestFinished(() => takeBack(own.homeData, mini.homeData));

    const said = async (folder: { deviceId?: string; move: string }) =>
      control.remove(folder).then(
        () => "",
        (caught: Error) => caught.message,
      );
    const fromMini = await said({ deviceId: "mini", move: MOVE });
    const fromOwn = await said({ move: MOVE });

    expect(fromMini).toMatch(/^Mac mini could not delete some of the files: .*cache/);
    expect(fromOwn).toMatch(/^Studio could not delete some of the files: .*cache/);
    for (const { homeData, aside } of [own, mini]) {
      expect(existsSync(aside)).toBe(false);
      const trash = join(homeData, homeData === own.homeData ? "" : "work", "worktree-trash");
      expect(trashed(trash)).toEqual(["handed-over/mod/cache/go.sum"]);
    }
  });
});
