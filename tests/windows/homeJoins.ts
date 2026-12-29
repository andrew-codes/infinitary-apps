import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { runLabelOf } from "@shared/codeNames";
import { PHONE_DOOR_FOLDER } from "@shared/phoneLink";
import {
  STANDBY_FULL_ORDER,
  STANDBY_HELLO_ORDER,
  STANDBY_PIECE_ORDER,
  standbyHelloSchema,
} from "@shared/standby";
import { startConnection } from "../../src/core/connection/connection";
import { thisDeviceUser } from "../../src/core/devices/deviceUser";
import { joinCommand } from "../../src/core/devices/joinCommand";
import { JoinedHome } from "../../src/core/devices/joinedHome";
import { DevicePairing } from "../../src/core/devices/pairing";
import { PhoneDoor } from "../../src/core/devices/phoneDoor";
import { systemSshTool } from "../../src/core/devices/ssh";
import type { CoreDispatch } from "../../src/core/dispatcher";
import { CoreEventBus } from "../../src/core/events";
import { serviceLabel } from "../../src/core/helper/background";
import { requestRunStop, WORK_TASK_AGAIN } from "../../src/core/helper/windowsTask";
import { helperWords } from "../../src/core/helper/words";
import { onlyOwnerReaches, readAccessList } from "../../src/core/storage/ownerOnly";
import { joinByLink, unlessReplaced } from "../e2e/replacedPage";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { type InstalledApp, launchInstalled } from "../installed/installedApp";
import { startLoopbackSshd } from "./loopbackSshd";
import {
  consoleText,
  openConsole,
  ps,
  runProcesses,
  runTask,
  screenshot,
  showsWindow,
  stillRunning,
  topAppProcesses,
  typeInConsole,
  workRunProcesses,
} from "./windowsMachine";

/** What the journey hands the joins: the installed app, its person's folders and Git, and its evidence. */
export type HomeJoinsOn = {
  readonly executable: string;
  readonly appData: string;
  readonly localAppData: string;
  readonly gitRoot: string;
  readonly evidence: string | undefined;
  readonly keep: (name: string, text: string) => void;
};

/**
 * The installed Windows journey's steps where this PC joins a home and takes
 * its work (docs/windows.md, "The checks", 6). They run in the order here, on
 * the one PC the steps before them set up: each join needs the last one's
 * task and grant gone.
 */
