import { cardDataName, cardLibraryName } from "@shared/cardPictures";
import type { FrameRequest } from "@shared/plugins/bridge";

export type CardFileRequest = Extract<FrameRequest, { verb: "data" | "bytes" }>;

/**
 * Reads the kept file a card's script asks for: a data file's text or a
 * binary file's bytes. Undefined when the mount's own body names no such
 * file, so a script gets no file by guessing a minted name.
 */
export function namedCardFile(
  { verb, src }: CardFileRequest,
  named: { data?: ReadonlySet<string>; binary?: ReadonlySet<string> },
  reads: {
    data?: (name: string) => Promise<string>;
    bytes?: (name: string) => Promise<ArrayBuffer>;
  },
): (() => Promise<string | ArrayBuffer>) | undefined {
  const name = verb === "data" ? cardDataName(src) : cardLibraryName(src, "bin");
  const names = verb === "data" ? named.data : named.binary;
  const read = reads[verb];
  return name && names?.has(name) && read ? () => read(name) : undefined;
}
