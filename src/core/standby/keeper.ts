import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  STANDBY_APPLY_ORDER,
  STANDBY_DROP_ORDER,
  STANDBY_FILES_PER_ORDER,
  STANDBY_FULL_ORDER,
  STANDBY_HELLO_ORDER,
  STANDBY_HOME_ORDER,
  STANDBY_LACKS_ORDER,
  STANDBY_LOCK_ORDER,
  STANDBY_PACK_ORDER,
  STANDBY_PIECE_ORDER,
  type StandbyChange,
  type StandbyFile,
  type StandbyHello,
  type StandbyHome,
  type StandbyOrderChannel,
  standbyHomeSchema,
  standbyOrders,
} from "@shared/standby";
import { z } from "zod";
import { writePrivate } from "../devices/identity";
import { clearSignInsIn } from "../homeMove/ownSignIns";
import { splitPack, unpackBytes } from "../homeMove/packs";
import { hashFile } from "../homeMove/record";
import { lstat, mkdir, readdir, rm, rmdir } from "../plainFs";
import { privateCopy } from "../storage/privateCopy";
import { privateCopyApart } from "../storage/privateCopyApart";
import { CopyAccess } from "./copyAccess";
import { removeTree } from "./removeTree";

/** The folder in the work folder where a computer keeps its copy of the first mate's record. */
export const STANDBY_DIR = "standby";
/** The copy itself, laid out as the record is in the home's data folder. */
export const STANDBY_COPY = "copy";
const STATE_FILE = "state.json";
/** What taking over needs beside the record, as the home last said it (`inf:standby:home`). */
const HOME_FILE = "home.json";
/** An apply in flight, written before any file of the copy changes, so a restart finishes it. */
const REDO_FILE = "redo.json";
/** A full copy whose last part came, before it is swapped in. */
const FULL_FILE = "full.json";
const BLOBS = "blobs";
const INCOMING = "incoming";
const OLD_COPY = "copy-old";
/** What each folder on its way out is named, before a name of its own: a restart removes any left. */
const GOING = "going-";

const stateSchema = z.object({
  version: z.literal(1),
  stream: z.string().uuid().nullable(),
  seq: z.number().int().nonnegative(),
  at: z.number().int().nonnegative().nullable(),
});
type State = z.infer<typeof stateSchema>;

const NO_COPY: State = { version: 1, stream: null, seq: 0, at: null };

/** Where the copy kept in `workDir` stands, for this computer's own status. */
export function readStandbyState(workDir: string): {
  stream: string | null;
  seq: number;
  at: number | null;
} {
  const file = join(workDir, STANDBY_DIR, STATE_FILE);
  try {
    const state = stateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    return { stream: state.stream, seq: state.seq, at: state.at };
  } catch {
    return { stream: null, seq: 0, at: null };
  }
}

/**
 * What taking over needs beside the record, as the home last told this
 * computer, or null when it never did (a home from before) or it is unread.
 */
export function readStandbyHome(workDir: string): StandbyHome | null {
  try {
    return standbyHomeSchema.parse(
      JSON.parse(readFileSync(join(workDir, STANDBY_DIR, HOME_FILE), "utf8")),
    );
  } catch {
    return null;
  }
}

export type StandbyKeeperOptions = {
  /** The work folder; the copy is kept in `standby/` inside it, never in the app's data folder. */
  workDir: string;
  /** Where a first mate here would answer should it take over, told to the home in each hello. */
  addresses?: () => string[];
  log: (line: string) => void;
  /**
   * Where this computer listens for the other copies, which its hello tells
   * the home (`./peers.ts`); asked at each hello, so it listens from the
   * moment the home asks. Absent, the hello says nothing of it.
   */
  listens?: () => Promise<readonly string[]>;
  /** Told once the copy changed, or went with the home's drop. */
  onCopy?: (what: "changed" | "dropped") => void;
  /**
   * Who else opens the copy's files on this computer (`./copyAccess.ts`):
   * each order waits until their reads closed, since Windows refuses to
   * rename or remove what another reader holds open. Its own when absent.
   */
  access?: CopyAccess;
};

