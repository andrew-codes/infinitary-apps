import { createRequire } from "node:module";
import type TypeScript from "typescript";

let loaded: typeof TypeScript | undefined;

/**
 * The TypeScript compiler, loaded at its first use rather than with the
 * app's code: it is one of the largest files the app would otherwise read at
 * every start, and a start that compiles no panel never needs it
 * (docs/architecture.md, "Loading the main code").
 */
export function loadTypeScript(): typeof TypeScript {
  // Required, not imported: the build's own panel compile runs this module
  // in a module runner that is closed by the time it compiles.
  loaded ??= createRequire(import.meta.url)("typescript") as typeof TypeScript;
  return loaded;
}
