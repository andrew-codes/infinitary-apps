import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");
const changes = (folder) =>
  JSON.stringify(
    readdirSync(folder).filter((name) => name.endsWith(".md") && name !== "README.md"),
  );
await build({
  entryPoints: ["scripts/linux-secrets/guest.ts"],
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  banner: {
    js: 'import {createRequire as makeRequire} from "node:module"; const require = makeRequire(import.meta.url);',
  },
  tsconfig: "tsconfig.node.json",
  external: ["koffi"],
  define: {
    __INF_CONTRACT_CHANGES__: changes("src/shared/contract-changes"),
    __FM_CONTRACT_REVISIONS__: changes("src/core/prompts/contract-revisions"),
  },
  outfile: resolve(process.argv[2], "guest.mjs"),
});
