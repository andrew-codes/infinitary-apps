import { mkdirSync } from "node:fs";
import type * as FsPromises from "node:fs/promises";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { RepoView } from "@shared/repos";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { heldFoldersWords } from "./heldReads";
import { locateProject, renderLocated } from "./projectLocator";
import { ProjectSetups } from "./projectSetups";

/**
 * Issue #1546: on a Mac nobody sits at, macOS's privacy question about
 * ~/Documents held locate_project's synchronous read, and with it the app's
 * main thread and every paired device's connection, until someone answered.
 * The read now waits off the main thread for a limited time and the first
 * mate is told which folder macOS holds.
 *
 * The stand-in holds the one read macOS would hold - the listing or stat of
 * a protected folder - until the test lets it go; every other read is real,
 * on a scratch home.
 */

const holds = {
  paths: new Map<string, Promise<void>>(),
  calls: [] as string[],
};

vi.mock("node:fs/promises", { spy: true });

const real = await vi.importActual<typeof FsPromises>("node:fs/promises");

beforeEach(() => {
  vi.mocked(readdir).mockImplementation((async (path: string, ...rest: [never]) => {
    holds.calls.push(String(path));
    await holds.paths.get(String(path));
    return real.readdir(path, ...rest);
  }) as typeof readdir);
  vi.mocked(stat).mockImplementation((async (path: string, ...rest: [never]) => {
    holds.calls.push(String(path));
    await holds.paths.get(String(path));
    return real.stat(path, ...rest);
  }) as typeof stat);
});

// Long enough for the scratch home's real reads on a loaded computer; only the held read reaches it.
const LIMIT_MS = 2_000;

/** Holds every read of `path` until the returned release is called. */
function holdReadsOf(path: string): () => void {
  let open: () => void = () => undefined;
  holds.paths.set(
    path,
    new Promise<void>((settle) => {
      open = settle;
    }),
  );
  return () => {
    holds.paths.delete(path);
    open();
  };
}

/** The longest gap between ticks of a 20 ms timer while `run` runs: the main thread's longest hold. */
async function longestHold<T>(run: () => Promise<T>): Promise<{ value: T; gapMs: number }> {
  let last = Date.now();
  let gapMs = 0;
  const beat = setInterval(() => {
    const now = Date.now();
    gapMs = Math.max(gapMs, now - last);
    last = now;
  }, 20);
  try {
    return { value: await run(), gapMs };
  } finally {
    clearInterval(beat);
  }
}

afterEach(() => {
  vi.mocked(readdir).mockRestore();
  vi.mocked(stat).mockRestore();
  holds.paths.clear();
  holds.calls.length = 0;
});

describe("locate_project while macOS holds ~/Documents", () => {
  const homeWithDocuments = () => {
    const home = scratchDir("infinitary-held-locate-");
    mkdirSync(join(home, "projects", "meter-scan"), { recursive: true });
    mkdirSync(join(home, "Documents", "meter-scan-notes"), { recursive: true });
    return { home, documents: join(home, "Documents") };
  };

  it("answers at the limit with the folders it could read, naming the held one", async () => {
    const { home, documents } = homeWithDocuments();
    const release = holdReadsOf(documents);
    try {
      const started = Date.now();
      const { value: located, gapMs } = await longestHold(() =>
        locateProject("meter-scan", { home, managed: [], limitMs: LIMIT_MS }),
      );
      expect(Date.now() - started).toBeLessThan(LIMIT_MS + 1_000);
      expect(gapMs).toBeLessThan(LIMIT_MS);
      expect(located).toEqual({
        found: [{ path: join(home, "projects", "meter-scan"), isGitRepo: false }],
        held: [documents],
      });
      expect(renderLocated("meter-scan", located, LIMIT_MS)).toContain(
        `Reading ${documents} did not finish within`,
      );
    } finally {
      release();
    }
  });

  it("joins the read still held instead of starting another, and reads the folder once answered", async () => {
    const { home, documents } = homeWithDocuments();
    const release = holdReadsOf(documents);
    await locateProject("meter-scan", { home, managed: [], limitMs: LIMIT_MS });
    await locateProject("meter-scan", { home, managed: [], limitMs: LIMIT_MS });
    expect(holds.calls.filter((path) => path === documents)).toHaveLength(1);

    release();
    const answered = await locateProject("meter-scan", { home, managed: [], limitMs: LIMIT_MS });
    expect(answered.held).toEqual([]);
    expect(answered.found.map((one) => one.path)).toEqual([
      join(home, "projects", "meter-scan"),
      join(documents, "meter-scan-notes"),
    ]);
  });

  it("tells the first mate on a Mac that macOS is asking on that Mac's own screen", () => {
    expect(heldFoldersWords(["/Users/sam/Documents"], 4_000, "darwin")).toBe(
      "Reading /Users/sam/Documents did not finish within 4 seconds. macOS is most likely asking on this Mac's own screen whether Infinitary may open it, and the read waits until someone answers there. Someone at this Mac, or on Screen Sharing to it, can answer; giving Infinitary Full Disk Access in System Settings, Privacy & Security answers it for every folder. Ask again once it is answered.",
    );
  });
});

describe("project setup's folder check while macOS holds the folder", () => {
  it("refuses at the limit naming the held folder, with no card", async () => {
    const home = scratchDir("infinitary-held-setup-");
    const folder = join(home, "Documents", "meter");
    mkdirSync(folder, { recursive: true });
    const cards: string[] = [];
    const checked: unknown[] = [];
    const setups = new ProjectSetups({
      repos: {
        check: async (spec) => {
          checked.push(spec);
          return { name: "meter", origin: null, host: null, startsGit: false };
        },
        batchesOffered: () => false,
        list: () => [] as RepoView[],
      },
      devices: () => [],
      raiseCard: (card) => cards.push(card.id),
      tell: () => undefined,
      broadcast: () => undefined,
      home,
      folderReadLimitMs: LIMIT_MS,
    });
    const release = holdReadsOf(folder);
    try {
      const { value: refusal, gapMs } = await longestHold(() =>
        setups.propose({ kind: "adopt", path: folder }).then(
          () => "",
          (error: Error) => error.message,
        ),
      );
      expect(gapMs).toBeLessThan(LIMIT_MS);
      expect(refusal).toContain(`Reading ${folder} did not finish within`);
      expect(refusal).not.toContain("No folder exists");
      expect(checked).toEqual([]);
      expect(cards).toEqual([]);
    } finally {
      release();
    }
  });
});
