import { type AddressInfo, createServer, connect as netConnect, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { HostChildSpawner } from "../host";
import { forkChildProcess } from "../sql/forkChildProcess";
import {
  type ConnectionGuardHandle,
  type GuardRefusal,
  startConnectionGuard,
} from "./connectionGuard";
import { LocalDials } from "./localDials";

/**
 * Outside request #881: a crewmate that stopped every process on its dev
 * server's port also stopped the app, whose guard held the page's connection
 * there. The guard now asks a helper process for that connection; these run
 * the real helper, forked as it stands, against real servers on loopback.
 */

const ENTRY = fileURLToPath(new URL("./localDialProcess.ts", import.meta.url));
const open: (() => void)[] = [];
afterEach(() => {
  for (const close of open.splice(0).reverse()) close();
});

/** The real helper, with each one started kept so a test can stop it as a port stop does. */
function helpers(): { spawner: HostChildSpawner; pids: number[]; ended: Promise<void>[] } {
  const real = forkChildProcess(ENTRY);
  const pids: number[] = [];
  const ended: Promise<void>[] = [];
  return {
    pids,
    ended,
    spawner: {
      spawn: () => {
        const child = real.spawn();
        pids.push(child.pid as number);
        ended.push(new Promise((resolve) => child.onExit(() => resolve())));
        return child;
      },
    },
  };
}

async function server(serve: (socket: Socket) => void): Promise<{ port: number }> {
  const listener = createServer({ allowHalfOpen: true }, (socket) => {
    socket.on("error", () => {});
    open.push(() => socket.destroy());
    serve(socket);
  });
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  open.push(() => listener.close());
  return { port: (listener.address() as AddressInfo).port };
}

/** Opens a tunnel as the browser does; `first` is the guard's answer line. */
async function tunnel(guard: ConnectionGuardHandle, target: string) {
  const socket = netConnect({ host: guard.host, port: guard.port });
  open.push(() => socket.destroy());
  socket.on("error", () => {});
  const signIn = Buffer.from(`${guard.username}:${guard.password}`).toString("base64");
  socket.write(`CONNECT ${target} HTTP/1.1\r\nProxy-Authorization: Basic ${signIn}\r\n\r\n`);
  const next = () =>
    new Promise<string>((resolve) => {
      socket.once("data", (data) => resolve(data.toString()));
      socket.once("close", () => resolve("closed"));
    });
  return { socket, next, first: (await next()).split("\r\n")[0] };
}

describe("a guard's connections to this computer's own servers", () => {
  it("are held by a helper: ending it leaves the guard serving, refusing as before, and carrying again", async () => {
    let live = 0;
    const { port } = await server((socket) => {
      live += 1;
      socket.on("close", () => {
        live -= 1;
      });
      socket.on("data", (data) => socket.write(`echo ${data}`));
      socket.on("end", () => socket.end());
    });
    const { spawner, pids, ended } = helpers();
    const refused: GuardRefusal[] = [];
    const guard = await startConnectionGuard({
      onRefused: (refusal) => refused.push(refusal),
      local: (host, asked) => host === "127.0.0.1" && asked === port,
      localDialProcess: spawner,
    });
    open.push(guard.close);

    const page = await tunnel(guard, `127.0.0.1:${port}`);
    expect(page.first).toBe("HTTP/1.1 200 Connection Established");
    page.socket.write("one");
    expect(await page.next()).toBe("echo one");
    expect(live).toBe(1);

    // The port stop reaches the helper: the server loses its one connection,
    // so nothing else held it.
    expect(pids).toHaveLength(1);
    process.kill(pids[0] as number, "SIGTERM");
    expect(await page.next()).toBe("closed");
    await expect.poll(() => live).toBe(0);

    // The same guard, at the same address, refuses a server its browser never
    // opened, and carries the one it did.
    const other = await tunnel(guard, `127.0.0.1:${port === 9 ? 10 : 9}`);
    expect(other.first).toBe("HTTP/1.1 403 Forbidden");
    expect(refused.map(({ kind }) => kind)).toEqual(["private"]);
    const again = await tunnel(guard, `127.0.0.1:${port}`);
    expect(again.first).toBe("HTTP/1.1 200 Connection Established");
    again.socket.write("two");
    expect(await again.next()).toBe("echo two");
    expect(pids).toHaveLength(2);

    guard.close();
    await Promise.all(ended);
  });

  it("carry at once when the dial comes before the helper's end is heard", async () => {
    const { port } = await server((socket) => socket.end("served"));
    const { spawner, pids } = helpers();
    const dials = new LocalDials(spawner, 10_000);
    open.push(() => dials.close());
    expect(await dials.dial("127.0.0.1", port)).toBeDefined();
    process.kill(pids[0] as number, "SIGKILL");
    // Nothing is awaited between the stop and the dial.
    const socket = await dials.dial("127.0.0.1", port);
    expect(await new Promise((resolve) => socket?.once("data", (data) => resolve(`${data}`)))).toBe(
      "served",
    );
    expect(pids).toHaveLength(2);
  });

  it("answer nothing when no server listens, and keep the helper", async () => {
    const gone = await server(() => {});
    open.pop()?.();
    const { port } = await server((socket) => socket.end("served"));
    const { spawner, pids } = helpers();
    const dials = new LocalDials(spawner, 10_000);
    open.push(() => dials.close());
    expect(await dials.dial("127.0.0.1", gone.port)).toBeUndefined();
    expect(await dials.dial("127.0.0.1", port)).toBeDefined();
    expect(pids).toHaveLength(1);
  });

  // The rule (docs/task-browser.md, "Where a page may go"): a server's
  // answer reaches the page whole, unchanged and in order, and so does what
  // the page sends when the server finishes last. A page whose server finishes
  // first sends nothing here: what it still sends then is not carried.
  it("carry a server's whole answer whichever side finishes first, and all a page sends when it finishes first", async () => {
    // A fixed seed (mulberry32), so every run tries the same cases.
    let state = 881;
    const random = (below: number): number => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % below;
    };
    // Each chunk is a slice of one random pool, from an offset of its own.
    const pool = Buffer.alloc(4_000_000);
    for (let at = 0; at < pool.length; at += 4) pool.writeUInt32LE(random(2 ** 32), at);
    const chunks = (): Buffer[] =>
      Array.from({ length: random(6) }, () => {
        const from = random(750_000);
        const length = [0, 1, 1_000, 70_000, random(250_000)][random(5)] ?? 0;
        return pool.subarray(from, from + length);
      });
    type Case = { sent: Buffer[]; answered: Buffer[]; serverFirst: boolean; readsAfterMs: number };
    let current: Case = { sent: [], answered: [], serverFirst: false, readsAfterMs: 0 };
    let heard: Promise<Buffer> = Promise.resolve(Buffer.alloc(0));
    // The end is heard from the start: an empty answer's comes before a late
    // reader reads.
    const all = (socket: Socket, readsAfterMs: number): Promise<Buffer> =>
      new Promise((resolve) => {
        const got: Buffer[] = [];
        socket.on("end", () => resolve(Buffer.concat(got)));
        setTimeout(() => socket.on("data", (data) => got.push(data)), readsAfterMs);
      });
    const { port } = await server((socket) => {
      const { answered, serverFirst } = current;
      heard = all(socket, 0);
      for (const chunk of answered) socket.write(chunk);
      if (serverFirst) socket.end();
      else void heard.then(() => socket.end());
    });
    const { spawner } = helpers();
    const dials = new LocalDials(spawner, 10_000);
    open.push(() => dials.close());
    for (let index = 0; index < 200; index += 1) {
      // A page that reads a large answer late leaves its end waiting in the
      // helper after the server closed. How much the system itself holds
      // varies by run, so the sizes span it.
      const large = random(2) === 1;
      current = {
        sent: chunks(),
        answered: large ? [pool.subarray(0, 250_000 + random(3_750_000))] : chunks(),
        serverFirst: !large && random(2) === 1,
        readsAfterMs: large ? 20 : ([0, 5, 20][random(3)] ?? 0),
      };
      const socket = await dials.dial("127.0.0.1", port);
      if (!socket) throw new Error(`case ${index} did not connect`);
      if (!current.serverFirst) {
        for (const chunk of current.sent) socket.write(chunk);
        socket.end();
      }
      const back = all(socket, current.readsAfterMs);
      expect((await back).equals(Buffer.concat(current.answered)), `case ${index} back`).toBe(true);
      if (!current.serverFirst) {
        const there = Buffer.concat(current.sent);
        expect((await heard).equals(there), `case ${index} there`).toBe(true);
      }
      socket.destroy();
    }
  }, 30_000);
});
