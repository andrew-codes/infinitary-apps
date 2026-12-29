import { createHash, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as m from "@shared/i18n/messages.generated";
import type { UpdateChannel } from "@shared/update";
import type { BuildDownload } from "./releaseBuilds";
import {
  readUpdateMarker,
  UPDATE_CHANNEL_MARKER,
  type UpdateChannelMarker,
} from "./updateChannels";
import { downloadFromSources } from "./updateSource";

/**
 * Why an update did not install, in words the update panel shows as they
 * are. Nothing was replaced when one is thrown.
 */
export class UpdateInstallProblem extends Error {
  override name = "UpdateInstallProblem";
}

/** A download whose bytes did not match the published SHA-256: nothing of it is kept. */
export class UpdateChecksumProblem extends UpdateInstallProblem {
  override name = "UpdateChecksumProblem";
}

/** A download this computer could not write: another place would fail the same way. */
class UpdateWriteProblem extends UpdateInstallProblem {}

export type DownloadCheckedOptions = {
  /** Each count of bytes as they arrive, with the size the server said, if any. */
  onProgress?: (received: number, total?: number) => void;
  /** Stops the download, which then throws, leaving nothing of it. */
  signal?: AbortSignal;
};

/**
 * Downloads an offered build to `file` and keeps it only when its bytes
 * match the builds file's published SHA-256 (docs/alpha.md "Builds by
 * system and chip"): a download that fails, stops partway or does not
 * match is removed, and the problem says which.
 */
export async function downloadChecked(
  fetchImpl: typeof fetch,
  download: BuildDownload,
  file: string,
  options: DownloadCheckedOptions = {},
): Promise<void> {
  let response: Response;
  try {
    response = await fetchImpl(download.url, {
      headers: { "User-Agent": "infinitary" },
      redirect: "follow",
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch {
    throw new UpdateInstallProblem(m.updateDownloadUnreachable());
  }
  if (!response.ok || !response.body) {
    throw new UpdateInstallProblem(m.updateDownloadRefused({ status: String(response.status) }));
  }
  const hash = createHash("sha256");
  const length = Number(response.headers.get("content-length"));
  const total = Number.isSafeInteger(length) && length > 0 ? length : undefined;
  let received = 0;
  const hashing = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      received += chunk.length;
      options.onProgress?.(received, total);
      done(null, chunk);
    },
  });
  const written = createWriteStream(file, { mode: 0o600 });
  try {
    await pipeline(
      Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
      hashing,
      written,
      { signal: options.signal ?? new AbortController().signal },
    );
  } catch (caught) {
    // Windows keeps a removed file's name until it is closed, and the next try writes this one.
    if (!written.closed) await new Promise<void>((done) => written.once("close", () => done()));
    await rm(file, { force: true });
    const { code, syscall } = caught as NodeJS.ErrnoException;
    if (code === "EACCES" || code === "EROFS" || code === "EPERM")
      throw new UpdateWriteProblem(m.updateDownloadNoWrite({ folder: dirname(file) }));
    // Node's fetch wraps a network failure, so a bare system call here is the disk's.
    throw new (syscall ? UpdateWriteProblem : UpdateInstallProblem)(m.updateDownloadStopped());
  }
  if (hash.digest("hex") !== download.sha256) {
    await rm(file, { force: true });
    throw new UpdateChecksumProblem(m.updateDownloadChecksum());
  }
}

/**
 * Downloads this copy's own update as `downloadChecked` does, from our host
 * or, when it crawls or fails, from GitHub's copy of the same file
 * (`updateSource.ts`). The published SHA-256 decides either way.
 */
export function downloadUpdate(
  fetchImpl: typeof fetch,
  download: BuildDownload,
  file: string,
): Promise<void> {
  return downloadFromSources({
    url: download.url,
    signal: new AbortController().signal,
    fetchImpl,
    download: (url, signal, onReceived) =>
      downloadChecked(fetchImpl, { ...download, url }, file, {
        signal,
        onProgress: (bytes, total) => onReceived({ bytes, ...(total ? { total } : {}) }),
      }),
    failure: (error) =>
      error instanceof UpdateChecksumProblem
        ? "mismatch"
        : error instanceof UpdateWriteProblem
          ? "computer"
          : "source",
  });
}

/**
 * Remembers the channel an update was installed from, for the version it
 * installed, so an alpha installation that took a stable version stays on
 * alpha (docs/alpha.md "Update channels"). The marker holds only while
 * that version runs, unless the person chose this channel in Settings: a
 * chosen channel names no version, and an update from it keeps it so.
 */
export async function rememberUpdateChannel(
  dataRoot: string,
  channel: UpdateChannel,
  version: string,
): Promise<void> {
  const chosen = readUpdateMarker(dataRoot);
  if (chosen && chosen.version === undefined && chosen.channel === channel) return;
  const marker: UpdateChannelMarker = { schemaVersion: 1, channel, version };
  await replaceChannelMarker(dataRoot, `${JSON.stringify(marker)}\n`);
}

/**
 * Saves the channel a person chose in Settings (docs/alpha.md "Update
 * channels"). It names no version, so it holds through every later
 * version, installed by the app or by hand, until the person chooses again.
 */
export async function chooseUpdateChannel(dataRoot: string, channel: UpdateChannel): Promise<void> {
  await mkdir(dataRoot, { recursive: true });
  const marker: UpdateChannelMarker = { schemaVersion: 1, channel };
  await replaceChannelMarker(dataRoot, `${JSON.stringify(marker)}\n`);
}

/** Writes the marker whole, through a file beside it, so a reader never sees half of it. */
async function replaceChannelMarker(dataRoot: string, text: string): Promise<void> {
  const path = join(dataRoot, UPDATE_CHANNEL_MARKER);
  const temporary = `${path}.${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(temporary, text);
    await rename(temporary, path);
  } catch (caught) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw caught;
  }
}

/**
 * The channel marker's text as it is now, for an update that may have to
 * put it back; null only when there is none. A marker that cannot be read
 * throws, so nothing replaces what could not be kept.
 */
export async function readChannelMarker(dataRoot: string): Promise<string | null> {
  try {
    return await readFile(join(dataRoot, UPDATE_CHANNEL_MARKER), "utf8");
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw caught;
  }
}

/** Puts back the marker `readChannelMarker` read, or takes it away when there was none. */
export async function restoreChannelMarker(
  dataRoot: string,
  earlier: string | null,
): Promise<void> {
  if (earlier === null) await rm(join(dataRoot, UPDATE_CHANNEL_MARKER), { force: true });
  else await replaceChannelMarker(dataRoot, earlier);
}
