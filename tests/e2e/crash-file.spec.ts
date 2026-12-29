import { copyFileSync, existsSync, readdirSync, readFileSync, utimesSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { expect, test } from "@playwright/test";
import { CRASH_FILES_KEPT, crashNotes, FINISHED_FOLDERS } from "../../src/main/crashFiles";
import { connectClient } from "../helpers/connectionClient";
import { type LaunchedApp, launchApp } from "./launch";
import { MAC_ONLY_TAG } from "./tags";

/**
 * The crash file (INF-17473's ask: "when Infinitary's background process
 * crashes, keep a crash file only on that computer that names the channel of
 * the answer being made"; docs/crash-file.md). The app itself runs out of
 * memory, on its main thread while it answers a paired window, and on a
 * worker thread, where 14 earlier crashes ended (INF-17458).
 *
 * Promised result: one file each, holding the answer's channel only while one
 * was made, the main heap's figures and none of the answer's words; the
 * newest few stay. Data: the healthcheck answer of a real paired window.
 * Prerequisites: a built app. Shared resources: none.
 */

/** A heap small enough to fill in a second, over the few hundred MB the app starts with. */
const SMALL_HEAP = "--js-flags=--max-old-space-size=700";
const CHANNEL = "inf:app:healthcheck";

const crashFolder = (userDataDir: string) => join(userDataDir, "Crashpad");
const crashFiles = (userDataDir: string) =>
  FINISHED_FOLDERS.map((name) => join(crashFolder(userDataDir), name))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => readdirSync(dir).map((name) => join(dir, name)))
    .filter((path) => path.endsWith(".dmp"));

async function onlyCrashFile(app: LaunchedApp): Promise<{ path: string; notes: Notes }> {
  await expect.poll(() => crashFiles(app.userDataDir), { timeout: 60_000 }).toHaveLength(1);
  const [path = ""] = crashFiles(app.userDataDir);
  const notes = crashNotes(readFileSync(path));
  if (!notes) throw new Error("the crash file could not be read");
  return { path, notes };
}
type Notes = Record<string, string>;

/** The app's own notes in a crash file, less Electron's and Chromium's. */
const ownNotes = (notes: Notes) =>
  Object.keys(notes)
    .filter((name) => name === "answering" || name.startsWith("main-heap-"))
    .sort();

test("the main thread running out of memory while it answers leaves a file naming the answer", async () => {
  test.setTimeout(180_000);
  const app = await launchApp({ args: [SMALL_HEAP] });
  try {
    const { link } = await app.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const air = await connectClient(
      await claimLink(link, {
        kind: "mac",
        window: true,
        user: { name: userInfo().username, uid: process.getuid?.() ?? userInfo().uid },
        name: "MacBook Air",
      }),
    );
    const { version } = await air.invoke(CHANNEL, []);
    // The heap fills inside the write of this one answer, as a large answer's own text fills it.
    // A home writes an answer a field at a time (`jsonPieces`), so its version is written alone.
    await app.app.evaluate((_electron, told) => {
      const write = JSON.stringify;
      JSON.stringify = ((value: unknown, ...rest: []) => {
        if (value === told) {
          const kept: object[] = [];
          for (let i = 0; ; i++) kept.push({ i, text: `entry ${i}` });
        }
        return write(value, ...rest);
      }) as typeof JSON.stringify;
    }, version);
    air.invoke(CHANNEL, []).catch(() => {});

    const { path, notes } = await onlyCrashFile(app);
    expect(notes).toMatchObject({ process_type: "browser", answering: CHANNEL });
    expect(ownNotes(notes)).toEqual([
      "answering",
      "main-heap-read-at",
      "main-heap-total",
      "main-heap-used",
    ]);
    // Electron's own figures, read as the heap ran out, past the heap the app began the answer with.
    expect(Number(notes["electron.v8-oom.heap.total"])).toBeGreaterThan(
      Number(notes["main-heap-total"]),
    );
    expect(Number(notes["main-heap-used"])).toBeGreaterThan(10_000_000);

    await test.step("only the newest few of the app's own stay", async () => {
      const folder = join(path, "..");
      const newest: string[] = [];
      for (let age = 0; age < CRASH_FILES_KEPT + 3; age++) {
        const copy = join(folder, `0000000${age}-0000-0000-0000-000000000000.dmp`);
        copyFileSync(path, copy);
        // The real one is the oldest, so it goes too.
        const at = Date.now() / 1000 + 1_000 - age;
        utimesSync(copy, at, at);
        if (age < CRASH_FILES_KEPT) newest.push(basename(copy));
      }
      const again = await launchApp({ userDataDir: app.userDataDir });
      try {
        await expect
          .poll(() =>
            crashFiles(app.userDataDir)
              .map((file) => basename(file))
              .sort(),
          )
          .toEqual(newest);
      } finally {
        await again.close();
      }
    });
  } finally {
    await app.close();
  }
});

test("a worker thread running out of memory leaves a file with the main heap's figures and no answer", async () => {
  test.setTimeout(180_000);
  const app = await launchApp();
  try {
    // One allocation far past the worker's limit, so Node cannot end the worker first and the app falls.
    await app.app.evaluate(() => {
      const { Worker } = process.getBuiltinModule("node:worker_threads");
      new Worker("new Array(3e7).fill(1.5).map((n) => ({ n }))", {
        eval: true,
        resourceLimits: { maxOldGenerationSizeMb: 30 },
      }).on("error", (error) => console.error(error));
    });
    const { notes } = await onlyCrashFile(app);
    expect(notes.process_type).toBe("browser");
    expect(ownNotes(notes)).toEqual(["main-heap-read-at", "main-heap-total", "main-heap-used"]);
    expect(Number(notes["main-heap-used"])).toBeGreaterThan(10_000_000);
  } finally {
    await app.close();
  }
});

// "Keep a crash file ... when Infinitary's background process crashes", so none of another
// program's: on a Mac a program the app starts inherits its crash handler.
test("a program the app started that crashes leaves no file, and the app runs on", {
  tag: MAC_ONLY_TAG,
}, async () => {
  test.skip(process.platform !== "darwin", "Only macOS hands a crash handler on to a child.");
  const app = await launchApp();
  try {
    const left = await app.app.evaluate(async ({ app: electron, crashReporter }) => {
      const fs = process.getBuiltinModule("node:fs");
      const { spawnSync } = process.getBuiltinModule("node:child_process");
      const pending = `${electron.getPath("crashDumps")}/pending`;
      let written = 0;
      const watcher = fs.watch(pending, () => written++);
      const { signal } = spawnSync(process.execPath, ["-e", "process.abort()"], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      });
      await new Promise((done) => setTimeout(done, 1_000));
      watcher.close();
      return { signal, written, uploads: crashReporter.getUploadToServer() };
    });
    expect(left.signal).toBe("SIGABRT");
    expect(left.uploads).toBe(false);
    expect(left.written).toBeGreaterThan(0);
    await expect.poll(() => crashFiles(app.userDataDir)).toEqual([]);
  } finally {
    await app.close();
  }
});
