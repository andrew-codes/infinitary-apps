import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { UPDATE_PROBLEMS } from "../../shared/updateWords";
import { appPathsFor } from "../paths";
import {
  cleanUpdateError,
  MacUpdateNoAnswer,
  MacUpdateNotStaged,
  type UpdateFailureLine,
  UpdateFailureRecord,
  updateFailureRecordAt,
} from "./macUpdateFailures";
import {
  createMacUpdateChecker,
  type MacUpdateDriver,
  MacUpdateProblem,
  saveMacUpdateChannel,
} from "./macUpdates";
import { releaseSource } from "./releaseSource";

// The captain's "why would it not go through by itself?": a MacBook's app failed to follow
// its home and nothing on disk said why. Each failed try now keeps its own error on the
// computer that tried, and the words it says name what its error's typed facts say.

const offer = (version: string) => ({ version, releaseUrl: releaseSource.releaseUrl(version) });

/** Errors as the updater library and Electron's network stack shape them. */
const dropped = () => new Error("net::ERR_CONNECTION_RESET");
function httpError(status: number): Error {
  // builder-util-runtime's HttpError: its status and code, its message the response's lines.
  return Object.assign(
    new Error(
      `${status} Service Unavailable\n"method: GET url: https://releases.example.com/Infinitary-0.8.4-mac.zip?X-Amz-Signature=abc123&X-Amz-Credential=key"\nHeaders: {"set-cookie": "session=s3cr3t", "x-request-id": "req-77"}`,
    ),
    { statusCode: status, code: `HTTP_ERROR_${status}` },
  );
}
const checksum = () =>
  Object.assign(new Error("sha512 checksum mismatch, expected aaa, got bbb"), {
    code: "ERR_CHECKSUM_MISMATCH",
  });

function checker(version = "0.8.3") {
  const dataRoot = scratchDir("inf-mac-update-failures-");
  saveMacUpdateChannel(dataRoot, "stable");
  const driver = {
    installation: { kind: "direct" as const },
    check: vi.fn<MacUpdateDriver["check"]>(async () => offer("0.8.4")),
    checkVersion: vi.fn<NonNullable<MacUpdateDriver["checkVersion"]>>(async (exact) =>
      offer(exact),
    ),
    download: vi.fn<MacUpdateDriver["download"]>(async () => {}),
    install: vi.fn<MacUpdateDriver["install"]>(async () => {}),
  };
  const updates = createMacUpdateChecker({
    currentVersion: version,
    dataRoot,
    driver,
    releasesUrl: releaseSource.releasesUrl,
    openExternal: vi.fn(),
    now: () => Date.UTC(2026, 11, 15, 21, 0, 0),
  });
  const { follow, installFollowed } = updates;
  if (!follow || !installFollowed) throw new Error("A direct Mac copy follows a version");
  const recordPath = appPathsFor(dataRoot).updateFailureRecordPath;
  return {
    updates,
    driver,
    follow,
    installFollowed,
    recordPath,
    record: () => updateFailureRecordAt(recordPath).read(),
  };
}

describe("a followed version whose try failed", () => {
  it("says it could not reach the download and keeps the network's own error when none of it arrived", async () => {
    const f = checker();
    f.driver.download.mockRejectedValueOnce(dropped());
    expect(await f.follow("0.8.4")).toEqual({ ok: false, failed: m.updateDownloadUnreachable() });
    expect(await f.record()).toEqual([
      {
        at: "2026-12-15T21:00:00.000Z",
        from: "0.8.3",
        version: "0.8.4",
        update: "followed",
        step: "download",
        kind: "unreachable",
        code: "net::ERR_CONNECTION_RESET",
        error: "net::ERR_CONNECTION_RESET",
      } satisfies UpdateFailureLine,
    ]);
  });

  it("says the download stopped once some of it arrived", async () => {
    const f = checker();
    f.driver.download.mockImplementationOnce(async (_offer, progress) => {
      progress(37);
      throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    });
    expect(await f.follow("0.8.4")).toEqual({ ok: false, failed: m.updateDownloadStopped() });
    expect(await f.record()).toMatchObject([
      { step: "download", kind: "stopped", code: "ECONNRESET", error: "read ECONNRESET" },
    ]);
  });

  it("says the archive could not be prepared when staging failed, keeping the native updater's words", async () => {
    const f = checker();
    f.driver.install.mockRejectedValueOnce(
      new MacUpdateNotStaged(
        "The operation couldn’t be completed. (SQRLZipArchiverErrorDomain error -1.)",
      ),
    );
    expect(await f.follow("0.8.4")).toEqual({ ok: true });
    expect(await f.installFollowed("0.8.4", () => true)).toEqual({
      ok: false,
      problem: m.updateMacNotStaged(),
    });
    expect(await f.record()).toEqual([
      expect.objectContaining({
        update: "followed",
        step: "install",
        kind: "not-staged",
        error: "The operation couldn’t be completed. (SQRLZipArchiverErrorDomain error -1.)",
      }),
    ]);
    expect((await f.record())[0]).not.toHaveProperty("code");
  });

  // A MacBook's row said Restarting with no end and nothing said what would finish it.
  it("says to quit and open the app again when macOS never answered the staging, and lets another try download anew", async () => {
    const f = checker();
    f.driver.install.mockRejectedValueOnce(new MacUpdateNoAnswer("No answer in 5 minutes."));
    expect(await f.follow("0.8.4")).toEqual({ ok: true });
    const answer = await f.installFollowed("0.8.4", () => true);
    expect(answer).toEqual({ ok: false, problem: m.updateMacNoAnswer(), reopen: true });
    expect(await f.updates.getStatus()).toMatchObject({
      phase: "error",
      problem: expect.stringContaining(
        "Quit Infinitary on the computer that was updating and open it again",
      ),
    });
    expect(await f.record()).toMatchObject([
      { step: "install", kind: "no-answer", error: "No answer in 5 minutes." },
    ]);
    expect(await f.follow("0.8.4")).toEqual({ ok: true });
    expect(f.driver.download).toHaveBeenCalledTimes(2);
  });

  it("keeps why its version's manifest could not be read, still saying only that", async () => {
    const f = checker();
    f.driver.checkVersion.mockRejectedValueOnce(new Error("net::ERR_NAME_NOT_RESOLVED"));
    expect(await f.follow("0.8.4")).toEqual({ ok: false, failed: UPDATE_PROBLEMS.checkFailed });
    expect(await f.record()).toMatchObject([
      { step: "read", kind: "unreachable", code: "net::ERR_NAME_NOT_RESOLVED" },
    ]);
  });
});