export async function checkHomeJoins(on: HomeJoinsOn): Promise<void> {
  const { executable, appData, localAppData, gitRoot, evidence, keep } = on;

  await test.step("the Devices line run by the home's own Windows account is refused, its yes typed in a PowerShell console", async () => {
    const me = await thisDeviceUser({ platform: "win32" });
    if (!me || !("sid" in me)) throw new Error("Windows did not say which user this is");
    const home = await standInHome({ ownSid: me.sid });
    let consolePid = 0;
    try {
      const { link } = home.pairing.invite({ kind: "work", at: `127.0.0.1:${home.port}` });
      consolePid = openConsole(
        joinCommand({
          for: "another-user",
          link,
          homeName: "MacBook Pro",
          launcher: { executable, args: [] },
          version: "",
          windows: { localAppData },
        }),
      );
      await expect
        .poll(() => consoleText(consolePid), { timeout: 120_000, intervals: [1_000] })
        .toContain(helperWords.prompt.trim());
      expect(typeInConsole(consolePid, "yes")).toBe(true);
      // A long line wraps on the console's screen: compare without the spaces and breaks.
      const flat = (text: string) => text.replace(/\s+/g, "");
      await expect
        .poll(() => flat(consoleText(consolePid)), { timeout: 120_000 })
        .toContain(flat(helperWords.sameUser[0] ?? ""));
      keep("same-user-console.txt", consoleText(consolePid));
      if (evidence) screenshot(join(evidence, "same-user-console.png"));
      expect(home.pairing.list()).toEqual([]);
      expect(new JoinedHome(join(appData, "infinitary", "work")).read()).toBeNull();
    } finally {
      if (consolePid) closeProcessTree(consolePid);
      await home.close();
    }
  });

  await test.step("it joins a home with the Devices line for another Windows user, its yes typed in a PowerShell console, runs the home's work through this person's Task Scheduler in an owner-only folder, keeps a copy of the home's record and puts a newer one in place, starts it again after it crashed with its copy as it was, and leaves it when the home removes it", async () => {
    const workDir = join(appData, "infinitary", "work");
    const label = serviceLabel("release");
    const me = await thisDeviceUser({ platform: "win32" });
    if (!me || !("sid" in me)) throw new Error("Windows did not say which user this is");
    const home = await standInHome();
    let consolePid = 0;
    try {
      const { link } = home.pairing.invite({ kind: "work", at: `127.0.0.1:${home.port}` });
      // The line Devices on a Windows home shows for another user on that PC,
      // naming Infinitary in the folder of whoever runs it.
      const line = joinCommand({
        for: "another-user",
        link,
        homeName: "MacBook Pro",
        launcher: { executable, args: [] },
        version: "",
        windows: { localAppData },
      });
      keep("work-join-line.txt", line);
      expect(line).toContain("$env:LOCALAPPDATA");
      // Pasted into a PowerShell window, which asks its question there; the
      // yes is typed into that console's input as a keyboard types it.
      consolePid = openConsole(line);
      const question = helperWords.prompt.trim();
      await expect
        .poll(() => consoleText(consolePid), { timeout: 120_000, intervals: [1_000] })
        .toContain(question);
      if (evidence) screenshot(join(evidence, "work-join-question.png"));
      expect(typeInConsole(consolePid, "yes")).toBe(true);
      // The join keeps the home's name and where this PC runs, both from the
      // one welcome its dial heard, on the grant here (`keepHeard`).
      await expect
        .poll(() => new JoinedHome(workDir).read(), { timeout: 120_000 })
        .toMatchObject({ name: "MacBook Pro", grant: { onHomeMac: true } });
      const [device] = home.pairing.list();
      expect(device).toMatchObject({ kind: "work", onThisMac: true });
      // The line ends once it joined, and the console takes the next line.
      await expect
        .poll(() => consoleText(consolePid).trimEnd().split(/\r?\n/).at(-1), {
          timeout: 120_000,
        })
        .toMatch(/^PS .*>$/);
      keep("work-join-console.txt", consoleText(consolePid));
      if (evidence) screenshot(join(evidence, "work-join-console.png"));

      // Task Scheduler runs `work run --background` as this person in their session, again each minute after it ends.
      await expect.poll(() => runTask(label)?.state, { timeout: 120_000 }).toBe("Running");
      const task = runTask(label);
      keep("work-task.json", JSON.stringify(task, null, 2));
      expect(task?.execute.toLowerCase()).toBe(executable.toLowerCase());
      expect(task?.arguments).toBe("work run --background");
      expect(task?.logonType).toBe("Interactive");
      const again = ps<string>(
        "@((Get-ScheduledTask -TaskPath '\\' -TaskName $env:WORK_TASK).Triggers | ForEach-Object { $_.Repetition.Interval } | Where-Object { $_ }) -join ' '",
        { WORK_TASK: label },
      );
      expect(again).toBe(WORK_TASK_AGAIN);
      await expect.poll(() => home.reached, { timeout: 120_000 }).toContain(device?.id);

      // It keeps a copy of the home's record, and puts a newer full copy in
      // place over the one there: Windows refuses that rename while any file
      // of the copy is still open (docs/windows.md, "Keeping a copy, moving
      // and taking over").
      const copyDir = join(workDir, "standby", "copy");
      const first = { "knowledge/notes.md": "first copy\n", "crewmates/T-1/report.md": "kept\n" };
      await sendFullCopy(home, device?.id ?? "", first, 1);
      expect(readFileSync(join(copyDir, "knowledge", "notes.md"), "utf8")).toBe("first copy\n");
      const newer = { "knowledge/notes.md": "newer copy\n", "crewmates/T-1/report.md": "kept\n" };
      await sendFullCopy(home, device?.id ?? "", newer, 2);
      expect(readFileSync(join(copyDir, "knowledge", "notes.md"), "utf8")).toBe("newer copy\n");
      expect(existsSync(join(workDir, "standby", "copy-old"))).toBe(false);
      keep(
        "work-copy-hello.json",
        JSON.stringify(await copyHello(home, device?.id ?? ""), null, 2),
      );

      const sddl = ps<string>("(Get-Acl -LiteralPath $env:WORK_DIR).Sddl", { WORK_DIR: workDir });
      keep("work-folder-access.txt", sddl);
      expect(onlyOwnerReaches(readAccessList(sddl), me.sid)).toBe(true);

      // A run that crashed starts again on the task's next minute and reaches the home again.
      const [crashed] = workRunProcesses();
      if (!crashed) throw new Error("no work run is running");
      const contacts = home.reached.length;
      execFileSync("taskkill", ["/PID", String(crashed.pid), "/T", "/F"], { stdio: "ignore" });
      await expect
        .poll(() => workRunProcesses().filter((run) => run.pid !== crashed.pid).length, {
          timeout: 180_000,
        })
        .toBe(1);
      await expect.poll(() => home.reached.length, { timeout: 120_000 }).toBeGreaterThan(contacts);
      // The copy the killed run kept opens as it was when it started again.
      await expect
        .poll(async () => (await copyHello(home, device?.id ?? "").catch(() => null))?.seq, {
          timeout: 120_000,
        })
        .toBe(2);
      expect(readFileSync(join(copyDir, "knowledge", "notes.md"), "utf8")).toBe("newer copy\n");
      keep("work-task-after-crash.json", JSON.stringify(runTask(label), null, 2));

      // The home removes it: the run forgets the grant and takes its task away.
      home.remove(device?.id ?? "");
      await expect.poll(() => runTask(label), { timeout: 120_000 }).toBe(null);
      await expect.poll(() => new JoinedHome(workDir).read(), { timeout: 60_000 }).toBeNull();
      await expect.poll(() => workRunProcesses().length, { timeout: 60_000 }).toBe(0);
    } finally {
      if (consolePid) closeProcessTree(consolePid);
      await home.close();
    }
  });

  await test.step("the window joins a home by its pasted link and sets up the same Task Scheduler work, which leaves when the home removes it; asked to approve secret uses, it says it needs Windows Hello and keeps no key", async () => {
    const dataDir = join(appData, "infinitary");
    const workDir = join(dataDir, "work");
    const label = serviceLabel("release");
    const home = await standInHome({ anotherComputer: true, asksApproval: true });
    const launched = await launchInstalled({ ownDataDir: dataDir });
    try {
      const { link } = home.pairing.invite({ kind: "mac", at: `127.0.0.1:${home.port}` });
      await joinReady(launched.page);
      const [started] = runProcesses();
      if (!started) throw new Error("the window's command is not running");
      await joinByLink(launched.page, link);
      await expect.poll(() => home.pairing.list().length, { timeout: 120_000 }).toBe(1);
      const [device] = home.pairing.list();
      keep("window-join-device.json", JSON.stringify(device, null, 2));
      expect(device?.kind).toBe("mac");
      // The window's join answers first, and the window sets this PC's work
      // up once it is a view (`setUpWork`); the work run names the home once
      // it reaches it.
      await expect
        .poll(() => new JoinedHome(workDir).read(), { timeout: 120_000 })
        .toMatchObject({ name: "MacBook Pro" });
      await expect.poll(() => runTask(label)?.state, { timeout: 120_000 }).toBe("Running");
      const task = runTask(label);
      keep("window-work-task.json", JSON.stringify(task, null, 2));
      expect(task?.execute.toLowerCase()).toBe(executable.toLowerCase());
      expect(task?.arguments).toBe("work run --background");
      expect(task?.logonType).toBe("Interactive");
      await expect.poll(() => home.reached, { timeout: 120_000 }).toContain(device?.id);
      // The run the window started has gone while the joined work run reaches the home, before
      // any cleanup below could stop it.
      await expect
        .poll(() => runProcesses().map((run) => run.pid), { timeout: 60_000 })
        .not.toContain(started.pid);
      // No run of this computer's own first mate is left at all, a later one included.
      expect(runProcesses()).toEqual([]);
      expect(workRunProcesses().length).toBe(1);
      // And that work run answers the home now, not only once before: a read-only ask it answers
      // over its current contact.
      await expect
        .poll(async () => (await copyHello(home, device?.id ?? "").catch(() => null)) !== null, {
          timeout: 60_000,
        })
        .toBe(true);
      if (evidence) screenshot(join(evidence, "window-joined.png"));
      // INF-10078's approved plan, part windows-hello-approver: the home asks this
      // PC to approve secret uses; its Windows Hello bindings load and answer, and
      // this check's machine has no Windows Hello set up, so the PC offers no key
      // and says so rather than asking for the Windows password.
      await expect.poll(() => home.enrolls.length, { timeout: 120_000 }).toBeGreaterThan(0);
      keep("window-secret-approver.json", JSON.stringify(home.enrolls, null, 2));
      // Each read while the home asks offers again, so the count is not fixed; every offer says why it keeps no key.
      for (const offer of home.enrolls)
        expect(offer).toEqual({
          device: expect.any(String),
          label: expect.any(String),
          cannot: "windows-hello",
        });

      home.remove(device?.id ?? "");
      await expect.poll(() => runTask(label), { timeout: 120_000 }).toBe(null);
      await expect.poll(() => new JoinedHome(workDir).read(), { timeout: 60_000 }).toBeNull();
      await expect.poll(() => workRunProcesses().length, { timeout: 60_000 }).toBe(0);
      // The window, a view of that home since the join, hears it was removed
      // and leaves as Leave does (docs/view.md, "Removed at the other Mac").
      await expect
        .poll(() => new JoinedHome(join(dataDir, "joined")).read(), { timeout: 60_000 })
        .toBeNull();
      await startedAgainBesideCommand(launched);
      if (evidence) screenshot(join(evidence, "window-left-started-again.png"));
    } finally {
      await launched.close();
      await home.close();
      await closeWindowsLeft();
      // The window started the command with no window as it opened: ask it to stop.
      if (runProcesses().length > 0) {
        requestRunStop(dataDir);
        await expect.poll(() => runProcesses().length, { timeout: 120_000 }).toBe(0);
      }
    }
  });

  await test.step("the window joins a home by its address across a handshake as slow as a network's with Windows' own ssh.exe, which reads the server's check line and signs in with the person's key; a port nobody answers reads as SSH off, and the PC offers no add by address", async () => {
    const serverDir = process.env.INFINITARY_WINDOWS_SSHD;
    if (!serverDir) throw new Error("windows.yml named no SSH server (INFINITARY_WINDOWS_SSHD)");
    const dataDir = join(appData, "infinitary");
    const workDir = join(dataDir, "work");
    const label = serviceLabel("release");
    const user = userInfo().username;
    const home = await standInHome({ anotherComputer: true });
    // The home's data folder, where the join's fixed command finds its door
    // as it finds an open Infinitary's on a Mac or a Linux computer.
    const homeData = scratchDir("infinitary-windows-door-");
    const door = await PhoneDoor.open({
      dir: join(homeData, PHONE_DOOR_FOLDER),
      invite: () => home.pairing.invite({ kind: "mac", at: `127.0.0.1:${home.port}` }),
      listening: () => home.connection.settled(),
    });
    const sshd = await startLoopbackSshd({
      serverDir,
      bash: join(gitRoot, "bin", "bash.exe"),
      dataDir: homeData,
      user,
      // Outside issue #735: across 10 ms or more, Windows' own ssh-keyscan.exe waited out its
      // whole timeout and the join refused the server; a loopback connect never showed it.
      handshakeDelayMs: 100,
    });
    const launched = await launchInstalled({ ownDataDir: dataDir });
    try {
      // ssh -V says its version on stderr.
      const version = spawnSync(systemSshTool("ssh"), ["-V"], { encoding: "utf8" });
      keep("windows-ssh-version.txt", `${version.stdout}${version.stderr}`);
      await joinReady(launched.page);
      // A Windows PC's own ssh keeps no control connection, so its first mate adds no computer by
      // its address and Devices offers only the link and the command (docs/windows.md).
      const addresses = await launched.page.evaluate(() => window.infinitary.devices.addresses());
      expect(addresses.addsByAddress).toBe(false);

      // Nothing listens at that port: ssh.exe and the port probe are refused, and the join says SSH
      // is off there.
      const nobody = `ssh://${user}@127.0.0.1:${await claimedPort()}`;
      const refused = await launched.page.evaluate(
        (address) => window.infinitary.devices.joinAt(address),
        nobody,
      );
      keep("address-join-refused.json", JSON.stringify(refused, null, 2));
      expect(refused).toEqual({ refused: "remote-login-off" });

      // The first ask reads the server's key with ssh.exe and asks for the person's yes on its
      // check line before any sign-in: the line names the key Windows' ssh-keygen made there.
      // ssh-keyscan.exe cannot finish the key exchange this server picks, as every OpenSSH server
      // from 8.5 on does, so the PC never runs it (hostKey.ts).
      const asking = Date.now();
      const asked = await launched.page.evaluate(
        (address) => window.infinitary.devices.joinAt(address),
        sshd.address,
      );
      keep(
        "address-join-confirm.json",
        JSON.stringify({ ...asked, answeredInMs: Date.now() - asking }, null, 2),
      );
      if (!("asks" in asked) || asked.asks !== "confirm")
        throw new Error(`the join asked no check line: ${JSON.stringify(asked)}`);
      expect(sshd.fingerprint).not.toBe("");
      expect(asked.line).toContain(sshd.fingerprint);
      // The yes: ssh.exe signs in with the person's own key, runs the fixed command there, and the
      // home's door answers a one-use link, which the window keeps out of the page.
      const held = await launched.page.evaluate(
        ([address, line]) => window.infinitary.devices.joinAt(address, { confirm: line }),
        [sshd.address, asked.line] as const,
      );
      keep("address-join-held.json", JSON.stringify(held, null, 2));
      expect(held).toMatchObject({ asks: "join", runsWork: true });
      if (evidence) screenshot(join(evidence, "address-join-asks.png"));
      // Joining starts the window over, so its answer may never return to this page.
      await unlessReplaced(
        launched.page.evaluate(() => {
          void window.infinitary.devices.joinHeld("join");
        }),
        undefined,
      );
      await expect.poll(() => home.pairing.list().length, { timeout: 120_000 }).toBe(1);
      const [device] = home.pairing.list();
      keep("address-join-device.json", JSON.stringify(device, null, 2));
      expect(device?.kind).toBe("mac");
      await expect
        .poll(() => new JoinedHome(workDir).read(), { timeout: 120_000 })
        .toMatchObject({ name: "MacBook Pro" });
      await expect.poll(() => runTask(label)?.state, { timeout: 120_000 }).toBe("Running");
      await expect.poll(() => home.reached, { timeout: 120_000 }).toContain(device?.id);
      if (evidence) screenshot(join(evidence, "address-joined.png"));

      home.remove(device?.id ?? "");
      await expect.poll(() => runTask(label), { timeout: 120_000 }).toBe(null);
      await expect.poll(() => new JoinedHome(workDir).read(), { timeout: 60_000 }).toBeNull();
      await expect.poll(() => workRunProcesses().length, { timeout: 60_000 }).toBe(0);
      await expect
        .poll(() => new JoinedHome(join(dataDir, "joined")).read(), { timeout: 60_000 })
        .toBeNull();
      await startedAgainBesideCommand(launched);
      if (evidence) screenshot(join(evidence, "address-left-started-again.png"));
    } finally {
      keep("address-join-sshd.log", sshd.log());
      await launched.close();
      await sshd.close();
      door.close();
      await home.close();
      await closeWindowsLeft();
      if (runProcesses().length > 0) {
        requestRunStop(dataDir);
        await expect.poll(() => runProcesses().length, { timeout: 120_000 }).toBe(0);
      }
    }
  });

  await test.step("the window joins a throwaway home on another computer by its pasted link, runs its work over the network, and leaves when that home removes it", async () => {
    // Only a run asked with such a link (windows.yml's `home_link`); the
    // home on the other computer drives the rest and removes this PC.
    const link = process.env.INFINITARY_WINDOWS_HOME_LINK?.trim();
    if (!link) return;
    const dataDir = join(appData, "infinitary");
    const workDir = join(dataDir, "work");
    const label = serviceLabel("release");
    const launched = await launchInstalled({ ownDataDir: dataDir });
    try {
      // Whether this PC reaches that home at all, apart from the app: a
      // network that keeps the two apart reads here, not as a refused join.
      keep("network-reach.txt", await reaches(new URL(link).searchParams.get("at") ?? ""));
      // The window's own command must be known before the link is used once, as above.
      await joinReady(launched.page);
      // A refusal answers on this page; a join starts the window over, so
      // its answer never returns.
      const answer = await Promise.race([
        launched.page
          .evaluate((text) => window.infinitary.devices.join(text), link)
          .then((outcome) => JSON.stringify(outcome))
          .catch((error: unknown) => `the window started over: ${String(error)}`),
        new Promise<string>((resolve) =>
          setTimeout(() => resolve("the join had not answered in three minutes"), 180_000),
        ),
      ]);
      keep("network-join-answer.txt", answer);
      await expect
        .poll(() => new JoinedHome(workDir).read(), { timeout: 180_000, message: answer })
        .not.toBeNull();
      // What the PC joined, never its grant's own key, certificate or the home's pin.
      const joined = new JoinedHome(workDir).read();
      keep(
        "network-joined-home.json",
        JSON.stringify(
          joined && {
            name: joined.name,
            joinedAt: joined.joinedAt,
            at: joined.grant.at,
            kind: joined.grant.kind,
            deviceId: joined.grant.deviceId,
            onHomeMac: joined.grant.onHomeMac,
          },
          null,
          2,
        ),
      );
      await expect.poll(() => runTask(label)?.state, { timeout: 120_000 }).toBe("Running");
      keep("network-work-task.json", JSON.stringify(runTask(label), null, 2));
      if (evidence) screenshot(join(evidence, "network-joined.png"));
      // That home reads this PC and then removes it, which ends the work here.
      await expect.poll(() => new JoinedHome(workDir).read(), { timeout: 10 * 60_000 }).toBeNull();
      await expect.poll(() => runTask(label), { timeout: 120_000 }).toBe(null);
      await expect.poll(() => workRunProcesses().length, { timeout: 60_000 }).toBe(0);
    } finally {
      await launched.close();
      if (runProcesses().length > 0) {
        requestRunStop(dataDir);
        await expect.poll(() => runProcesses().length, { timeout: 120_000 }).toBe(0);
      }
    }
  });
}

