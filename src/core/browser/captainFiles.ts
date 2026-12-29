import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserFileRequest, browserFileAnswer } from "@shared/browserFiles";
import { writePiece } from "../files/pieces";

export type FilePicker = (deviceId: string, request: BrowserFileRequest) => Promise<unknown>;

/** Chromium reads these paths later, when the page submits. Keep them until the browser ends. */
export async function attachPick(
  ask: FilePicker,
  deviceId: string,
  multiple: boolean,
  live: () => boolean,
  attach: (paths: string[]) => Promise<void>,
  keep: (remove: () => void) => void,
): Promise<void> {
  let piece = browserFileAnswer.parse(await ask(deviceId, { kind: "choose", multiple }));
  if (!piece) return;
  const { id } = piece;
  const folder = await mkdtemp(join(tmpdir(), "infinitary-pick-"));
  const remove = () => rm(folder, { recursive: true, force: true });
  let kept = false;
  let last = false;
  try {
    const paths: string[] = [];
    let offset = 0;
    let size = 0;
    let name = "";
    while (piece && live()) {
      if (piece.id !== id || piece.offset !== offset || (!piece.data && piece.size > 0)) return;
      if (offset === 0) {
        if (!multiple && paths.length) return;
        size = piece.size;
        name = piece.name;
        const dir = join(folder, String(paths.length));
        await mkdir(dir, { mode: 0o700 });
        paths.push(join(dir, name));
      }
      if (piece.size !== size || piece.name !== name) return;
      const path = paths.at(-1);
      if (!path) return;
      const { held, complete } = await writePiece(path, piece, "file");
      if (!complete && held <= offset) return;
      if (piece.last) {
        last = true;
        if (!complete || !live()) return;
        await attach(paths);
        if (live()) {
          keep(() => void remove().catch(() => undefined));
          kept = true;
        }
        return;
      }
      offset = complete ? 0 : held;
      if (!live()) return;
      piece = browserFileAnswer.parse(await ask(deviceId, { kind: "next", id }));
    }
  } finally {
    if (!last) void ask(deviceId, { kind: "release", id }).catch(() => undefined);
    if (!kept) await remove();
  }
}
