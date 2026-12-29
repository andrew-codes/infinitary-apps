import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_MOVE_MANIFEST, type HomeMoveManifest } from "@shared/homeMove";
import type { StandbyOrderChannel, StandbyView } from "@shared/standby";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  destination,
  filesUnder,
  finished,
  move,
  oldHome,
} from "../../../tests/helpers/homeMoveHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AGY_OWN_TOKEN_FILE_NAMES } from "../antigravity/antigravityFolder";
import { STANDBY_COPY, STANDBY_DIR, StandbyKeeper } from "../standby/keeper";
import { StandbyStream } from "../standby/stream";
import { openDatabase } from "../storage/db";
import { hashFile } from "./record";

// A move runs real git at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

vi.setConfig({ testTimeout: 10_000 });

/**
 * docs/devices.md, "What stays": the Antigravity sign-in belongs to its
 * computer, through a whole move, a takeover and a copy that follows, while
 * the conversations beside it cross. Every sign-in here is a made-up line.
 */
describe("a whole move and a takeover", () => {
  it("carries an open task's Antigravity conversations and leaves its sign-in", async () => {
    const old = oldHome();
    const cli = join("crewmates", "task-1", "sessions", "antigravity", "antigravity-cli");
    mkdirSync(join(old.userData, cli), { recursive: true });
    for (const name of AGY_OWN_TOKEN_FILE_NAMES)
      writeFileSync(join(old.userData, cli, name), "made-up sign-in\n");
    writeFileSync(join(old.userData, cli, "c1.txt"), "the conversation\n");
    const moved = destination();
    let atTheStop: string[] = [];
    const { outgoing, progress } = move(old, moved, {
      quiesce: async () => {
        atTheStop = filesUnder(moved.homeData);
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(atTheStop.filter((file) => file.includes("/antigravity-cli/"))).toEqual([
      expect.stringMatching(/\/antigravity-cli\/c1\.txt$/),
    ]);
    expect(readdirSync(join(moved.homeData, cli))).toEqual(["c1.txt"]);
  });

  it("places no Antigravity sign-in a takeover's list names, whether or not the file is still there", async () => {
    const old = oldHome();
    const cli = "crewmates/task-1/sessions/antigravity/antigravity-cli";
    const [there, gone] = AGY_OWN_TOKEN_FILE_NAMES;
    const to = destination();
    const id = "5b1f0a52-6f0c-4f0e-9d7a-3c1f6a0f1b11";
    const files = to.incoming.filesOf(id);
    cpSync(old.userData, files, { recursive: true });
    mkdirSync(join(files, cli), { recursive: true });
    writeFileSync(join(files, cli, there), "made-up sign-in\n");
    writeFileSync(join(files, cli, "c1.txt"), "the conversation\n");
    const listed = filesUnder(files).map((file) => file.slice(2));
    const manifest: HomeMoveManifest = {
      version: 1,
      files: [
        ...(await Promise.all(
          listed.map(async (path) => ({
            path,
            size: statSync(join(files, path)).size,
            sha256: await hashFile(join(files, path)),
          })),
        )),
        { path: `${cli}/${gone}`, size: 16, sha256: "a".repeat(64) },
      ],
      projects: [],
      from: { userData: old.userData, homeDir: old.homeDir },
      name: "MacBook Pro",
    };
    writeFileSync(join(files, HOME_MOVE_MANIFEST), JSON.stringify(manifest));
    await to.incoming.takeOver({
      move: id,
      homeNumber: 2,
      manifestSha256: await hashFile(join(files, HOME_MOVE_MANIFEST)),
    });
    expect(to.started).toHaveLength(1);
    expect(readdirSync(join(to.homeData, cli))).toEqual(["c1.txt"]);
  });
});

describe("a copy that follows its home", () => {
  /** A home with one task's folder of the program, and a computer in sync with it. */
  async function following() {
    const userData = scratchDir("infinitary-own-sign-ins-home-");
    const db = openDatabase(userData);
    const cli = join("crewmates", "t1", "sessions", "antigravity", "antigravity-cli");
    mkdirSync(join(userData, cli), { recursive: true });
    const workDir = scratchDir("infinitary-own-sign-ins-copy-");
    const keeper = new StandbyKeeper({ workDir, log: () => {} });
    const orders: string[] = [];
    let views: StandbyView[] = [];
    const stream = new StandbyStream({
      userData,
      claudeDir: null,
      stagingDir: join(scratchDir("infinitary-own-sign-ins-staging-"), "standby-stream"),
      pagesDatabases: () => [{ path: "firstmate.db", connection: () => db }],
      ask: async (_deviceId, channel, args) => {
        // As over the connection: the order and its answer cross as JSON.
        const order = JSON.stringify(args);
        orders.push(order);
        return JSON.parse(
          JSON.stringify(await keeper.answer(channel as StandbyOrderChannel, JSON.parse(order))),
        );
      },
      inReach: () => true,
      speaksCopy: () => true,
      onReach: () => () => {},
      emit: (next) => {
        views = next;
      },
      log: () => {},
      watchApart: false,
    });
    onTestFinished(() => {
      stream.dispose();
      db.close();
    });
    stream.start();
    stream.name("one", true);
    await vi.waitFor(() => expect(views[0]?.state).toBe("in-sync"), { interval: 10 });
    return {
      stream,
      orders,
      here: join(userData, cli),
      there: join(workDir, STANDBY_DIR, STANDBY_COPY, cli),
    };
  }

  it.each([
    ["the watch", async () => {}],
    ["a look over the record", (stream: StandbyStream) => stream.rescan()],
  ] as const)("takes the conversation and no sign-in, through %s", async (_how, look) => {
    const { stream, orders, here, there } = await following();
    for (const name of AGY_OWN_TOKEN_FILE_NAMES)
      writeFileSync(join(here, name), "made-up sign-in\n");
    writeFileSync(join(here, "c1.txt"), "the conversation\n");
    await look(stream);
    await vi.waitFor(() => expect(existsSync(join(there, "c1.txt"))).toBe(true), { interval: 10 });
    await stream.settled();
    expect(orders.join("\n")).not.toContain(AGY_OWN_TOKEN_FILE_NAMES[0]);
    expect(readdirSync(there)).toEqual(["c1.txt"]);
  });
});
