import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { LOCAL_DOOR_FILES } from "@shared/connection";
import { USER_DATA_FOLDERS } from "@shared/userDataFolders";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openLocalDoor } from "../connection/localDoor";
import { createKeyIdentity } from "../devices/identity";
import { GitKeys } from "../forge/gitEndpoint/keys";
import {
  ARRIVING_FILES,
  HOME_ARRIVING_DIR,
  MOVED_AWAY_DIR,
  RECORD_ROOTS,
} from "../homeMove/record";
import { FRESH_PROFILES_FOLDER } from "../host";
import { KEPT_PROFILE_FOLDERS } from "../keptProfiles";
import { appPathsFor } from "../paths";
import { STANDBY_COPY, STANDBY_DIR } from "../standby/keeper";
import { FileReach, FileRefusal, isProtectedFile, protectedPlaces } from "./fileReach";

const MADE = ["before", "after"] as const;

const REFUSED_WORDS =
  "is protected. The files command never copies the app's own sign-ins or keys.";

const DOOR_ADDRESS = "127.0.0.1:47623";

/** The endpoint's three kinds of key, each minted as the endpoint mints it. */
function mintKeys(endpointDir: string): string[] {
  const keys = new GitKeys(join(endpointDir, "keys"));
  return [keys.task("t1"), keys.fetchOnly(), keys.operation("any", "push").file];
}

// Approved files guard (docs/files.md): only active task and project data and the
// live record are readable. Even a readable name in a copy stays closed.
const appReads = [
  "crewmates/t1/evidence/report.txt",
  "worktrees/t1/card.pdf",
  "fleet/project/README.md",
  "default-workspace/report.txt",
  "kept-files/INF-1/report.txt",
  "logs/update-failures.jsonl",
  "firstmate.db",
  "firstmate.db-wal",
  "firstmate.db-shm",
];
const workReads = [
  "tasks/t1/cards/report.txt",
  "worktrees/t1/card.pdf",
  "default-workspace/report.txt",
  "kept-files/INF-1/report.txt",
];
const workClosed = [
  "home.json",
  "claude-login.json",
  "claude-accounts",
  "accounts",
  "forges",
  "web-sign-ins",
  "sign-ins-made-since/7-gitlab.com",
  "pi-agent",
  "task-channel",
  "chromium",
  "display.auth",
  "display.auth.412.part",
  "new-store",
  "git-endpoint",
  "chromium/task-browser-profiles",
  "standby",
  "home-arriving",
  "tasks/t1/sessions/antigravity/antigravity-cli",
  // A download kept whole for the captain because it holds a key (INF-4121's plan, the downloads part).
  "tasks/t1/evidence/.held-downloads",
  "kept-files/INF-1/evidence-2/.held-downloads",
];
const appClosed = [
  "logs",
  "logs/update-failures.jsonl.old",
  "sign-in/ssh-key",
  "sign-in/host-trust.json",
  "joined",
  "decisions",
  "secrets",
  "display.auth",
  "display.auth.413.part",
  "new-store",
  "moved-away",
  "worktrees-old",
  "sign-in",
  "firstmate.db.old",
  "crewmates/t1/sessions/antigravity/antigravity-cli",
  "crewmates/t1/evidence/.held-downloads",
  "kept-files/INF-1/evidence-2/.held-downloads",
  FRESH_PROFILES_FOLDER,
  ...KEPT_PROFILE_FOLDERS,
];
const moves = [
  "",
  "made-since",
  "handed-over/record-before",
  "handed-over/made-since",
  "work",
  "sign-ins-left",
].map((name) => join(MOVED_AWAY_DIR, "move-1", name));
const copies = [
  join(HOME_ARRIVING_DIR, "move-1", ARRIVING_FILES),
  ...[STANDBY_COPY, "copy-old", "incoming", "blobs"].map((name) => join(STANDBY_DIR, name)),
];

function write(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "report");
  return path;
}

