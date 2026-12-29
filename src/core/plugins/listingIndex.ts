import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { type Listing, type ListingsView, readListingIndex } from "@shared/listings";
import { newestListed } from "@shared/newestListed";
import { STAR_PROJECT } from "@shared/releaseTracking";
import { z } from "zod";

/**
 * The public list of panels and runbooks people share, as this home reads it
 * (docs/personal-panels.md, "Adding a listed one"): one static file GitHub
 * serves from the `registry` branch, read once a day and whenever an add or
 * a person asks. The request is the same from every install - no account, no
 * identifier and no count (docs/sharing.md, "The shared list") - and what it
 * answered last stays on disk, so a start with no network still has it, and a
 * list that has not changed since is not sent again.
 */

const LISTINGS_URL = `https://raw.githubusercontent.com/${STAR_PROJECT}/registry/index.json`;

export const LISTINGS_REFRESH_MS = 24 * 60 * 60 * 1000;
/** A person waits on this read at an add's click, so a silent network gives up soon. */
const READ_TIMEOUT_MS = 10_000;
/** About twenty thousand listings; an answer past it is no index. */
const INDEX_BYTES_CAP = 16 * 1024 * 1024;

/** The name GitHub gives one version of the file, as its `ETag` header writes it. */
const ETAG = /^(?:W\/)?"[\x21\x23-\x7e]{1,200}"$/;

const keptSchema = z.object({
  readAt: z.number(),
  index: z.unknown(),
  etag: z.string().regex(ETAG).optional().catch(undefined),
});
type KeptFile = z.infer<typeof keptSchema>;
type Kept = KeptFile & { listings: Listing[] };

export type ListingIndexOptions = {
  /** The file the last answer is kept in; this reader is its one writer. */
  file: string;
  url?: string;
  fetchImpl?: typeof fetch;
  now: () => number;
  /** Hears each answer read, before whoever asked for it does (./addedListings.ts). */
  read?: (listings: readonly Listing[]) => Promise<void>;
};

/** One listing as an add takes it: the version, and the one commit it names. */
export type ListedVersion = {
  listing: Listing;
  version: Listing["versions"][number];
};

/** Why nothing is added: no answer within a day, one this app cannot read, or what the index says. */
export type NotListed = "out-of-reach" | "unreadable" | "unlisted" | "withdrawn" | "moved";
export type ListedAnswer = ListedVersion | { why: NotListed };

export class ListingIndex {
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private kept: Promise<Kept | null> | undefined;
  private state: ListingsView["state"] = "ready";
  private asking: Promise<void> | undefined;

