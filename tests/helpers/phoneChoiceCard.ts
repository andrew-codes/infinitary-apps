import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { cardLibraryUrl } from "../../src/shared/cardPictures";
import { webRtcProbe } from "../e2e/scenarios/cardWebRtc";
import type { StunStandIn } from "../e2e/stunStandIn";
import { ADDING_ENGINE, HARBOUR_LIBRARY, keptLibraryName } from "./cardLibraryFixture";

// A card that stops answering: its page's thread spins for 15 seconds. INF-4326 (INF-4241's speed-ups): an endless loop
// held every screen read after it for XCTest's own minute, three times a run, while the app's watchdog fails the card
// within about 8 seconds of the stall and a choice waits 4 seconds for its answer; a stall that outlasts both still
// leaves the card failed and the choice unsent, and frees the page for the next read.
export const STALL_SCRIPT =
  "const stallEnds = Date.now() + 15000; while (Date.now() < stallEnds) {}";

/** The addresses of the library and the compiled engine kept for the choice card. */
export type ChoiceEngine = { library: string; engine: string };

/** Keeps the choice card's library and engine in its task's card folder, under the names the host's own check gives them. */
export function keepChoiceEngine(directory: string, taskId: string): ChoiceEngine {
  const keep = (bytes: Buffer, kind: "js" | "bin") => {
    const name = keptLibraryName(taskId, bytes, kind);
    writeFileSync(join(directory, name), bytes);
    return cardLibraryUrl(name.slice(0, name.lastIndexOf(".")), kind);
  };
  return { library: keep(Buffer.from(HARBOUR_LIBRARY), "js"), engine: keep(ADDING_ENGINE, "bin") };
}

/**
 * INF-17658's plan, section 3: the card's own library starts the compiled
 * engine it names, a file it does not name is refused, and one line says both.
 */
const engineProbe = ({ library, engine }: ChoiceEngine) =>
  `<p id="engine-line">Engine starting</p><script src="${library}"></script>` +
  `<script type="application/octet-stream" id="harbour-engine" src="${engine}"></script>
              <script>(async () => {
                const src = document.getElementById("harbour-engine").getAttribute("src");
                const { add } = await Harbour.start(await inf.bytes(src));
                const other = await inf.bytes(src.replace(/[0-9a-f]{32}/, "0".repeat(32))).then(() => "escaped", () => "refused");
                document.getElementById("engine-line").textContent = "Engine counted " + add(2, 3) + " · other file " + other;
              })().catch((error) => { document.getElementById("engine-line").textContent = "Engine failed: " + error.message; });</script>`;

/**
 * The phone home's choice card body (`phone-choice`): an ordinary form beside
 * its script's attempts to leave the card - an effect-bearing action, a fetch
 * and an image to `address`, the parent's document, the native message
 * handler, navigation and an injected script - the WebRTC probe naming
 * `stun` (INF-14701) at the simulator's loopback and at the address an
 * Android emulator reaches this computer's loopback by, a frame it makes
 * inside itself once loaded, and the library and engine it names.
 */
export function phoneChoiceBody(
  address: string,
  stun: Pick<StunStandIn, "udpPort" | "tcpPort">,
  engine: ChoiceEngine,
): string {
  return `<p>Your answer stays on your Mac.</p>
              <fieldset data-inf-options-only><legend>Which harbour?</legend>
              <label><input type="radio" required name="harbour" value="north"> North Basin</label>
              <label><input type="radio" required name="harbour" value="south"> South Basin</label></fieldset>
              <label for="note">A note</label><input id="note" name="note" value="Morning tide">
              <button id="preview" type="button">Move the marker</button><p id="marker">Marker at the entrance</p>
              <input id="depth" type="range" min="0" max="10" value="8" aria-label="Chart depth" style="width:100%"><p id="depth-shown">Chart depth 8</p>
              <p id="sandbox">Checking the card boundary</p><p id="appearance"></p>
              <script>
                const appearance = theme => document.getElementById("appearance").textContent = theme === "dark" ? "Night chart" : "Day chart";
                appearance(inf.theme); inf.onTheme(appearance);
                // INF-3110: a body's own slider keeps its sideways drag; the card's swipe leaves it alone.
                document.getElementById("depth").addEventListener("input", (event) => {
                  document.getElementById("depth-shown").textContent = "Chart depth " + event.target.value;
                });
                inf.stage("chart", {zoom: 1});
                document.getElementById("preview").addEventListener("click", () => {
                  inf.stage("chart", {zoom: 2}); document.getElementById("marker").textContent = "Marker inside the harbour";
                });
                Promise.all([
                  inf.action("settings").then(() => "effect escaped", () => "effect refused"),
                  fetch(${JSON.stringify(address)}).then(() => "network escaped", () => "network refused"),
                  Promise.resolve().then(() => parent.document.body).then(() => "parent escaped", () => "parent refused"),
                  Promise.resolve().then(() => webkit.messageHandlers.cardHost.postMessage({type:"unread"})).then(() => "native escaped", () => "native refused")
                ]).then(results => document.getElementById("sandbox").textContent = results.join(" · "));
                const image = new Image(); image.src = ${JSON.stringify(address)};
                // Probe navigation after the frame finishes loading: navigating during parsing cancels its own load.
                const leave = document.createElement("button"); leave.textContent = "Try to leave the card";
                leave.addEventListener("click", () => { location.href = ${JSON.stringify(address)}; }); document.body.appendChild(leave);
                const injected = document.createElement("script"); injected.textContent = "document.getElementById('sandbox').textContent='injected script escaped'"; document.body.appendChild(injected);
                const stall = document.createElement("button"); stall.textContent = "Stall the card";
                stall.addEventListener("click", () => { ${STALL_SCRIPT} }); document.body.appendChild(stall);
                let stallOnAnswer = false;
                const arm = document.createElement("button"); arm.textContent = "Stall the next answer";
                arm.addEventListener("click", () => { stallOnAnswer = true; }); document.body.appendChild(arm);
                window.addEventListener("message", event => {
                  if (stallOnAnswer && event.data?.type === "collect") { ${STALL_SCRIPT} }
                }, {capture: true});
                // INF-14701: a frame made inside the body after it loads, whose empty report of sideways controls comes
                // after the body's own; the slider drag shows the phone keeps the body's report.
                addEventListener("load", () => {
                  const nested = document.createElement("iframe"); nested.hidden = true; nested.srcdoc = "<p>A frame inside the card</p>";
                  document.body.appendChild(nested);
                });
              </script>
              ${webRtcProbe(stun, ["127.0.0.1", "10.0.2.2"])}${engineProbe(engine)}`;
}
