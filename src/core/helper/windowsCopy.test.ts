import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { accessLists, WINDOWS_USER, windowsZip, zipTar } from "../../../tests/helpers/windowsZip";
import type { AccessRun } from "../storage/ownerOnly";
import {
  isWindowsCopy,
  startOutsideTask,
  sweepWindowsCopies,
  unpackWindowsCopy,
  WINDOWS_COPY_EXE,
  type WindowsCopies,
  windowsCopiesRoot,
} from "./windowsCopy";

/**
 * A Windows PC's own copy (INF-12171's plan: "the copy lives under
 * %LOCALAPPDATA% in a short owner-only folder; each version unpacks into a
 * new folder; nothing renames a running copy"; docs/helper.md, "A Windows
 * PC's own copy"). Python's zip module unpacks the zip as Windows' own
 * tar.exe does, and an access list stands in for Windows' own.
 */

const OWNER_ONLY = `O:${WINDOWS_USER}D:P(A;OICI;FA;;;${WINDOWS_USER})`;

function copiesAt(access: AccessRun = accessLists()): WindowsCopies {
  return {
    localAppData: scratchDir("local-app-data-"),
    tar: zipTar(),
    powerShell: null,
    access,
  };
}

describe("a Windows PC's own copy", () => {
  it("unpacks each version into a new folder of its own, in an owner-only folder under its local app data", async () => {
    const copies = copiesAt();
    const work = join(scratchDir("work-"), "Infinitary", "work");
    const first = await unpackWindowsCopy(copies, "release", work, windowsZip("0.1.20"));
    const second = await unpackWindowsCopy(copies, "release", work, windowsZip("0.1.29"));

    const root = join(copies.localAppData, "InfinitaryWork");
    expect(windowsCopiesRoot(copies, "release")).toBe(root);
    expect(dirname(dirname(first))).toBe(root);
    expect(dirname(second)).not.toBe(dirname(first));
    expect(readFileSync(first, "utf8")).toBe("Infinitary 0.1.20\n");
    expect(readFileSync(second, "utf8")).toBe("Infinitary 0.1.29\n");
    expect(existsSync(join(dirname(second), "resources", "app.asar"))).toBe(true);
    expect(isWindowsCopy(copies, "release", work, first)).toBe(true);
    expect(isWindowsCopy(copies, "release", work, second)).toBe(true);
    // Another work folder's copies, and the installed app, are not this one's.
    expect(isWindowsCopy(copies, "release", join(scratchDir("other-"), "work"), first)).toBe(false);
    expect(
      isWindowsCopy(
        copies,
        "release",
        work,
        join(copies.localAppData, "Programs", "Infinitary", WINDOWS_COPY_EXE),
      ),
    ).toBe(false);
    // A development build keeps its copies apart.
    expect(windowsCopiesRoot(copies, "dev")).toBe(join(copies.localAppData, "InfinitaryWorkDev"));
  });

  it("keeps nothing in a copies' folder others may still reach", async () => {
    const copies = copiesAt(accessLists(undefined, false));
    const work = join(scratchDir("work-"), "work");
    await expect(unpackWindowsCopy(copies, "release", work, windowsZip("0.1.29"))).rejects.toThrow(
      "others may reach",
    );
    const root = windowsCopiesRoot(copies, "release");
    expect(readdirSync(root).filter((name) => !name.startsWith("."))).toEqual([]);
  });

  it("leaves nothing behind for a zip with no program at its top", async () => {
    const copies = copiesAt(accessLists(OWNER_ONLY));
    const work = join(scratchDir("work-"), "work");
    await expect(
      unpackWindowsCopy(copies, "release", work, windowsZip("0.1.29", "Other.exe")),
    ).rejects.toThrow("did not unpack whole");
    expect(readdirSync(windowsCopiesRoot(copies, "release"))).toEqual([]);
  });

  it("sweeps this work folder's other copies, keeping the one it runs and another work folder's", async () => {
    const copies = copiesAt(accessLists(OWNER_ONLY));
    const work = join(scratchDir("work-"), "work");
    const other = join(scratchDir("work-"), "work");
    const old = await unpackWindowsCopy(copies, "release", work, windowsZip("0.1.20"));
    const kept = await unpackWindowsCopy(copies, "release", work, windowsZip("0.1.29"));
    const others = await unpackWindowsCopy(copies, "release", other, windowsZip("0.1.20"));

    sweepWindowsCopies(copies, "release", work, kept);

    expect(existsSync(dirname(old))).toBe(false);
    expect(existsSync(kept)).toBe(true);
    expect(existsSync(others)).toBe(true);
  });
});

// Outside request #2404: a run that ends to be started again waits for this launcher once it let
// the work folder go, so one that hangs would leave the PC with no work.
describe("a script started outside the task", () => {
  it.skipIf(process.platform === "win32")(
    "is given up on when its launcher never answers",
    async () => {
      const launcher = join(scratchDir("launcher-"), "powershell");
      writeFileSync(launcher, "#!/bin/sh\nexec sleep 60\n", { mode: 0o755 });
      const began = Date.now();
      expect(await startOutsideTask(launcher, "", 200)).toBe(false);
      expect(Date.now() - began).toBeLessThan(10_000);
    },
  );
});
