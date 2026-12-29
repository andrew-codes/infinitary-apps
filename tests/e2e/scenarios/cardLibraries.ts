import { ADDING_ENGINE, HARBOUR_LIBRARY } from "../../helpers/cardLibraryFixture";
import type { ScriptedCall } from "../../helpers/scriptedCalls";
import { shellJobsRunning } from "../browserScript";
import { writeFilesCalls } from "../crewCards";
import { CARD_FETCH_PROBE_PATH, type Scenario } from "../mockProvider";
import { calledTool } from "../providerRequest";

/**
 * Marker prompt (`tests/e2e/card-libraries.spec.ts`): the mock crewmate
 * writes a code library and a compiled engine into its working copy, then
 * shows one card naming both and one naming the library alone, whose words
 * and script only mention the engine.
 */
export const LIBRARY_CARDS_PROMPT_MARKER = "show the harbour engine";

export const LIBRARY_CARD_TITLES = {
  engine: "The harbour engine counts boats",
  libraryAlone: "The harbour library with no engine",
} as const;

export const LIBRARY_FILES_STILL_WRITING = "The library files are still being written.";

/** What the engine card's script reports when its engine added 2 and 3 and every way out was refused. */
export const ENGINE_REPORT = [
  "engine: 5",
  "library text: whole",
  "another file: refused",
  "fetch: refused",
  "eval: refused",
  "worker: refused",
  "script by address: refused",
  "injected script: refused",
].join("; ");

/** What the other card's script reports: its library ran, and WebAssembly did not. */
export const LIBRARY_ALONE_REPORT = "library: ran; WebAssembly: refused; engine's file: refused";

const LIBRARY = "shots/harbour.js";
const ENGINE = "shots/harbour.wasm";

function engineBody(probe: string): string {
  const script = `(async function () {
  var block = document.getElementById("engine");
  var src = block.getAttribute("src");
  var engine = await Harbour.start(await inf.bytes(src));
  var told = ["engine: " + engine.add(2, 3)];
  told.push("library text: " + (engine.template === "<script>tide<" + "/script>" ? "whole" : "changed"));
  async function tried(name, way) {
    var outcome;
    try { outcome = await way(); } catch (error) { outcome = "refused"; }
    told.push(name + ": " + outcome);
  }
  await tried("another file", async function () {
    await inf.bytes(src.replace(/[0-9a-f]{32}/, "0".repeat(32)));
    return "answered";
  });
  await tried("fetch", async function () { await fetch(${JSON.stringify(`${probe}?library`)}); return "reached"; });
  await tried("eval", function () { return (0, eval)("'ran'"); });
  await tried("worker", function () {
    return new Promise(function (resolve) {
      var made = new Worker(URL.createObjectURL(new Blob(["postMessage('ran')"], { type: "text/javascript" })));
      made.onmessage = function (event) { resolve(event.data); };
      made.onerror = function () { resolve("refused"); };
    });
  });
  await tried("script by address", function () {
    return new Promise(function (resolve) {
      var made = document.createElement("script");
      made.onload = function () { resolve("loaded"); };
      made.onerror = function () { resolve("refused"); };
      made.src = ${JSON.stringify(`${probe}?libraryscript`)};
      document.body.appendChild(made);
    });
  });
  await tried("injected script", function () {
    var made = document.createElement("script");
    made.textContent = "window.injectedRan = true;";
    document.body.appendChild(made);
    return window.injectedRan ? "ran" : "refused";
  });
  document.querySelector("[role=status]").textContent = told.join("; ");
})().catch(function (error) {
  document.querySelector("[role=status]").textContent = "failed: " + error.message;
});`;
  return (
    "<p>The harbour's engine counts the boats.</p>" +
    '<p role="status">counting</p>' +
    `<script src="${LIBRARY}"></script>` +
    `<script type="application/octet-stream" id="engine" src="${ENGINE}"></script>` +
    `<script>${script}</script>`
  );
}

/** The engine's bytes ride the script itself, so only the page's policy can refuse them. */
function libraryAloneBody(): string {
  const script = `(async function () {
  var told = ["library: " + (typeof Harbour.start === "function" ? "ran" : "missing")];
  var bytes = new Uint8Array(${JSON.stringify([...ADDING_ENGINE])});
  try { told.push("WebAssembly: " + (await Harbour.start(bytes)).add(2, 3)); }
  catch (error) { told.push("WebAssembly: refused"); }
  try { await inf.bytes("app-frame://binary/t1-" + "0".repeat(32) + ".bin"); told.push("engine's file: answered"); }
  catch (error) { told.push("engine's file: refused"); }
  document.querySelector("[role=status]").textContent = told.join("; ");
})();`;
  return (
    "<p>This card names no engine: app-frame://binary/harbour.bin is only words here.</p>" +
    '<!-- <script type="application/octet-stream" src="app-frame://binary/harbour.bin"></script> -->' +
    '<p role="status">starting</p>' +
    `<script src="${LIBRARY}"></script>` +
    `<script>${script}</script>`
  );
}

function libraryCardCalls(port: number): ScriptedCall[] {
  const probe = `http://127.0.0.1:${port}${CARD_FETCH_PROBE_PATH}`;
  return [
    { name: "emit_card", args: { title: LIBRARY_CARD_TITLES.engine, body: engineBody(probe) } },
    {
      name: "emit_card",
      args: { title: LIBRARY_CARD_TITLES.libraryAlone, body: libraryAloneBody() },
    },
  ];
}

/** The crewmate whose cards bring their own library, one of them with a compiled engine. */
export const cardLibraries: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, port }) => {
    if (isFirstmate || !wantsStream || !body.includes(LIBRARY_CARDS_PROMPT_MARKER)) {
      return undefined;
    }
    if (!calledTool(body, "bash")) {
      return {
        calls: writeFilesCalls([
          { path: LIBRARY, bytes: Buffer.from(HARBOUR_LIBRARY) },
          { path: ENGINE, bytes: ADDING_ENGINE },
        ]),
      };
    }
    // A write that outlasts the shell's limit is still being written while its
    // receipt answers, and a card naming the file would be refused (INF-2029).
    if (shellJobsRunning(body)) return { text: LIBRARY_FILES_STILL_WRITING };
    if (!calledTool(body, "emit_card")) return { calls: libraryCardCalls(port) };
    return undefined;
  };
