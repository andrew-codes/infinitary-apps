import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { installItThereWords } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { remoteLoginWords } from "@shared/remoteLogin";
import { WINDOWS_WORK_COPY_CHANGE } from "@shared/workUpdate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOME_APP, stops, world } from "../../../tests/helpers/computerUpdateWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { accessLists, windowsZip, zipTar } from "../../../tests/helpers/windowsZip";
import { changesWithout } from "../connection/contractChanges";
import { type BackgroundContext, readInstalled } from "../helper/background";
import { isWindowsCopy, type WindowsCopies } from "../helper/windowsCopy";
import type { Schtasks } from "../helper/windowsTask";

/**
 * A Windows PC that runs work, updated by its home as a Mac elsewhere is
 * (INF-12171's plan, "Give the Windows work its own copy, as on a Mac";
 * docs/devices.md, "Updating a Windows PC"): the home names its version's
 * Windows zip, the PC's own run downloads it, checks its SHA-256, unpacks it
 * into a copy of its own and registers its Task Scheduler entry anew; one
 * that could not download it is sent the zip by the update order. The real
 * pairing, connection, list and run; Task Scheduler, the access lists and
 * Windows' tar.exe are the test's (`tests/helpers/windowsZip.ts`), and
 * `windows.yml`'s update check runs the real ones.
 */

vi.setConfig({ testTimeout: 15_000 });

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

const WINDOWS = { system: "windows", chip: "x64" } as const;
const mini = { name: "Mac mini", user: "builder", onThisMac: false };

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/**
 * The release's download site, answering its one address with `bytes` and
 * every other request as before: the PC's run downloads with the process's
 * own fetch, and the download order names only an https address.
 */
function downloadSite(bytes: Buffer) {
  const url = `https://github.com/kunchenguid/infinitary/releases/download/v${HOME_APP}/Infinitary-${HOME_APP}-windows-x64.zip`;
  let asked = 0;
  const before = globalThis.fetch;
  vi.stubGlobal("fetch", (async (input, init) => {
    if (String(input) !== url) return before(input, init);
    asked += 1;
    return new Response(new Uint8Array(bytes), {
      headers: { "content-length": String(bytes.length) },
    });
  }) as typeof fetch);
  stops.push(() => {
    vi.unstubAllGlobals();
  });
  return { url, asked: () => asked };
}

/** The PC's own background: Task Scheduler answering every ask, with what it was asked. */
function windowsBackground(dataDir: string) {
  const asked: string[][] = [];
  const schtasks: Schtasks = async (args) => {
    asked.push([...args]);
    return { ok: true, output: "" };
  };
  const copies: WindowsCopies = {
    localAppData: scratchDir("local-app-data-"),
    tar: zipTar(),
    powerShell: null,
    access: accessLists(),
  };
  const context: BackgroundContext = {
    flavor: "dev",
    dataDir,
    homeDir: scratchDir("windows-home-"),
    uid: 1000,
    schtasks,
    account: "PC\\builder",
    copies,
  };
  return { context, copies, asked };
}