/**
 * Waits until the window accepts a pasted link (the review of INF-5409): it started the command
 * through Task Scheduler as it opened, which answers before the run begins, and Paste its link is
 * accepted only once that run has welcomed the window as its own, so the join stops that run
 * rather than leaving it beside the view. The link is then used once.
 */
async function joinReady(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.infinitary.devices.followAdded()), {
      timeout: 120_000,
    })
    .toMatchObject({ pastes: true });
}

/**
 * Removed at the home, the window that joined from beside the command it started leaves as Leave
 * does, which there starts the app again in a new process (docs/run.md, "The window starts it"):
 * the window's own program ends, and the new launch starts the command again through Task
 * Scheduler and opens its window beside it.
 */
async function startedAgainBesideCommand(left: InstalledApp): Promise<void> {
  await expect.poll(() => stillRunning([left.process.pid ?? -1]), { timeout: 60_000 }).toEqual([]);
  await expect
    .poll(() => runTask(runLabelOf("release"))?.state, { timeout: 120_000 })
    .toBe("Running");
  await expect.poll(() => runProcesses().length, { timeout: 60_000 }).toBe(1);
  await expect
    .poll(() => appWindows().filter((pid) => showsWindow(pid)).length, { timeout: 60_000 })
    .toBe(1);
}

