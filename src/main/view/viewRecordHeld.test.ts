import { dialHome } from "@core/devices/dial";
import { JoinedHome } from "@core/devices/joinedHome";
import type { UpdateChecker } from "@core/update/updateChecker";
import type { DeviceGrant } from "@shared/devices";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { home as homeAt } from "../../../tests/helpers/connectionHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ViewBackend } from "./viewBackend";

/**
 * The record a window keeps of the computer it controls, on a Windows PC
 * (docs/windows.md, "Joining another computer"). Windows refuses to replace
 * a file another program holds open: its rename answers access denied, which
 * Node names EPERM, and a program may open a file the moment it appears. The
 * window kept a welcome's changed addresses and then the home's name in two
 * writes, so the second could be refused; and a refused address was never
 * told again, so the next start dialed the old one first. Here every system
 * refuses the same way: from the moment a rename puts a `home.json` in place,
 * it is held open until the test lets it go.
 */
const holder = vi.hoisted(() => ({ holding: false, held: new Set<string>() }));

vi.mock("node:fs", async (load) => {
  const actual = await load<typeof import("node:fs")>();
  const renameSync: typeof actual.renameSync = (from, to) => {
    const path = String(to);
    if (holder.held.has(path))
      throw Object.assign(
        new Error(`EPERM: operation not permitted, rename '${String(from)}' -> '${path}'`),
        { code: "EPERM", syscall: "rename", path: String(from), dest: path },
      );
    actual.renameSync(from, to);
    if (holder.holding && /[\\/]home\.json$/.test(path)) holder.held.add(path);
  };
  return { ...actual, renameSync };
});

/** From now on, each `home.json` put in place is held open, as another program may. */
function holdAsItAppears(): void {
  holder.holding = true;
}

/** The other program lets every record it holds go, and holds no more. */
function letGo(): void {
  holder.holding = false;
  holder.held.clear();
}

const views: ViewBackend[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.dispose();
  letGo();
  vi.restoreAllMocks();
});

const notUsed = (action: keyof UpdateChecker) => () => {
  throw new Error(`The update checker's ${action} is not used by this test.`);
};
const unusedUpdates: UpdateChecker = {
  getStatus: notUsed("getStatus"),
  checkNow: notUsed("checkNow"),
  setChannel: notUsed("setChannel"),
  openReleasePage: notUsed("openReleasePage"),
  install: notUsed("install"),
  later: notUsed("later"),
};

/** Where the window reached its home when it joined, and where the home answers now. */
const EARLIER_AT = "192.168.1.20:47623";
const ANSWERED_AT = "192.168.1.30:47623";

describe("the window's record of the computer it controls, held open by another program from the moment it appears", () => {
  it("keeps the address the home answered at and the home's name, heard in one welcome, in one write", async () => {
    const at = await homeAt({ name: () => "MacBook Pro" });
    const joined = await joinedEarlier(at);
    holdAsItAppears();
    const { connected } = windowFor(at.at, joined, []);
    await expect.poll(() => connected.mock.calls.length, { timeout: 4_000 }).toBe(1);
    expect(joined.read()).toMatchObject({ name: "MacBook Pro", grant: { at: ANSWERED_AT } });
  });

  it("keeps what a refused welcome said when the home next answers", async () => {
    const at = await homeAt({ name: () => "MacBook Pro" });
    // Held from the moment the earlier record is put in place, and still held.
    holdAsItAppears();
    const joined = await joinedEarlier(at);
    const kept = joined.read();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sockets: WebSocket[] = [];
    const { view, connected } = windowFor(at.at, joined, sockets);
    await expect.poll(() => connected.mock.calls.length, { timeout: 4_000 }).toBe(1);
    expect(view.thisMac()).toMatchObject({ role: "view", contact: "in-reach" });
    expect(joined.read()).toEqual(kept);
    expect(warned).toHaveBeenCalledWith(expect.stringContaining("EPERM"));

    letGo();
    sockets.at(-1)?.terminate();
    await expect.poll(() => connected.mock.calls.length, { timeout: 4_000 }).toBe(2);
    expect(joined.read()).toMatchObject({ name: "MacBook Pro", grant: { at: ANSWERED_AT } });
  });
});

/**
 * The record a window kept when it joined `at`: the grant, at the address the
 * home answered at then, before the home said its name.
 */
async function joinedEarlier(at: Awaited<ReturnType<typeof homeAt>>): Promise<JoinedHome> {
  const grant: DeviceGrant = await at.join("view", "MacBook Air");
  const joined = new JoinedHome(scratchDir("infinitary-view-held-"));
  joined.join({ ...grant, at: EARLIER_AT }, 1_000);
  return joined;
}

/**
 * The window of the computer `joined` keeps, whose home answers at
 * `ANSWERED_AT` from now on: really at `there`, on this computer. Each socket
 * it opens goes in `sockets`; `connected` is told at each welcome.
 */
function windowFor(there: string, joined: JoinedHome, sockets: WebSocket[]) {
  const record = joined.read();
  if (!record) throw new Error("the window has no record to start from");
  const connected = vi.fn();
  const view = new ViewBackend({
    joined,
    record,
    onListed: connected,
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    dial: async (grant, reached) => {
      const socket = await dialHome({ ...grant, at: there, also: [] });
      reached(ANSWERED_AT);
      sockets.push(socket);
      return socket;
    },
  });
  views.push(view);
  return { view, connected };
}
