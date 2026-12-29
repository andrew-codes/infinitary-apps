import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { HOME_MOVE_MANIFEST_LINES, type HomeMoveOrderChannel } from "@shared/homeMove";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ArriveRun } from "../../../tests/helpers/arriveProcess";
import { bundleNodePath } from "../../../tests/helpers/electronBundle";
import {
  destination,
  filesUnder,
  move,
  oldHome,
  ownRecord,
  sh,
} from "../../../tests/helpers/homeMoveHarness";
import { bundleNodeProcess } from "../../../tests/helpers/recordProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ARRIVING_FILE, HOME_ARRIVING_DIR } from "./arriving";
import type { CopyingGit } from "./copyingGit";
import { ARRIVING_FILES } from "./record";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** The programs running now whose command line names any of these. */
function programsWith(...names: string[]): { pid: number; args: string }[] {
  return execFileSync("ps", ["-axwwo", "pid=,stat=,args="], {
    encoding: "utf8",
    // Every program's whole command line: a busy computer's passes the default 1 MB.
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .flatMap((line) => {
      const [, pid, state, args] = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line) ?? [];
      return pid && args && !state?.startsWith("Z") && names.some((name) => args.includes(name))
        ? [{ pid: Number(pid), args }]
        : [];
    });
}

describe("when the destination's app stops while git copies a project", () => {
  let entry: string;
  // Bundled once, outside each case's own time.
  beforeAll(async () => {
    entry = await bundleNodeProcess("tests/helpers/arriveProcess.ts");
  }, 60_000);

  // INF-17512: the app notes the git copying a project, since nothing ends that git with the app.
  // Each case ends a real destination app while that git runs, then asks its next start.
  it.each([
    { git: "clone", takeOver: false },
    { git: "fetch", takeOver: false },
    { git: "clone", takeOver: true },
  ])(
    "ends the $git a stopped app left copying a project before it removes the folder (takeover: $takeOver)",
    { timeout: 30_000 },
    async ({ git: command, takeOver }) => {
      const old = oldHome();
      for (let n = 0; n < 3; n++) writeFileSync(join(old.project, `page-${n}.html`), `${n}\n`);
      writeFileSync(join(old.project, ".gitattributes"), "*.html filter=slow\n");
      sh(old.project, "add", ".");
      sh(old.project, "commit", "-q", "-m", "pages");
      const to = destination();
      ownRecord(to);
      const before = filesUnder(to.homeData);
      let order: { move: string; homeNumber: number; manifestSha256: string } | undefined;
      const { outgoing } = move(old, to, {
        ask: async (_id, channel, args) => {
          if (channel === "inf:home:arrive") {
            [order] = JSON.parse(JSON.stringify(args));
            // The test asks its orders itself from here.
            return new Promise(() => {});
          }
          return JSON.parse(
            JSON.stringify(await to.incoming.answer(channel as HomeMoveOrderChannel, args)),
          );
        },
      });
      await outgoing.start("mini");
      await vi.waitFor(() => expect(order).toBeDefined(), { timeout: 5_000 });
      const arrive = order as NonNullable<typeof order>;
      const arrivingDir = join(to.homeData, "work", HOME_ARRIVING_DIR);
      const dir = join(arrivingDir, arrive.move);
      if (takeOver) {
        // A takeover's list names no bundle: its projects are cloned from where they live.
        const list = join(dir, ARRIVING_FILES, HOME_MOVE_MANIFEST_LINES);
        const [head, ...files] = readFileSync(list, "utf8").split("\n");
        const manifest = JSON.parse(head as string);
        for (const project of manifest.projects) {
          delete project.bundle;
          project.remotes = [{ name: "origin", url: old.project }];
        }
        const text = [JSON.stringify(manifest), ...files].join("\n");
        writeFileSync(list, text);
        arrive.manifestSha256 = createHash("sha256").update(text).digest("hex");
      }

      // `clone` waits inside its second page, since one that goes on writing ends by itself once its
      // folder is gone, whether or not the undo ended it; `fetch` waits before git itself starts.
      const tools = scratchDir("infinitary-slow-git-");
      const config = join(tools, "gitconfig");
      if (command === "clone")
        writeFileSync(
          config,
          '[filter "slow"]\n\tsmudge = "case %f in page-1.html) sleep 20 ;; esac; cat"\n',
        );
      else {
        writeFileSync(config, "");
        const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
        writeFileSync(
          join(tools, "git"),
          `#!/bin/sh\ncase " $* " in *" fetch "*) sleep 20 ;; esac\nexec "${real}" "$@"\n`,
          { mode: 0o755 },
        );
      }
      const app = spawn(
        process.execPath,
        [
          entry,
          JSON.stringify({
            folders: { homeData: to.homeData, arrivingDir, homeDir: to.homeDir },
            order: arrive,
            takeOver,
          } satisfies ArriveRun),
        ],
        {
          stdio: ["ignore", "ignore", "pipe"],
          env: {
            ...process.env,
            GIT_CONFIG_GLOBAL: config,
            NODE_PATH: bundleNodePath(),
            PATH: `${tools}${delimiter}${process.env.PATH}`,
          },
        },
      );
      let said = "";
      app.stderr.on("data", (chunk) => {
        said += chunk;
      });
      const groupOf = () => programsWith(tools, to.homeData).filter((each) => each.pid !== app.pid);
      onTestFinished(() => {
        app.kill("SIGKILL");
        for (const { pid } of groupOf()) process.kill(pid, "SIGKILL");
      });
      const clone = join(to.homeData, "fleet", "website");
      const notedGit = () =>
        (JSON.parse(readFileSync(join(dir, ARRIVING_FILE), "utf8")) as { copying?: CopyingGit })
          .copying?.pid;
      await vi.waitFor(
        () => {
          const seen = groupOf();
          const copying = seen.filter(({ args }) => args.includes(` ${command} `));
          expect(
            copying,
            `the app ended with ${app.exitCode}, saying: ${said}\nits programs: ${seen.map(({ args }) => args).join("\n")}`,
          ).not.toEqual([]);
          // The app saves a git's number just after it starts it: stopped between the two, the app
          // leaves a git its next start knows nothing of.
          expect(copying.map(({ pid }) => pid)).toContain(notedGit());
          if (command === "clone") expect(existsSync(join(clone, "page-0.html"))).toBe(true);
        },
        { timeout: 10_000 },
      );
      const ended = once(app, "exit");
      app.kill("SIGKILL");
      await ended;
      expect(groupOf()).not.toEqual([]);

      const restarted = to.incomingAt(async () => false);
      if (takeOver) expect(await restarted.recover(arrive.move)).toBe(null);
      else
        await expect(restarted.answer("inf:home:arrive", [arrive])).rejects.toThrow(
          "The move was cut short here and is undone. Move your first mate again.",
        );
      expect(groupOf()).toEqual([]);
      expect(existsSync(clone)).toBe(false);
      expect(
        filesUnder(to.homeData).filter((path) => !path.startsWith(`./work/${HOME_ARRIVING_DIR}/`)),
      ).toEqual(before);
    },
  );

  // INF-17512: a restart can hand the noted number to any program.
  it("ends no program the system gave a finished git's number to since", async () => {
    const to = destination();
    const other = spawn("sleep", ["30"], { stdio: "ignore", detached: true });
    onTestFinished(() => void other.kill("SIGKILL"));
    const move = "7c0f4b52-3f0e-4e0f-9d53-1f8f5a4f2f10";
    const dir = join(to.homeData, "work", HOME_ARRIVING_DIR, move);
    mkdirSync(dir, { recursive: true });
    const minuteAgo = Date.now() - 60_000;
    writeFileSync(
      join(dir, ARRIVING_FILE),
      JSON.stringify({
        aside: false,
        homeNumber: null,
        clones: [],
        copying: { pid: other.pid, at: minuteAgo },
      }),
    );
    expect(await to.incoming.answer("inf:home:abandon", [{ move }])).toEqual({ dropped: true });
    expect(other.signalCode).toBe(null);
    expect(programsWith("sleep 30").map(({ pid }) => pid)).toContain(other.pid);
  });
});