describe("a Windows PC whose work keeps its own copy", () => {
  it("downloads this computer's Windows zip itself, keeps it as a copy of its own and registers its entry anew", async () => {
    const zip = readFileSync(windowsZip(HOME_APP));
    const site = downloadSite(zip);
    const at = await world({
      fromAnotherMac: true,
      download: { url: site.url, sha256: sha256(zip) },
    });
    const pc = windowsBackground(at.dataDir);
    const before = at.start({ appVersion: "0.1.20", system: WINDOWS }, pc.context);
    await expect
      .poll(() => at.view()?.otherVersion)
      .toMatchObject({ updateBy: "connection", downloads: true });

    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    expect(site.asked()).toBe(1);
    const { app, service } = readInstalled(at.dataDir);
    if (!app || !service) throw new Error("The update recorded no copy or entry.");
    expect(isWindowsCopy(pc.copies, "dev", at.dataDir, app)).toBe(true);
    expect(readFileSync(app, "utf8")).toBe(`Infinitary ${HOME_APP}\n`);
    // The entry's file names the copy, and Task Scheduler took it anew.
    expect(readFileSync(service.file, "utf16le")).toContain(app);
    expect(pc.asked).toContainEqual(["/Create", "/TN", service.label, "/XML", service.file, "/F"]);
    at.start({ appVersion: HOME_APP, system: WINDOWS }, pc.context);
    await updating;
    expect(at.feed().filter((line) => !/\d+(\.\d+)? ?[KMG]?B/.test(line))).toEqual([
      remoteLoginWords.updating(mini),
      remoteLoginWords.starting("Mac mini"),
      remoteLoginWords.updated(mini, "running"),
    ]);
    expect(at.said.some((event) => event.copy?.state === "sending")).toBe(false);
  });

  it("is sent the zip by the update order when its own download did not match the published checksum", async () => {
    const published = windowsZip(HOME_APP);
    const site = downloadSite(Buffer.from("not the published zip"));
    const at = await world({
      fromAnotherMac: true,
      download: { url: site.url, sha256: sha256(readFileSync(published)) },
      windowsZip: published,
    });
    const pc = windowsBackground(at.dataDir);
    const before = at.start({ appVersion: "0.1.20", system: WINDOWS }, pc.context);
    await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);

    const updating = at.computers.update(at.deviceId);
    expect(await before.ended).toBe("updated");
    const { app } = readInstalled(at.dataDir);
    expect(app && isWindowsCopy(pc.copies, "dev", at.dataDir, app)).toBe(true);
    expect(app && readFileSync(app, "utf8")).toBe(`Infinitary ${HOME_APP}\n`);
    at.start({ appVersion: HOME_APP, system: WINDOWS }, pc.context);
    await updating;
    expect(at.feed()).toContain(remoteLoginWords.downloadFallback("Mac mini", true));
    expect(at.said.some((event) => event.copy?.state === "sending")).toBe(true);
  });

  it.each([
    [
      "published no Windows zip",
      () => Promise.resolve(null),
      m.devicesWindowsNoZip({ version: HOME_APP }),
    ],
    [
      "cannot reach the release downloads",
      () => Promise.reject(new Error("The release downloads could not be reached.")),
      m.devicesWindowsZipUnreachable({ version: HOME_APP }),
    ],
  ])("refuses before its crew is paused when this version %s", async (_, download, first) => {
    const at = await world({ fromAnotherMac: true, download });
    const pc = windowsBackground(at.dataDir);
    const running = at.start({ appVersion: "0.1.20", system: WINDOWS }, pc.context);
    await expect.poll(() => at.view()?.otherVersion?.downloads).toBe(true);
    // The home lists the version from the PC's hello, before the PC has read the
    // home's welcome, and this refusal asks nothing of the PC: wait for the PC's
    // own link too, so the check below reads what the refusal left it in.
    await expect.poll(() => running.state().contact).toBe("in-reach");
    await expect(at.computers.update(at.deviceId)).rejects.toThrow(first);
    expect(at.feed().at(-1)).toBe(
      m.devicesWindowsInstallThere({ device: "Mac mini", version: HOME_APP }),
    );
    expect(at.crew).toEqual([]);
    expect(running.state().contact).toBe("in-reach");
    expect(readInstalled(at.dataDir).app).toBeNull();
  });

  it("from before the change, is not offered an update: a newer Infinitary is installed there", async () => {
    const at = await world({
      fromAnotherMac: true,
      download: { url: downloadSite(Buffer.from("")).url, sha256: "0".repeat(64) },
    });
    at.start({
      appVersion: "0.1.20",
      system: WINDOWS,
      changes: changesWithout(WINDOWS_WORK_COPY_CHANGE) ?? [],
    });
    await expect.poll(() => at.view()?.otherVersion?.updateBy).toBe("connection");
    expect(at.view()?.otherVersion?.downloads).toBeUndefined();
    await expect(at.computers.update(at.deviceId)).rejects.toThrow(installItThereWords("Mac mini"));
    expect(existsSync(join(at.dataDir, "app", "trial.json"))).toBe(false);
  });
});