type ApplyOrder = {
  stream: string;
  from: number;
  through: number;
  at: number;
  changes: StandbyChange[];
};

/** A change the copy cannot take as it is: the copy is dropped and the home sends a full one. */
class Refused extends Error {}

/**
 * A computer that keeps a copy of the first mate's record (docs/devices.md,
 * "Keeping a copy on another computer"). It holds the copy in its work
 * folder and only ever writes it: nothing here opens it as a first mate.
 * Each change is applied whole - written first to `redo.json`, so a restart
 * finishes it - and a full copy is built beside the copy and swapped in at
 * once, so the copy on disk is always as of one change of the home's.
 */
export class StandbyKeeper {
  private readonly dir: string;
  private queue: Promise<unknown> = Promise.resolve();
  /** Each copy file's hash, by its size and time, so a full copy does not read it twice. */
  private readonly hashes = new Map<string, { size: number; mtimeMs: number; sha256: string }>();
  /**
   * The blobs this process wrote or read whole again, by hash. A pack's
   * blobs are not flushed to disk as they are written, since a flush of each
   * small file costs a Mac some 8 ms, as long as the round trip packs save;
   * so a blob from before a restart, such as a power cut that lost its
   * bytes, is read again before anything takes it as whole (`blobHolds`).
   */
  private readonly trusted = new Set<string>();
  /** The files of a full copy named so far, by its stream. */
  private incoming: { stream: string; part: number } | null = null;
  /**
   * Each file this process put whole in the full copy being built, by its
   * path, with the attempt that last named it. An attempt the home gave up
   * leaves them, so the next one puts in place only what changed since.
   */
  private readonly placed = new Map<string, { sha256: string; attempt: number }>();
  private attempt = 0;
  /** Every blob the home named or sent since its last hello: a full copy needs no other. */
  private readonly named = new Set<string>();
  /** Folders being removed, one after another, while orders go on. */
  private going: Promise<void> = Promise.resolve();
  /**
   * Set by a drop until the home's next hello. A home from before keeps
   * sending a stopped copy's pieces, packs and full parts after its drop,
   * which would fill the emptied folder again; a home always says hello
   * before it starts a copy.
   */
  private dropped = false;
  private readonly access: CopyAccess;

  constructor(private readonly options: StandbyKeeperOptions) {
    this.dir = join(options.workDir, STANDBY_DIR);
    this.access = options.access ?? new CopyAccess();
    this.recover();
    this.sweepLeft();
    // Ahead of every order and other reader: a sign-in is no part of a copy (`signInStays`).
    void this.inTurn(async () => {
      for (const folder of [STANDBY_COPY, INCOMING])
        await clearSignInsIn(this.at(folder), options.log);
    });
  }