describe("files command: closed app and work roots", () => {
  it.each(MADE)(
    "checks every app spelling, work location and copy made %s first use",
    async (made) => {
      const home = realpathSync(scratchDir("infinitary-closed-"));
      const support = join(home, "Application Support");
      const apps = [
        ...Object.values(USER_DATA_FOLDERS)
          .flatMap((f) => Object.values(f))
          .map((name) => join(support, name)),
        join(support, "custom"),
      ];
      const workDir = join(home, "separate-work");
      const places = protectedPlaces({ home, userData: join(support, "custom"), workDir });
      const reach = new FileReach({
        home,
        protectedPlaces: places,
        stagingDir: join(home, "staging"),
      });
      if (made === "after") await reach.list(home);
      const { cert } = createKeyIdentity("home");
      const guardedFiles: string[] = [];
      const closed = new Set<string>();
      const readable: string[] = [];
      for (const app of apps) {
        const paths = appPathsFor(app);
        guardedFiles.push(...mintKeys(paths.gitEndpointDir));
        openLocalDoor(paths.localDoorDir, DOOR_ADDRESS, cert, {
          pid: process.pid,
          startedAt: "2026-12-20T17:00:00.000Z",
        });
        guardedFiles.push(join(paths.localDoorDir, LOCAL_DOOR_FILES.key));
        for (const path of Object.values(paths)) {
          const name = relative(app, path);
          if (name === join("logs", "update-failures.jsonl")) continue;
          if (
            !["crewmates", "worktrees", "fleet", "default-workspace", "kept-files"].includes(
              name.split(sep)[0] ?? "",
            )
          )
            closed.add(path);
        }
        guardedFiles.push(
          write(join(app, "new-store", "settings.json")),
          write(join(app, "sign-in", "ssh-key", "id_ed25519")),
          write(join(app, "sign-in", "host-trust.json")),
          write(join(app, "worktrees", "t1", ".credentials.json")),
        );
        for (const name of appClosed) closed.add(join(app, name));
        for (const name of appReads) readable.push(write(join(app, name)));
        for (const move of moves) closed.add(join(app, move));
      }
      for (const work of [...apps.map((app) => join(app, "work")), workDir]) {
        guardedFiles.push(...mintKeys(join(work, "git-endpoint")));
        closed.add(work);
        guardedFiles.push(
          write(join(work, "new-store", "settings.json")),
          write(join(work, "web-sign-ins", "docs.example.com.json")),
          write(join(work, "display.auth.412.part")),
        );
        for (const name of workClosed) closed.add(join(work, name));
        for (const name of workReads) readable.push(write(join(work, name)));
        for (const copy of copies) closed.add(join(work, copy));
        closed.add(join(work, STANDBY_DIR, "redo.json"));
      }
      const copyRoots = [
        ...moves.map((m) => join(support, "custom", m)),
        ...copies.map((c) => join(workDir, c)),
      ];
      for (const root of copyRoots)
        guardedFiles.push(write(join(root, "crewmates/t1/evidence/report.txt")));
      if (made === "before") await reach.list(home);
      for (const [index, file] of guardedFiles.entries()) {
        const link = join(home, `alias-${index}`);
        symlinkSync(dirname(file), link);
        for (const path of [file, join(link, basename(file))]) {
          await expect(reach.snapshot(path), path).rejects.toThrow(REFUSED_WORDS);
          expect(await isProtectedFile(path, places), path).toBe(true);
          expect(await reach.closedToAnotherUser(path), path).toBeInstanceOf(FileRefusal);
        }
      }
      for (const folder of closed) {
        await expect(reach.list(folder), folder).rejects.toThrow(REFUSED_WORDS);
        await expect(reach.snapshot(join(folder, "notes.txt")), folder).rejects.toThrow(
          REFUSED_WORDS,
        );
      }
      for (const root of copyRoots) {
        for (const name of new Set([
          ...RECORD_ROOTS,
          ...appReads,
          ...workReads,
          ...appClosed,
          ...workClosed,
        ])) {
          const path = join(root, name);
          await expect(reach.snapshot(path), path).rejects.toThrow(REFUSED_WORDS);
        }
      }
      for (const path of readable) {
        expect(await isProtectedFile(path, places), path).toBe(false);
        const copy = await reach.snapshot(path);
        expect(copy.size).toBe(6);
        await reach.release(copy.id);
      }
    },
  );
});
