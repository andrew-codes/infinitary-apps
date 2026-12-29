import { createHash } from "node:crypto";

/**
 * A WebAssembly module as a compiler writes it, exporting `add(a, b)` over
 * 32-bit integers: the smallest engine a card's own code can compile and run.
 */
export const ADDING_ENGINE = Buffer.from(
  "0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b",
  "hex",
);

/**
 * A classic script library as a bundler writes one, with the texts that end
 * or change an inline script when a page's parser reads them.
 */
export const HARBOUR_LIBRARY = `"use strict";
var Harbour = (() => {
  // A template a bundler keeps whole: <!-- <script> tide </script> -->
  var template = "<script>tide</script>";
  async function start(bytes) {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return { add: instance.exports.add, template };
  }
  return { start };
})();
`;

/** The name the host keeps these bytes under for a task: the first 32 hex digits of their sha256. */
export function keptLibraryName(taskId: string, bytes: Buffer | string, kind: "js" | "bin") {
  return `${taskId}-${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${kind}`;
}
