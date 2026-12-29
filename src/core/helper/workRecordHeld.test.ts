import { join } from "node:path";
import type { DeviceGrant } from "@shared/devices";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import {
  ANOTHER_USER,
  closeWhenTestEnds,
  home as homeAt,
  standInCore,
} from "../../../tests/helpers/connectionHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { startConnection } from "../connection/connection";
import { dialHome } from "../devices/dial";
import { createKeyIdentity } from "../devices/identity";
import { JoinedHome } from "../devices/joinedHome";
import { adoptWindowGrant } from "./fromWindow";
import { type HelperIO, joinHome, keepHeard } from "./join";
import { lockFolder } from "./lock";
import { type HelperRun, startHelper } from "./run";
import { helperWords } from "./words";
import { setUpWork } from "./workSetup";

/**
 * The work folder's record on a Windows PC (docs/windows.md, "Joining
 * another computer"). Windows refuses to replace a file another program
 * holds open: its rename answers access denied, which Node names EPERM. A
 * program may open a file the moment it appears, and the installed Windows
 * check saw exactly that. The window put `home.json` in place with the grant,
 * and its second write, of the home's name, was refused, leaving the record
 * nameless and the work never set up. Here every system refuses the same way:
 * from the moment a rename puts a `home.json` in place, it is held open until
 * the test lets it go, the order that check met.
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

const runs: HelperRun[] = [];
afterEach(() => {
  for (const run of runs.splice(0)) run.stop();
  letGo();
});

const home = createKeyIdentity("The home").pin;

function grantFor(deviceId: string): DeviceGrant {
  const own = createKeyIdentity("Firstmate device");
  return {
    at: "192.168.1.20:47623",
    homeKey: home,
    deviceId,
    kind: "mac",
    key: own.key,
    cert: own.cert,
  };
}

describe("the work folder's record, held open by another program from the moment it appears", () => {
  it("keeps the window's grant with the home's name in the one write that puts it in place, and sets the work up", async () => {
    const dataDir = join(scratchDir("infinitary-held-record-"), "work");
    const grant = grantFor("pc");
    // A background whose run takes the work folder, as a real one does.
    const background = vi.fn(async () => {
      lockFolder(dataDir);
      return "running" as const;
    });
    holdAsItAppears();
    const found = await setUpWork({
      dataDir,
      grant,
      name: "MacBook Pro",
      joinedAt: 1_000,
      background,
    });
    expect(found).toEqual({ state: "running" });
    expect(new JoinedHome(dataDir).read()).toMatchObject({ grant, name: "MacBook Pro" });
    expect(background).toHaveBeenCalledWith({ launcher: null, app: null });
  });

  it("adopts the window's grant with its name in one write, for a join by a command", () => {
    const userData = scratchDir("infinitary-held-adopt-");
    const dataDir = join(userData, "work");
    const grant = grantFor("pc");
    const window = new JoinedHome(join(userData, "joined"));
    window.join(grant, 1_000);
    window.name("MacBook Pro");
    holdAsItAppears();
    expect(adoptWindowGrant(dataDir, home)).toBe(true);
    expect(new JoinedHome(dataDir).read()).toMatchObject({ grant, name: "MacBook Pro" });
  });

  it("keeps the home's name and where this computer runs, heard in one welcome, in one write", () => {
    const dataDir = join(scratchDir("infinitary-held-heard-"), "work");
    const grant = grantFor("pc");
    const joinedHome = new JoinedHome(dataDir);
    joinedHome.join(grant, 1_000);
    // Held from the hearing's write on: the record it replaces was in place
    // before anything held it, as a record from an earlier join is.
    holdAsItAppears();
    const heard = { name: "MacBook Pro", onHomeMac: false };
    expect(keepHeard(joinedHome, grant, heard)).toEqual({ ...grant, onHomeMac: false });
    expect(new JoinedHome(dataDir).read()).toMatchObject({
      grant: { deviceId: "pc", onHomeMac: false },
      name: "MacBook Pro",
    });
  });

  it("keeps the address a run's home answers at, its name and where this computer runs, heard in one welcome, in one write", async () => {
    const at = await homeAt({ name: () => "MacBook Pro" });
    const dataDir = join(scratchDir("infinitary-held-run-"), "work");
    const grant = await keptEarlier(at, dataDir);
    holdAsItAppears();
    const { run, said } = runFor(dataDir, at.at, []);
    await expect.poll(() => run.state().contact).toBe("in-reach");
    expect(new JoinedHome(dataDir).read()).toMatchObject({
      name: "MacBook Pro",
      grant: {
        at: ANSWERED_AT,
        onHomeMac: at.pairing.onThisMac(grant.deviceId),
      },
    });
    expect(said).toEqual(helperWords.inReach(AWAY, "MacBook Pro"));
  });

  it("says why a run could not save what a welcome said, stays in reach, and saves it when the home next answers", async () => {
    const at = await homeAt({ name: () => "MacBook Pro" });
    const dataDir = join(scratchDir("infinitary-held-run-unsaved-"), "work");
    // Held from the moment the earlier record is put in place, and still held.
    holdAsItAppears();
    const grant = await keptEarlier(at, dataDir);
    const kept = new JoinedHome(dataDir).read();
    const sockets: WebSocket[] = [];
    const { run, said } = runFor(dataDir, at.at, sockets);
    await expect.poll(() => run.state().contact).toBe("in-reach");
    expect(said).toEqual([
      helperWords.welcomeNotSaved(AWAY, "MacBook Pro", "")[0],
      expect.stringMatching(/^EPERM: operation not permitted, rename .*home\.json'$/),
      ...helperWords.inReach(AWAY, "MacBook Pro"),
    ]);
    expect(new JoinedHome(dataDir).read()).toEqual(kept);

    letGo();
    sockets.at(-1)?.terminate();
    await expect.poll(() => new JoinedHome(dataDir).read()?.name).toBe("MacBook Pro");
    expect(new JoinedHome(dataDir).read()?.grant).toMatchObject({
      at: ANSWERED_AT,
      onHomeMac: at.pairing.onThisMac(grant.deviceId),
    });
  });

  it("puts a command's fresh join in place once, with the grant and what the home's welcome said, and sets the work up", async () => {
    const at = await homeAt({ name: () => "MacBook Pro" });
    const link = await linkFrom(at);
    const dataDir = join(scratchDir("infinitary-held-join-"), "work");
    const background = vi.fn(async () => {
      lockFolder(dataDir);
      return "running" as const;
    });
    holdAsItAppears();
    const outcome = await joinHome({ ...command(link, dataDir), background });
    expect(outcome).toMatchObject({ ok: true, name: "MacBook Pro", background: "running" });
    expect(new JoinedHome(dataDir).read()).toMatchObject({
      name: "MacBook Pro",
      grant: { deviceId: at.pairing.list()[0]?.id, onHomeMac: true },
    });
    expect(background).toHaveBeenCalledOnce();
  });

  it("keeps the address a command finds its home at again with what that dial heard, in one write", async () => {
    let name = "MacBook Pro";
    const at = await homeAt({ name: () => name });
    const dataDir = join(scratchDir("infinitary-held-again-"), "work");
    expect(await joinHome(command(await linkFrom(at), dataDir))).toMatchObject({ ok: true });
    const { deviceId } = new JoinedHome(dataDir).read()?.grant ?? {};
    // The home's computer is renamed and answers at another address.
    name = "Studio";
    const there = await moveHome(at, () => name);
    holdAsItAppears();
    expect(await joinHome(command(there.link, dataDir))).toMatchObject({
      ok: true,
      again: true,
      name: "Studio",
    });
    expect(new JoinedHome(dataDir).read()).toMatchObject({
      name: "Studio",
      grant: { deviceId, at: there.at },
    });
  });

  it("says why a found home's new address could not be saved, and starts the paused run again", async () => {
    let name = "MacBook Pro";
    const at = await homeAt({ name: () => name });
    const dataDir = join(scratchDir("infinitary-held-unsaved-"), "work");
    const link = await linkFrom(at);
    // Held from the moment the join put it in place, and still held.
    holdAsItAppears();
    expect(await joinHome(command(link, dataDir))).toMatchObject({ ok: true });
    const kept = new JoinedHome(dataDir).read();
    name = "Studio";
    const there = await moveHome(at, () => name);
    const resume = vi.fn(async () => {});
    const said: string[] = [];
    const outcome = await joinHome({
      ...command(there.link, dataDir, (lines) => said.push(...lines)),
      pauseBackground: async () => resume,
    });
    expect(outcome).toEqual({ ok: false, reason: "not-saved" });
    expect(said).toEqual([
      helperWords.notSaved({ thisMac: true, host: "127.0.0.1" }, "")[0],
      expect.stringMatching(/^EPERM: operation not permitted, rename .*home\.json'$/),
    ]);
    expect(resume).toHaveBeenCalledOnce();
    expect(new JoinedHome(dataDir).read()).toEqual(kept);
  });
});

/** Where an earlier run reached its home, on another computer, and where the home answers now. */
const EARLIER_AT = "192.168.1.20:47623";
const ANSWERED_AT = "192.168.1.30:47623";
/** That home, as the run names it before it says its name. */
const AWAY = { thisMac: false, host: "192.168.1.20" };