/** Each running Infinitary.exe something else started that is neither the command nor a work run. */
function appWindows(): number[] {
  const commands = new Set([...runProcesses(), ...workRunProcesses()].map((run) => run.pid));
  return topAppProcesses()
    .map((app) => app.pid)
    .filter((pid) => !commands.has(pid));
}

/**
 * Closes the windows no launch of this check holds, such as one the app opened again on its own,
 * which would otherwise answer the next launch on the same data folder in its place.
 */
async function closeWindowsLeft(): Promise<void> {
  for (const pid of appWindows()) closeProcessTree(pid);
  await expect.poll(() => appWindows(), { timeout: 30_000 }).toEqual([]);
}

/**
 * A home on this PC's loopback, standing in another Windows account's
 * Infinitary, as a Mac home stands in another macOS user in run-work.spec.ts:
 * its own account is never this one unless `ownSid` names it. `reached` lists each computer that
 * reached it to take its work, once per contact.
 */
async function standInHome(
  options: { ownSid?: string; anotherComputer?: boolean; asksApproval?: boolean } = {},
) {
  const ownSid = options.ownSid ?? "S-1-5-21-1000000000-1000000000-1000000000-1999";
  const port = await claimedPort();
  const pairing = new DevicePairing({
    dir: join(scratchDir("infinitary-windows-home-"), "devices"),
    onProblem: () => {},
    interfaces: () => ({}),
    port,
    ownSid: () => ownSid,
    // Reached on this PC's loopback, a window joins as a second app here,
    // which only controls; a home on another computer pairs it as one that
    // runs work (`joinedKind`, docs/devices.md, "Joining").
    ...(options.anotherComputer ? { joinsFromAnotherMac: true } : {}),
  });
  /** What a window offered `inf:secrets:enroll` while the home asked it to approve secret uses. */
  const enrolls: unknown[] = [];
  const connection = startConnection({
    dispatch: (async (channel, rawArgs) => {
      // As the captain's switch on its Devices row does (`ask-phone`): the next read answers `asked`.
      if (options.asksApproval && channel === "inf:secrets:approvals")
        return {
          availability: "available",
          home: "stand-in-home",
          device: null,
          offered: false,
          asked: true,
          waiting: [],
        };
      if (options.asksApproval && channel === "inf:secrets:enroll") {
        enrolls.push((rawArgs as unknown[])[0]);
        return null;
      }
      throw new Error(`Rejected ${channel}`);
    }) as CoreDispatch,
    events: new CoreEventBus(),
    devices: pairing,
    port,
    name: () => "MacBook Pro",
  });
  const reached: string[] = [];
  connection.onWorkDevice((contact) => {
    if (contact.contact === "in-reach") reached.push(contact.deviceId);
  });
  await connection.settled();
  return {
    port,
    pairing,
    reached,
    enrolls,
    connection,
    // Losing its last computer, a home with no local door gives the goodbye 2 seconds and stops
    // listening. One blocking Task Scheduler reading here, in the home's own process, took 2.6
    // (batch run 51742255954), and the PC's run never heard. A farewell keeps the home
    // listening, so a run that missed the goodbye hears it as it dials again.
    remove: (deviceId: string) => pairing.remove(deviceId, { farewell: true }),
    close: async () => {
      await connection.close();
      pairing.dispose();
    },
  };
}