describe("this copy's own update whose try failed", () => {
  it("says the server's answer and keeps its response without the signed address or a cookie", async () => {
    const f = checker();
    f.driver.download.mockRejectedValueOnce(httpError(503));
    const answer = await f.updates.install();
    expect(answer).toEqual({ ok: false, problem: m.updateDownloadRefused({ status: "503" }) });
    expect((await f.updates.getStatus()).problem).toBe(m.updateDownloadRefused({ status: "503" }));
    const [line] = await f.record();
    expect(line).toMatchObject({
      update: "own",
      version: "0.8.4",
      step: "download",
      kind: "refused",
      status: 503,
      code: "HTTP_ERROR_503",
    });
    expect(line?.error).toContain("503 Service Unavailable");
    expect(line?.error).toContain("https://releases.example.com/Infinitary-0.8.4-mac.zip?[query]");
    expect(line?.error).toContain("req-77");
    expect(line?.error).not.toContain("abc123");
    expect(line?.error).not.toContain("s3cr3t");
    expect(line?.error).not.toContain("\n");
  });

  it("says the download did not match its checksum", async () => {
    const f = checker();
    f.driver.download.mockRejectedValueOnce(checksum());
    expect(await f.updates.install()).toEqual({ ok: false, problem: m.updateDownloadChecksum() });
    expect(await f.record()).toMatchObject([{ kind: "checksum", code: "ERR_CHECKSUM_MISMATCH" }]);
  });

  it("keeps the general words for an error that names nothing typed, and the record keeps the error", async () => {
    const f = checker();
    f.driver.download.mockRejectedValueOnce(new Error("The update offer changed."));
    expect(await f.updates.install()).toEqual({
      ok: false,
      problem: expect.stringContaining("The update could not be installed."),
    });
    expect(await f.record()).toMatchObject([
      { kind: "other", step: "download", error: "The update offer changed." },
    ]);
    expect((await f.record())[0]).not.toHaveProperty("code");
  });

  it("keeps nothing for words the host wrote itself or a try a channel change let go", async () => {
    const f = checker();
    f.driver.download.mockRejectedValueOnce(new MacUpdateProblem(UPDATE_PROBLEMS.unwritable));
    expect(await f.updates.install()).toEqual({ ok: false, problem: UPDATE_PROBLEMS.unwritable });

    const g = checker();
    g.driver.download.mockImplementationOnce(
      (_offer, _progress, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(new Error("net::ERR_ABORTED"))),
        ),
    );
    const install = g.updates.install();
    await vi.waitFor(() => expect(g.driver.download).toHaveBeenCalled());
    await g.updates.setChannel?.("alpha");
    expect((await install).ok).toBe(false);

    expect(await f.record()).toEqual([]);
    expect(await g.record()).toEqual([]);
  });
});

describe("an error's own words, as the record keeps them", () => {
  it("leaves out the updater's loopback server, an address's sign-in and query, and the home folder", () => {
    const home = "/Users/sam";
    const kept = cleanUpdateError(
      [
        "Squirrel could not read http://autoupdater:pa55@127.0.0.1:53412/9f8e7d6c5b4a.zip,",
        "nor https://sam:hunter2@mirror.example.com/a.zip?token=t0k3n,",
        "for /Users/sam/Library/Caches/infinitary-updater/pending/update.zip.",
        "Authorization: Basic YXV0b3VwZGF0ZXI6cGE1NQ==",
      ].join("\n"),
      home,
    );
    expect(kept).toBe(
      "Squirrel could not read [loopback address] nor https://mirror.example.com/a.zip?[query] for ~/Library/Caches/infinitary-updater/pending/update.zip. [redacted credential]",
    );
  });

  it("keeps at most 1,000 characters on one line", () => {
    const kept = cleanUpdateError(`${"x".repeat(1500)}\n${"y".repeat(10)}`, "/Users/sam");
    expect(kept).toHaveLength(1000);
    expect(kept.endsWith("…")).toBe(true);
  });
});

describe("the update failure record file", () => {
  it("keeps the newest lines in written order, 0600 in a 0700 folder", async () => {
    const folder = join(scratchDir("inf-update-failures-"), "logs");
    const record = new UpdateFailureRecord(join(folder, "update-failures.jsonl"), 3);
    const line = (n: number): UpdateFailureLine => ({
      at: new Date(n * 1000).toISOString(),
      from: "0.8.3",
      version: `0.8.${n}`,
      update: "own",
      step: "download",
      kind: "other",
      error: `try ${n}`,
    });
    for (const n of [1, 2, 3, 4, 5]) await record.append(line(n));
    expect((await record.read()).map((each) => each.error)).toEqual(["try 3", "try 4", "try 5"]);
    expect(readFileSync(record.path, "utf8").trim().split("\n")).toHaveLength(3);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(record.path).mode & 0o777).toBe(0o600);
  });
});
