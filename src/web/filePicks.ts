import type { BrowserFileAnswer } from "@shared/browserFiles";
import { FILE_PIECE_BYTES } from "@shared/files";
import { parseInvokeRequest } from "@shared/ipc";
import { answerWindowAsk } from "@shared/windowAnswer";
import type { WindowAnswer } from "@shared/windowAsks";

/** The browser's own file picker: the files the person picks, none when they cancel. */
export function pickFiles(multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.addEventListener("change", () => resolve([...(input.files ?? [])]), { once: true });
    input.addEventListener("cancel", () => resolve([]), { once: true });
    input.click();
  });
}

/** A name the first mate's computer can save under: no path, and never empty. */
function plainName(name: string): string {
  const plain = name.replaceAll(/[\\/:\0]/g, "-").slice(0, 255);
  return plain === "" || plain === "." || plain === ".." ? "file" : plain;
}

function base64Of(part: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,?/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(part);
  });
}

/**
 * The file a page the captain holds asks for (docs/task-browser.md, "A page
 * that asks for a file"), picked in this browser and handed over a piece at
 * a time, as `BrowserPicks` answers it on a desktop view.
 */
export class FilePicks {
  /** Each pick by its id: the captain can hold two pages, each reading its own pick at once. */
  private readonly held = new Map<string, { files: File[]; offset: number }>();

  constructor(private readonly choose: (multiple: boolean) => Promise<File[]> = pickFiles) {}

  async answer(args: readonly unknown[]): Promise<BrowserFileAnswer> {
    const [request] = parseInvokeRequest("inf:devices:browser-files", args);
    if (request.kind === "release") {
      this.held.delete(request.id);
      return null;
    }
    if (request.kind === "next") return this.next(request.id);
    // A browser opens its picker only just after a press, and drops the call without a word
    // otherwise, which would hold the page's request until it runs out.
    if (navigator.userActivation?.isActive === false) return null;
    const files = await this.choose(request.multiple);
    if (files.length === 0) return null;
    const id = crypto.randomUUID();
    this.held.set(id, { files, offset: 0 });
    return this.next(id);
  }

  private async next(id: string): Promise<BrowserFileAnswer> {
    const pick = this.held.get(id);
    const file = pick?.files[0];
    if (!pick || !file) return null;
    const { offset } = pick;
    const end = Math.min(offset + FILE_PIECE_BYTES, file.size);
    let data: string;
    try {
      data = await base64Of(file.slice(offset, end));
    } catch {
      this.held.delete(id);
      return null;
    }
    if (!this.held.has(id)) return null;
    pick.offset = end;
    if (end === file.size) {
      pick.files.shift();
      pick.offset = 0;
    }
    const last = pick.files.length === 0;
    if (last) this.held.delete(id);
    return { id, name: plainName(file.name), size: file.size, offset, data, last };
  }
}

/** The one thing the first mate asks of a paired browser; every other ask is refused at once, never left to run out. */
export function answerDoorAsk(
  payload: unknown,
  browserId: string,
  picks: FilePicks,
  send: (id: string, answer: WindowAnswer) => Promise<unknown>,
): Promise<void> {
  return answerWindowAsk(
    payload,
    browserId,
    async (channel, args) => {
      if (channel === "inf:devices:browser-files") return picks.answer(args);
      throw new Error("A window in a web browser does not answer this.");
    },
    send,
  );
}
