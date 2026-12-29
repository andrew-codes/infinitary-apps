import type { CoreInvokeChannel, InvokeResponse } from "@shared/ipc";

/** The pictures and project fonts this run has shown, by name, up to this many bytes; a name never changes its bytes. */
const PICTURE_CACHE_BYTES = 64 * 1024 * 1024;

/**
 * The first mate's card pictures, project fonts and demo recordings as this
 * window draws them (docs/view.md): read over the connection by name, and
 * the pictures and fonts kept for this run.
 */
export class HomePictures {
  private readonly pictures = new Map<string, Uint8Array>();
  private pictureBytes = 0;

  constructor(
    private readonly invoke: (channel: CoreInvokeChannel, args: unknown[]) => Promise<unknown>,
  ) {}

  /** A card picture by its name, from the other Mac, kept for this run. */
  async picture(fileName: string): Promise<Uint8Array> {
    const kept = this.pictures.get(fileName);
    if (kept) return kept;
    const answer = (await this.invoke("inf:cards:picture", [
      fileName,
    ])) as InvokeResponse<"inf:cards:picture">;
    const bytes = new Uint8Array(Buffer.from(answer.data, "base64"));
    this.keepPicture(fileName, bytes);
    return bytes;
  }

  /**
   * A project font by its name, from the other Mac (`inf:cards:typeface`),
   * kept for this run with the pictures.
   */
  async typeface(fileName: string): Promise<Uint8Array> {
    const kept = this.pictures.get(fileName);
    if (kept) return kept;
    const answer = (await this.invoke("inf:cards:typeface", [
      fileName,
    ])) as InvokeResponse<"inf:cards:typeface">;
    const bytes = new Uint8Array(Buffer.from(answer.data, "base64"));
    this.keepPicture(fileName, bytes);
    return bytes;
  }

  /**
   * A piece of a card's demo recording by its name, from the other Mac
   * (`inf:cards:media`): never kept, since a player asks for what it needs.
   */
  async recordingPiece(
    fileName: string,
    offset: number,
    length: number,
  ): Promise<{ data: Uint8Array; size: number }> {
    const answer = (await this.invoke("inf:cards:media", [
      fileName,
      offset,
      length,
    ])) as InvokeResponse<"inf:cards:media">;
    return { data: new Uint8Array(Buffer.from(answer.data, "base64")), size: answer.size };
  }

  /**
   * A piece of a card's code library by its name, from the other Mac
   * (`inf:cards:library`): the mount that asked holds the whole of it.
   */
  async libraryPiece(
    fileName: string,
    offset: number,
    length: number,
  ): Promise<{ data: Uint8Array; size: number }> {
    const answer = (await this.invoke("inf:cards:library", [
      fileName,
      offset,
      length,
    ])) as InvokeResponse<"inf:cards:library">;
    return { data: new Uint8Array(Buffer.from(answer.data, "base64")), size: answer.size };
  }

  /** Lets go of every kept one; the next drawing asks again. */
  forget(): void {
    this.pictures.clear();
    this.pictureBytes = 0;
  }

  private keepPicture(fileName: string, bytes: Uint8Array): void {
    if (bytes.byteLength > PICTURE_CACHE_BYTES) return;
    this.pictures.set(fileName, bytes);
    this.pictureBytes += bytes.byteLength;
    for (const [name, kept] of this.pictures) {
      if (this.pictureBytes <= PICTURE_CACHE_BYTES) break;
      this.pictures.delete(name);
      this.pictureBytes -= kept.byteLength;
    }
  }
}
