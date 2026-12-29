import { randomUUID } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { basename } from "node:path";
import type { HostTaskBrowser } from "@core/host";
import type { BrowserFileAnswer } from "@shared/browserFiles";
import { FILE_PIECE_BYTES } from "@shared/files";
import { parseInvokeRequest } from "@shared/ipc";

/** One connection's picker. A restart or an unanswered piece releases the open descriptor. */
export class BrowserPicks {
  private readonly held = new Map<
    string,
    { paths: string[]; file?: FileHandle; offset: number; timer?: NodeJS.Timeout }
  >();
  private disposed = false;
  private choosing = false;

  constructor(private readonly choose: HostTaskBrowser["chooseFiles"]) {}

  async answer(args: readonly unknown[]): Promise<BrowserFileAnswer> {
    const [request] = parseInvokeRequest("inf:devices:browser-files", args);
    if (this.disposed || !this.choose) return null;
    if (request.kind === "release") {
      this.drop(request.id);
      return null;
    }
    if (request.kind === "next") return this.next(request.id);
    if (this.choosing) return null;
    this.choosing = true;
    try {
      const paths = await this.choose({ multiple: request.multiple });
      if (!paths.length || this.disposed) return null;
      const id = randomUUID();
      this.held.set(id, { paths: request.multiple ? paths : paths.slice(0, 1), offset: 0 });
      return await this.next(id);
    } finally {
      this.choosing = false;
    }
  }

  private async next(id: string): Promise<BrowserFileAnswer> {
    const pick = this.held.get(id);
    const path = pick?.paths[0];
    if (!pick || !path) return null;
    this.held.delete(id);
    clearTimeout(pick.timer);
    try {
      pick.file ??= await open(path, "r");
      const file = pick.file;
      const { offset } = pick;
      const stat = await file.stat();
      if (!stat.isFile() || stat.size < offset) return null;
      const bytes = Buffer.alloc(Math.min(FILE_PIECE_BYTES, stat.size - offset));
      const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
      if (this.disposed || bytesRead !== bytes.length) return null;
      pick.offset += bytesRead;
      if (pick.offset === stat.size) {
        await file.close();
        pick.file = undefined;
        pick.paths.shift();
        pick.offset = 0;
      }
      const last = pick.paths.length === 0;
      if (!last && !this.disposed) {
        pick.timer = setTimeout(() => this.drop(id), 60_000);
        pick.timer.unref();
        this.held.set(id, pick);
      }
      return {
        id,
        name: basename(path),
        size: stat.size,
        offset,
        data: bytes.toString("base64"),
        last,
      };
    } finally {
      if (!this.held.has(id)) await pick.file?.close();
    }
  }

  private drop(id: string): void {
    const pick = this.held.get(id);
    this.held.delete(id);
    clearTimeout(pick?.timer);
    void pick?.file?.close().catch(() => undefined);
  }

  dispose(): void {
    this.disposed = true;
    for (const id of this.held.keys()) this.drop(id);
  }
}