  answer(channel: StandbyOrderChannel, args: unknown): Promise<unknown> {
    switch (channel) {
      case STANDBY_HELLO_ORDER:
        standbyOrders[STANDBY_HELLO_ORDER].request.parse(args);
        return this.inTurn(() => {
          this.dropped = false;
          this.named.clear();
          return this.hello();
        });
      case STANDBY_PIECE_ORDER:
        return this.inTurn(async () => {
          this.refuseDropped();
          return this.piece(standbyOrders[STANDBY_PIECE_ORDER].request.parse(args)[0]);
        });
      case STANDBY_PACK_ORDER:
        return this.inTurn(async () => {
          this.refuseDropped();
          return this.pack(standbyOrders[STANDBY_PACK_ORDER].request.parse(args)[0]);
        });
      case STANDBY_LACKS_ORDER:
        return this.inTurn(() =>
          this.lacks(standbyOrders[STANDBY_LACKS_ORDER].request.parse(args)[0].files),
        );
      case STANDBY_FULL_ORDER:
        return this.inTurn(async () => {
          this.refuseDropped();
          const done = await this.full(standbyOrders[STANDBY_FULL_ORDER].request.parse(args)[0]);
          if (done.swapped) this.tell("changed");
          return { ok: done.ok };
        });
      case STANDBY_APPLY_ORDER:
        return this.inTurn(async () => {
          const applied = this.apply(standbyOrders[STANDBY_APPLY_ORDER].request.parse(args)[0]);
          if (applied.ok) this.tell("changed");
          return applied;
        });
      case STANDBY_HOME_ORDER: {
        const [home] = standbyOrders[STANDBY_HOME_ORDER].request.parse(args);
        return this.inTurn(async () => {
          mkdirSync(this.dir, { recursive: true, mode: 0o700 });
          writePrivate(this.at(HOME_FILE), `${JSON.stringify(home)}\n`);
          return { ok: true };
        });
      }
      case STANDBY_DROP_ORDER:
        standbyOrders[STANDBY_DROP_ORDER].request.parse(args);
        return this.inTurn(async () => {
          const had = existsSync(this.dir);
          this.dropped = true;
          this.incoming = null;
          // What says a copy is here goes first: a drop cut short leaves none that reads as whole.
          for (const file of [STATE_FILE, HOME_FILE, REDO_FILE, FULL_FILE])
            rmSync(this.at(file), { force: true });
          for (const folder of [STANDBY_COPY, OLD_COPY, INCOMING, BLOBS]) this.setAside(folder);
          this.forget();
          await this.going;
          await rm(this.dir, { recursive: true, force: true });
          this.tell("dropped");
          return { dropped: had };
        });
      case STANDBY_LOCK_ORDER:
        // The computer's lock is not the copy's: `StandbyLockKeeper` answers it.
        return Promise.reject(new Error("The copy does not keep the lock."));
    }
  }

  private refuseDropped(): void {
    if (this.dropped)
      throw new Error(
        "The copy here was dropped; the home says hello before it sends a copy again.",
      );
  }

  /** What the copy did, told to whoever listens for the other copies; never the order's failure. */
  private tell(what: "changed" | "dropped"): void {
    try {
      this.options.onCopy?.(what);
    } catch (error) {
      this.options.log(`could not tell that the copy changed: ${String(error)}`);
    }
  }

  /** One order at a time, in the order they came, each once no other reader holds the copy open. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const held = () => this.access.write(work);
    const next = this.queue.then(held, held);
    this.queue = next.catch(() => {});
    return next;
  }

  private at(...parts: string[]): string {
    return join(this.dir, ...parts);
  }

  private forget(): void {
    this.hashes.clear();
    this.trusted.clear();
    this.placed.clear();
    this.named.clear();
  }

  /**
   * Takes one of the copy's folders out of the way at once and removes it
   * while orders go on: a large record's folder takes a minute to remove, and
   * the home drops a computer that misses its ping meanwhile.
   */
  private setAside(folder: string): void {
    if (!existsSync(this.at(folder))) return;
    const aside = this.at(`${GOING}${randomUUID()}`);
    renameSync(this.at(folder), aside);
    this.removeAside(aside);
  }

  private removeAside(dir: string): void {
    this.going = this.going
      .then(() => removeTree(dir))
      .catch((error: unknown) => {
        // i18n-exempt: a developer log line.
        this.options.log(
          `could not remove ${dir}, tried again at the next start: ${String(error)}`,
        );
      });
  }

  /** Removes the folders a stop left on their way out. */
  private sweepLeft(): void {
    if (!existsSync(this.dir)) return;
    for (const name of readdirSync(this.dir))
      if (name.startsWith(GOING)) this.removeAside(this.at(name));
  }

  private copyPath(path: string): string {
    return join(this.dir, STANDBY_COPY, ...path.split("/"));
  }

  private state(): State {
    try {
      return stateSchema.parse(JSON.parse(readFileSync(this.at(STATE_FILE), "utf8")));
    } catch {
      return NO_COPY;
    }
  }