const COPY_STREAM = randomUUID();

/** A full copy of `files`, sent to `deviceId` as a home sends one: each file's blob, then the copy. */
async function sendFullCopy(
  home: Awaited<ReturnType<typeof standInHome>>,
  deviceId: string,
  files: Record<string, string>,
  seq: number,
): Promise<void> {
  const named = Object.entries(files).map(([path, text]) => {
    const data = Buffer.from(text, "utf8");
    return {
      path,
      data,
      size: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    };
  });
  for (const file of named)
    await home.connection.ask(deviceId, STANDBY_PIECE_ORDER, [
      { sha256: file.sha256, size: file.size, offset: 0, data: file.data.toString("base64") },
    ]);
  const placed = await home.connection.ask(deviceId, STANDBY_FULL_ORDER, [
    {
      stream: COPY_STREAM,
      seq,
      at: Date.now(),
      part: 0,
      last: true,
      files: named.map(({ path, size, sha256 }) => ({ path, size, sha256 })),
    },
  ]);
  expect(placed).toEqual({ ok: true });
}

/** What the copy on `deviceId` says it holds. */
async function copyHello(home: Awaited<ReturnType<typeof standInHome>>, deviceId: string) {
  return standbyHelloSchema.parse(await home.connection.ask(deviceId, STANDBY_HELLO_ORDER, []));
}

function reaches(at: string): Promise<string> {
  const split = at.lastIndexOf(":");
  const host = at.slice(0, split).replace(/^\[|\]$/g, "");
  const port = Number(at.slice(split + 1));
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 10_000 });
    const done = (words: string) => {
      socket.destroy();
      resolve(`${at}: ${words}`);
    };
    socket.once("connect", () => done("opened"));
    socket.once("timeout", () => done("no answer within ten seconds"));
    socket.once("error", (error) => done(`refused: ${error.message}`));
  });
}

/** Ends a process and every program under it; it may already have ended. */
function closeProcessTree(pid: number): void {
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } catch {}
}
