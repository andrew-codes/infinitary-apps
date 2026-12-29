import { PUBLIC_RELEASE_NAMES, releaseSource } from "./releaseSource";

/**
 * The two places an update's file downloads from (docs/alpha.md, "An update
 * that crawls"): our download host first, then the same release's file on
 * GitHub when our host crawls, stops or cannot be reached. Feeds and
 * checksums come from our host alone, so a caller checks every file against
 * the checksum our feed published, whichever place sent it.
 */

/** Bytes a second under which a download crawls: a 450 MB update would take over 30 minutes. */
export const CRAWL_BYTES_PER_SECOND = 250_000;
/** How long a download stays under that speed before the other place is tested. */
export const CRAWL_SECONDS = 30;
/** The most one test reads, and the longest it takes. */
export const TEST_BYTES = 2_000_000;
export const TEST_SECONDS = 15;
/** How many times faster the other place must be, since a move starts the file again. */
export const TIMES_FASTER = 3;
/** How long a download that stayed goes on before the other place is tested again. */
export const TEST_AGAIN_SECONDS = 600;

/** A longer gap between two looks at the speed is a computer that slept, not a download that crawled. */
const SLEPT_SECONDS = 5;

const ASSET = /^releases\/(v[0-9A-Za-z.-]+)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;

/** The same release file's address on GitHub, or null for any address that is not a release file on our host. */
export function githubTwin(address: string): string | null {
  if (!address.startsWith(releaseSource.downloadBase)) return null;
  const [, tag, name] = ASSET.exec(address.slice(releaseSource.downloadBase.length)) ?? [];
  if (!tag || !name) return null;
  return `https://github.com/${PUBLIC_RELEASE_NAMES.repo}/releases/download/${tag}/${name}`;
}

/** How far a download has got, with the file's size when the server said it. */
export type Received = { bytes: number; total?: number };

/**
 * Whether to leave a download for the other place: it is at least
 * `TIMES_FASTER` as fast, and it finishes the whole file before the rest of
 * this one would arrive.
 */
export function worthMoving(options: {
  speed: number;
  otherSpeed: number;
  received: Received;
}): boolean {
  const { speed, otherSpeed, received } = options;
  if (otherSpeed <= 0 || otherSpeed < speed * TIMES_FASTER) return false;
  if (received.total === undefined || speed <= 0) return true;
  return received.total / otherSpeed < (received.total - received.bytes) / speed;
}

/** Why one place's download failed: the place itself, bytes that are not the published file, or this computer. */
export type DownloadFailure = "source" | "mismatch" | "computer";

export type SourcesOptions = {
  /** The file's published address on our host. */
  url: string;
  signal: AbortSignal;
  /**
   * Downloads the whole file from an address and checks it against the
   * published checksum. It starts from nothing each time, leaves nothing
   * when it fails, and settles soon after its signal aborts.
   */
  download: (
    url: string,
    signal: AbortSignal,
    onReceived: (received: Received) => void,
  ) => Promise<void>;
  failure: (error: unknown) => DownloadFailure;
  /** Reads the start of the file for a speed test. */
  fetchImpl: typeof fetch;
};

/** Bytes a second an address answers with, asking included; 0 when it does not answer. */
async function testSpeed(
  fetchImpl: typeof fetch,
  url: string,
  signal: AbortSignal,
): Promise<number> {
  const over = new AbortController();
  const timer = setTimeout(() => over.abort(), TEST_SECONDS * 1000);
  const started = performance.now();
  let bytes = 0;
  try {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": "infinitary", Range: `bytes=0-${TEST_BYTES - 1}` },
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.any([signal, over.signal]),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return 0;
    }
    const reader = response.body.getReader();
    while (bytes < TEST_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
    }
    // A server that ignored the range would go on sending the whole file.
    if (bytes >= TEST_BYTES) await reader.cancel();
  } catch {
    // What arrived before the time ran out still says how fast it was.
    if (!over.signal.aborted) return 0;
  } finally {
    clearTimeout(timer);
  }
  return bytes / Math.max((performance.now() - started) / 1000, 0.001);
}

/**
 * Watches one download's speed, and calls `move` once the other place is
 * worth moving to. Returns what stops the watch and any test under way.
 */
function watchSpeed(options: {
  received: () => Received;
  test: (signal: AbortSignal) => Promise<number>;
  move: () => void;
}): () => void {
  const stopped = new AbortController();
  /** The bytes at each look, one a second, the oldest `CRAWL_SECONDS` before the newest. */
  let looks = [options.received().bytes];
  let lookedAt = performance.now();
  let testing = false;
  let testAgainAt = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    const { bytes } = options.received();
    if (now - lookedAt > SLEPT_SECONDS * 1000) looks = [];
    lookedAt = now;
    looks.push(bytes);
    if (looks.length > CRAWL_SECONDS + 1) looks.shift();
    if (testing || now < testAgainAt || looks.length <= CRAWL_SECONDS) return;
    const speed = (bytes - (looks[0] ?? bytes)) / CRAWL_SECONDS;
    if (speed >= CRAWL_BYTES_PER_SECOND) return;
    testing = true;
    void options.test(stopped.signal).then((otherSpeed) => {
      if (stopped.signal.aborted) return;
      testing = false;
      testAgainAt = performance.now() + TEST_AGAIN_SECONDS * 1000;
      const received = options.received();
      // A download that picked up during the test is judged by its better speed.
      const during = (received.bytes - bytes) / Math.max((performance.now() - now) / 1000, 1);
      if (worthMoving({ speed: Math.max(speed, during), otherSpeed, received })) options.move();
    });
  }, 1000);
  return () => {
    clearInterval(timer);
    stopped.abort();
  };
}

/**
 * Downloads a release file from our host, moving to GitHub's copy when our
 * host crawls and GitHub is clearly faster, or at once when our host fails.
 * GitHub is held to the same rule, with one way back to our host, and there
 * the file stays: a download never goes back and forth. When our host failed
 * and GitHub's copy does not finish either, our host's own failure is thrown,
 * unless GitHub sent the whole file and it was not the published one.
 */
export async function downloadFromSources(options: SourcesOptions): Promise<void> {
  const twin = githubTwin(options.url);
  const places = twin ? [options.url, twin, options.url] : [options.url];
  let hostFailure: { error: unknown } | undefined;
  for (const [at, url] of places.entries()) {
    const next = places[at + 1];
    const moved = new AbortController();
    let received: Received = { bytes: 0 };
    const stopWatching = next
      ? watchSpeed({
          received: () => received,
          test: (signal) => testSpeed(options.fetchImpl, next, signal),
          move: () => moved.abort(),
        })
      : undefined;
    try {
      await options.download(url, AbortSignal.any([options.signal, moved.signal]), (now) => {
        received = now;
      });
      return;
    } catch (error) {
      if (options.signal.aborted || !next) throw error;
      if (moved.signal.aborted) continue;
      const failure = options.failure(error);
      if (failure === "computer") throw error;
      if (url === twin) {
        if (hostFailure) throw failure === "mismatch" ? error : hostFailure.error;
      } else {
        // Our host's own file not matching its own checksum is a refusal, as it always was.
        if (failure === "mismatch") throw error;
        hostFailure = { error };
      }
    } finally {
      stopWatching?.();
    }
  }
}