  private writeState(state: State): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writePrivate(this.at(STATE_FILE), `${JSON.stringify(state)}\n`);
  }

  private async hello(): Promise<StandbyHello> {
    const state = this.state();
    let listens: readonly string[] = [];
    try {
      listens = (await this.options.listens?.()) ?? [];
    } catch (error) {
      this.options.log(`could not listen for the other copies: ${String(error)}`);
    }
    const addresses = this.options.addresses?.().slice(0, 9) ?? [];
    return {
      stream: state.stream,
      seq: state.seq,
      at: state.at,
      ...(this.options.listens ? { listens: [...listens] } : {}),
      ...(addresses.length ? { addresses } : {}),
    };
  }

  /** What a restart finds half done: a full copy swapped part way, or an apply. */
  private recover(): void {
    try {
      const fullFile = this.at(FULL_FILE);
      if (existsSync(fullFile)) {
        const marked = stateSchema.parse(JSON.parse(readFileSync(fullFile, "utf8")));
        this.swapIn(marked);
      }
      const redoFile = this.at(REDO_FILE);
      if (existsSync(redoFile)) {
        const redo = standbyOrders[STANDBY_APPLY_ORDER].request.parse([
          JSON.parse(readFileSync(redoFile, "utf8")),
        ])[0];
        const state = this.state();
        // Only an apply from where the copy stands is finished; any other is stale.
        if (state.stream === redo.stream && state.seq === redo.from) this.applyWhole(redo);
        else rmSync(redoFile, { force: true });
      }
    } catch (error) {
      this.options.log(`the copy could not be recovered and is dropped: ${String(error)}`);
      this.dropCopy();
    }
  }

  private dropCopy(): void {
    rmSync(this.at(REDO_FILE), { force: true });
    rmSync(this.at(FULL_FILE), { force: true });
    this.writeState(NO_COPY);
  }

  private piece(order: { sha256: string; size: number; offset: number; data: string }): Promise<{
    complete: boolean;
  }> {
    return this.pieceOf({ ...order, data: Buffer.from(order.data, "base64") });
  }

  private async pieceOf(order: {
    sha256: string;
    size: number;
    offset: number;
    data: Buffer;
  }): Promise<{ complete: boolean }> {
    const blobs = this.at(BLOBS);
    const done = join(blobs, order.sha256);
    this.named.add(order.sha256);
    if (this.trusted.has(order.sha256) && existsSync(done)) return { complete: true };
    mkdirSync(blobs, { recursive: true, mode: 0o700 });
    const part = `${done}.part`;
    const data = order.data;
    if (order.offset + data.length > order.size) throw new Error("A piece runs past its blob.");
    const fd = openSync(part, existsSync(part) ? "r+" : "w+", 0o600);
    try {
      writeSync(fd, data, 0, data.length, order.offset);
      if (order.offset + data.length < order.size) return { complete: false };
      ftruncateSync(fd, order.size);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // Read in pieces: Node reads no file over 2 GiB whole, and a record's database may be larger.
    const sha256 = await hashFile(part);
    if (sha256 !== order.sha256) {
      rmSync(part, { force: true });
      throw new Error("A blob arrived unlike its hash and is asked again.");
    }
    renameSync(part, done);
    this.trusted.add(order.sha256);
    return { complete: true };
  }

  /**
   * A pack of whole small files, each kept as a blob by its hash once every
   * file of the pack matched its size and hash, or one piece of a larger blob.
   */
  private async pack(order: {
    files?: StandbyFile[];
    piece?: { sha256: string; size: number; offset: number };
    deflated: boolean;
    data: string;
  }): Promise<{ kept: number }> {
    const bytes = await unpackBytes(order);
    if (order.piece)
      return { kept: (await this.pieceOf({ ...order.piece, data: bytes })).complete ? 1 : 0 };
    const files = order.files ?? [];
    const parts = splitPack(files, bytes);
    const blobs = this.at(BLOBS);
    mkdirSync(blobs, { recursive: true, mode: 0o700 });
    let kept = 0;
    for (const [index, file] of files.entries()) {
      const done = join(blobs, file.sha256);
      this.named.add(file.sha256);
      if (this.trusted.has(file.sha256) && existsSync(done)) continue;
      const part = `${done}.part`;
      const fd = openSync(part, "w", 0o600);
      try {
        writeSync(fd, parts[index] as Buffer);
      } finally {
        closeSync(fd);
      }
      renameSync(part, done);
      this.trusted.add(file.sha256);
      kept += 1;
    }
    return { kept };
  }

  /** Whether the blob of this hash is here whole; one this process cannot vouch for is read again, and goes when it does not match. */
  private async blobHolds(sha256: string): Promise<boolean> {
    const blob = join(this.at(BLOBS), sha256);
    if (!existsSync(blob)) return false;
    if (this.trusted.has(sha256)) return true;
    if ((await hashFile(blob)) === sha256) {
      this.trusted.add(sha256);
      return true;
    }
    rmSync(blob, { force: true });
    return false;
  }

  private async hashOf(abs: string): Promise<string | null> {
    let facts: ReturnType<typeof statSync>;
    try {
      facts = statSync(abs);
    } catch {
      return null;
    }
    // A folder where the record now has a file.
    if (!facts.isFile()) return null;
    const known = this.hashes.get(abs);
    if (known && known.size === facts.size && known.mtimeMs === facts.mtimeMs) return known.sha256;
    const sha256 = await hashFile(abs);
    this.hashes.set(abs, { size: facts.size, mtimeMs: facts.mtimeMs, sha256 });
    return sha256;
  }

  private async lacks(files: StandbyFile[]): Promise<{ lacks: number[] }> {
    const lacks: number[] = [];
    for (const [index, file] of files.entries()) {
      this.named.add(file.sha256);
      if (await this.blobHolds(file.sha256)) continue;
      if ((await this.hashOf(this.copyPath(file.path))) === file.sha256) continue;
      lacks.push(index);
    }
    // An order that is not full ends the home's list, so every blob it still needs was named.
    if (files.length < STANDBY_FILES_PER_ORDER) await this.pruneBlobs();
    return { lacks };
  }

  /** Lets go of the blobs only an attempt given up before needed, whole or part way. */
  private async pruneBlobs(): Promise<void> {
    const blobs = this.at(BLOBS);
    if (!existsSync(blobs)) return;
    for (const name of await readdir(blobs)) {
      const sha256 = name.replace(/\.part$/, "");
      if (this.named.has(sha256)) continue;
      await rm(join(blobs, name), { force: true });
      this.trusted.delete(sha256);
    }
  }

  private async full(order: {
    stream: string;
    seq: number;
    at: number;
    part: number;
    last: boolean;
    files: StandbyFile[];
  }): Promise<{ ok: boolean; swapped?: true }> {
    if (order.part === 0) {
      // A list that filled its last order said nothing of its end (`lacks`).
      await this.pruneBlobs();
      // Files another run of the app put there: nothing vouches for their bytes.
      if (this.placed.size === 0) this.setAside(INCOMING);
      await mkdir(this.at(INCOMING), { recursive: true, mode: 0o700 });
      this.attempt += 1;
      this.incoming = { stream: order.stream, part: 0 };
    } else if (
      !this.incoming ||
      this.incoming.stream !== order.stream ||
      this.incoming.part !== order.part - 1
    )
      return { ok: false };
    this.incoming.part = order.part;
    try {
      for (const file of order.files)
        if (!(await this.place(file))) {
          this.incoming = null;
          return { ok: false };
        }
      if (!order.last) return { ok: true };
      this.incoming = null;
      if (!(await this.removeUnnamed())) {
        this.placed.clear();
        return { ok: false };
      }
    } catch (error) {
      // Such as a folder where a file now goes: the next attempt builds in an empty folder.
      this.incoming = null;
      this.placed.clear();
      throw error;
    }
    const marked: State = { version: 1, stream: order.stream, seq: order.seq, at: order.at };
    writePrivate(this.at(FULL_FILE), `${JSON.stringify(marked)}\n`);
    this.swapIn(marked);
    return { ok: true, swapped: true };
  }

  /** Puts one file in the full copy being built, unless an attempt before already did; false when its bytes are not here. */
  private async place(file: StandbyFile): Promise<boolean> {
    const to = join(this.at(INCOMING), ...file.path.split("/"));
    const before = this.placed.get(file.path);
    if (before?.sha256 === file.sha256 && (await sizeOf(to)) === file.size) {
      before.attempt = this.attempt;
      return true;
    }
    let from = join(this.at(BLOBS), file.sha256);
    if (!(await this.blobHolds(file.sha256))) {
      from = this.copyPath(file.path);
      if ((await this.hashOf(from)) !== file.sha256) return false;
    }
    await mkdir(dirname(to), { recursive: true, mode: 0o700 });
    await rm(to, { force: true });
    // Only now: what an attempt refused above leaves there is still known, and let go in turn.
    this.placed.delete(file.path);
    await privateCopyApart(from, to);
    this.placed.set(file.path, { sha256: file.sha256, attempt: this.attempt });
    return true;
  }

  /**
   * Removes what only an attempt given up before named, with each folder that
   * leaves empty. False when such a path differs from one named now only in
   * the case or form of its letters: a Mac or Windows disk holds the two as
   * one file, so the full copy is built again in an empty folder.
   */
  private async removeUnnamed(): Promise<boolean> {
    const unnamed = [...this.placed].filter(([, { attempt }]) => attempt !== this.attempt);
    if (!unnamed.length) return true;
    const folded = new Set(unnamed.map(([path]) => foldPath(path)));
    for (const [path, { attempt }] of this.placed)
      if (attempt === this.attempt && folded.has(foldPath(path))) return false;
    for (const [path] of unnamed) {
      this.placed.delete(path);
      const parts = path.split("/");
      await rm(join(this.at(INCOMING), ...parts), { force: true });
      for (parts.pop(); parts.length; parts.pop())
        try {
          await rmdir(join(this.at(INCOMING), ...parts));
        } catch {
          // Another file is still in it.
          break;
        }
    }
    return true;
  }

  /** Puts the full copy in place of the old one, whichever step a restart stopped at. */
  private swapIn(marked: State): void {
    const incoming = this.at(INCOMING);
    const copy = this.at(STANDBY_COPY);
    if (existsSync(incoming)) {
      if (existsSync(copy)) {
        this.setAside(OLD_COPY);
        renameSync(copy, this.at(OLD_COPY));
      }
      renameSync(incoming, copy);
    }
    rmSync(this.at(REDO_FILE), { force: true });
    this.writeState(marked);
    this.setAside(OLD_COPY);
    this.setAside(BLOBS);
    rmSync(this.at(FULL_FILE), { force: true });
    this.forget();
  }

  private apply(order: ApplyOrder): { ok: boolean; stream: string | null; seq: number } {
    const state = this.state();
    if (state.stream !== order.stream || state.seq !== order.from)
      return { ok: false, stream: state.stream, seq: state.seq };
    let seq = order.from;
    for (const change of order.changes) {
      if (change.seq <= seq || change.seq > order.through)
        throw new Error("Changes arrive in order.");
      seq = change.seq;
    }
    if (order.through <= order.from) throw new Error("Changes arrive in order.");
    writePrivate(this.at(REDO_FILE), `${JSON.stringify(order)}\n`);
    try {
      this.applyWhole(order);
    } catch (error) {
      // A change that does not fit, or a write that failed partway: the
      // copy is no longer as of one change, so it waits for a full copy.
      this.options.log(
        `a change did not fit the copy, which waits for a full copy: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.dropCopy();
      return { ok: false, stream: null, seq: 0 };
    }
    const after = this.state();
    return { ok: true, stream: after.stream, seq: after.seq };
  }

  /** Every change of one apply, then the place it reached; asked again after a restart, the same. */
  private applyWhole(order: ApplyOrder): void {
    const used: string[] = [];
    for (const change of order.changes) this.applyOne(change, used);
    this.writeState({ version: 1, stream: order.stream, seq: order.through, at: order.at });
    rmSync(this.at(REDO_FILE), { force: true });
    for (const sha256 of used) {
      rmSync(join(this.at(BLOBS), sha256), { force: true });
      this.trusted.delete(sha256);
      this.named.delete(sha256);
    }
  }

  private blobOf(sha256: string, used: string[]): Buffer {
    const blob = join(this.at(BLOBS), sha256);
    const data = existsSync(blob) ? readFileSync(blob) : null;
    // A blob this run cannot vouch for counts as here only when its bytes match its name.
    if (
      data === null ||
      (!this.trusted.has(sha256) && createHash("sha256").update(data).digest("hex") !== sha256)
    )
      throw new Refused(`the blob ${sha256} it names is not here`);
    used.push(sha256);
    return data;
  }

  private applyOne(change: StandbyChange, used: string[]): void {
    const file = this.copyPath(change.path);
    switch (change.kind) {
      case "pages": {
        const pages: { pgno: number; data: Buffer }[] = change.pages
          ? change.pages.map((page) => ({
              pgno: page.pgno,
              data: Buffer.from(page.data, "base64"),
            }))
          : unpackPages(
              change.blob ? this.blobOf(change.blob, used) : Buffer.alloc(0),
              change.pageSize,
            );
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        const fd = openSync(file, existsSync(file) ? "r+" : "w+", 0o600);
        try {
          for (const page of pages) {
            if (page.data.length !== change.pageSize) throw new Refused("a page of another size");
            writeSync(fd, page.data, 0, page.data.length, (page.pgno - 1) * change.pageSize);
          }
          ftruncateSync(fd, change.dbPages * change.pageSize);
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
        return;
      }
      case "file": {
        const blob = join(this.at(BLOBS), change.sha256);
        const clones =
          change.data === undefined && this.trusted.has(change.sha256) && existsSync(blob);
        const data = clones
          ? null
          : change.data !== undefined
            ? Buffer.from(change.data, "base64")
            : this.blobOf(change.sha256, used);
        if ((data?.length ?? statSync(blob).size) !== change.size)
          throw new Refused(`${change.path} arrived at another size`);
        replaceWhole(file, (temp) => {
          if (data) writeFileSync(temp, data, { mode: 0o600 });
          else privateCopy(blob, temp);
        });
        // Let go only once the whole apply is done, since a restart asks for it again.
        if (clones) used.push(change.sha256);
        return;
      }
      case "append": {
        const data = Buffer.from(change.data, "base64");
        let size: number;
        try {
          size = statSync(file).size;
        } catch {
          throw new Refused(`${change.path} is not in the copy to add to`);
        }
        // Asked again after a restart that had already added it: nothing more.
        if (size === change.offset + data.length) return;
        if (size !== change.offset) throw new Refused(`${change.path} is not the size it was`);
        const fd = openSync(file, "r+");
        try {
          writeSync(fd, data, 0, data.length, change.offset);
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
        return;
      }
      case "gone":
        // A folder the home removed goes with everything in it.
        rmSync(file, { recursive: true, force: true });
        return;
    }
  }
}

/** Puts a file in place whole: written beside it, flushed to disk, then renamed over it. */
function replaceWhole(file: string, write: (temp: string) => void): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.standby-tmp`;
  // A clone needs a new path, and an apply cut short may have left this one.
  rmSync(temp, { force: true });
  write(temp);
  const fd = openSync(temp, "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, file);
}

async function sizeOf(abs: string): Promise<number | null> {
  try {
    const facts = await lstat(abs);
    return facts.isFile() ? facts.size : null;
  } catch {
    return null;
  }
}

/** A path as a disk that ignores the case and form of letters holds it. */
function foldPath(path: string): string {
  return path.normalize("NFC").toLowerCase();
}

/** Pages packed as each page's number in four bytes, then its image. */
export function packPages(pages: Map<number, Buffer>): Buffer {
  const parts: Buffer[] = [];
  for (const [pgno, data] of pages) {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(pgno, 0);
    parts.push(head, data);
  }
  return Buffer.concat(parts);
}

export function unpackPages(packed: Buffer, pageSize: number): { pgno: number; data: Buffer }[] {
  const pages: { pgno: number; data: Buffer }[] = [];
  for (let at = 0; at + 4 + pageSize <= packed.length; at += 4 + pageSize)
    pages.push({ pgno: packed.readUInt32BE(at), data: packed.subarray(at + 4, at + 4 + pageSize) });
  return pages;
}