/**
 * The record an earlier run kept for a computer that runs work for `at`:
 * the grant, at the address the home answered at then, before the home said
 * its name or where this computer runs.
 */
async function keptEarlier(
  at: Awaited<ReturnType<typeof homeAt>>,
  dataDir: string,
): Promise<DeviceGrant> {
  const { onHomeMac: _unsaid, ...grant } = await at.join("work");
  new JoinedHome(dataDir).join({ ...grant, at: EARLIER_AT }, 1_000);
  return grant;
}

/**
 * The run of the work in `dataDir`, whose home answers at `ANSWERED_AT`
 * from now on: really at `there`, on this Mac. Each socket it opens goes in
 * `sockets`.
 */
function runFor(dataDir: string, there: string, sockets: WebSocket[]) {
  const said: string[] = [];
  const started = startHelper({
    dataDir,
    say: (lines) => said.push(...lines),
    retryMs: [20],
    interfaces: () => ({}),
    dial: async (grant, reached) => {
      const socket = await dialHome({ ...grant, at: there, also: [] });
      reached(ANSWERED_AT);
      sockets.push(socket);
      return socket;
    },
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  return { run: started.run, said };
}

/** A command's join of `link`, by a person who types yes. */
function command(link: string, dataDir: string, say: HelperIO["say"] = () => {}) {
  return {
    text: link,
    dataDir,
    io: { say, ask: async () => "yes" },
    device: { name: "Windows PC", user: ANOTHER_USER },
    timeoutMs: 2_000,
  };
}

/** A link for a computer that runs work, once the home listens for it. */
async function linkFrom(at: Awaited<ReturnType<typeof homeAt>>): Promise<string> {
  const link = at.link("work");
  await at.connection.settled();
  return link;
}

/** The home answers at another port from now on, with the same key, as after its address changed, and its link from there. */
async function moveHome(at: Awaited<ReturnType<typeof homeAt>>, name: () => string) {
  await at.connection.close();
  const port = await claimedPort();
  const connection = startConnection({ ...standInCore(), name, devices: at.pairing, port });
  closeWhenTestEnds(connection);
  const there = `127.0.0.1:${port}`;
  const { link } = at.pairing.invite({ kind: "work", at: there });
  await connection.settled();
  return { at: there, link };
}