  constructor(private readonly options: ListingIndexOptions) {
    this.url = options.url ?? LISTINGS_URL;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  /** Hands the last kept answer to `read` again, as at a start. */
  async hearKept(): Promise<void> {
    const kept = await this.last();
    if (kept) await this.options.read?.(kept.listings);
  }

  /** The daily read: asks only when the last answer is a day old, or never came. */
  async refreshDaily(): Promise<void> {
    if (!(await this.current())) await this.ask();
  }

  /** The listings, asked for again first when `fresh`, else only when a day old. */
  async view(fresh: boolean): Promise<ListingsView> {
    if (fresh) await this.askNow();
    else await this.refreshDaily();
    return this.keptView();
  }

  /** The listings as last read, asking for nothing, with how that reading went. */
  async keptView(): Promise<ListingsView> {
    const kept = await this.last();
    return { state: this.state, readAt: kept?.readAt ?? null, listings: kept?.listings ?? [] };
  }

  /** The listings as last read, asking for nothing, or null when none ever were. */
  async held(): Promise<readonly Listing[] | null> {
    return (await this.last())?.listings ?? null;
  }

  /** The newest version an add of `id` takes, by an index asked for now. */
  async newest(id: string): Promise<ListedAnswer> {
    const listing = await this.listed(id);
    return "why" in listing ? listing : { listing, version: newestListed(listing) };
  }

  /**
   * Whether `id` still lists `version` at `commit`, by an index asked for now:
   * the click's second look at an add its card already describes.
   */
  async still(id: string, version: string, commit: string): Promise<ListedAnswer> {
    const listing = await this.listed(id);
    if ("why" in listing) return listing;
    const now = listing.versions.find((one) => one.version === version);
    return now?.commit === commit ? { listing, version: now } : { why: "moved" };
  }

  private async listed(id: string): Promise<Listing | { why: NotListed }> {
    await this.askNow();
    // An answer past its day may miss a withdrawal, so nothing is added by it.
    const listings = (await this.current())?.listings;
    if (!listings) return { why: this.state === "unreadable" ? "unreadable" : "out-of-reach" };
    const listing = listings.find((one) => one.id === id);
    if (!listing) return { why: "unlisted" };
    return listing.withdrawn ? { why: "withdrawn" } : listing;
  }

  private async current(): Promise<Kept | null> {
    const kept = await this.last();
    if (!kept) return null;
    // A clock set back leaves an answer from the future, whose age says nothing.
    const age = this.options.now() - kept.readAt;
    return age >= 0 && age < LISTINGS_REFRESH_MS ? kept : null;
  }

  private last(): Promise<Kept | null> {
    this.kept ??= this.readFile();
    return this.kept;
  }

  /** The index is kept as it came and read again here, so an update that knows more reads more of it. */
  private async readFile(): Promise<Kept | null> {
    try {
      const kept = keptSchema.parse(JSON.parse(await readFile(this.options.file, "utf8")));
      const listings = readListingIndex(kept.index);
      return listings && { ...kept, listings };
    } catch {
      return null;
    }
  }

  /** An answer asked for no earlier than this call: one already on its way may be older than what changed. */
  private async askNow(): Promise<void> {
    await this.asking;
    await this.ask();
  }

  private ask(): Promise<void> {
    this.asking ??= this.askOnce().finally(() => {
      this.asking = undefined;
    });
    return this.asking;
  }

  private async askOnce(): Promise<void> {
    // Loaded before the answer replaces it, or a slow first read could put the older one back.
    const last = await this.last();
    const readAt = this.options.now();
    let text: string;
    let etag: string | undefined;
    try {
      const response = await this.fetchImpl(this.url, {
        headers: {
          "User-Agent": "infinitary",
          ...(last?.etag ? { "If-None-Match": last.etag } : {}),
        },
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      if (response.status === 304 && last) {
        await this.keep({ ...last, readAt });
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      text = await boundedText(response);
      const named = response.headers.get("etag");
      etag = named && ETAG.test(named) ? named : undefined;
    } catch (error) {
      this.state = "out-of-reach";
      console.warn("[infinitary] the shared list could not be read:", error);
      return;
    }
    let index: unknown;
    try {
      index = JSON.parse(text);
    } catch {
      index = undefined;
    }
    const listings = readListingIndex(index);
    if (!listings) {
      this.state = "unreadable";
      return;
    }
    await this.keep({ readAt, index, ...(etag ? { etag } : {}), listings });
  }

  private async keep(kept: Kept): Promise<void> {
    this.state = "ready";
    this.kept = Promise.resolve(kept);
    const { listings, ...file } = kept;
    await this.writeFile(file).catch((error: unknown) => {
      console.warn("[infinitary] the shared list could not be kept:", error);
    });
    await this.options.read?.(listings);
  }

  private async writeFile(kept: KeptFile): Promise<void> {
    const { file } = this.options;
    await mkdir(dirname(file), { recursive: true });
    const whole = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(whole, JSON.stringify(kept));
      await rename(whole, file);
    } finally {
      await rm(whole, { force: true });
    }
  }
}

async function boundedText(response: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for await (const part of response.body ?? []) {
    bytes += part.byteLength;
    if (bytes > INDEX_BYTES_CAP) throw new Error("the answer is too big");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}
