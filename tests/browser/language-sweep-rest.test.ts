import "../../src/renderer/src/character/crew/modelLabels.css";
import { afterEach, expect, test } from "vitest";
import { speak, sweep } from "./languageSweep";

afterEach(() => document.body.replaceChildren());

/** Runs `step` as the page draws its `frame`th frame from now, ahead of a sweep that starts after this call. */
function onFrame(frame: number, step: () => void): void {
  requestAnimationFrame(() => (frame > 1 ? onFrame(frame - 1, step) : step()));
}

function screenOf(html: string): HTMLElement {
  speak("pl");
  const screen = document.createElement("div");
  screen.innerHTML = html;
  document.body.replaceChildren(screen);
  return screen;
}

/**
 * Run 51970100732 missed a crew name's overflow: the sweep read the ring
 * after the name mounted and before its fade in had drawn any ink. The name
 * mounts a few frames after a change of language (INF-19214).
 */
test("a name is read whichever frame it starts to fade in on", async () => {
  for (const frame of [1, 2, 3, 4]) {
    const ring = screenOf("<div class='fm-crew-model-anchor' data-painted></div>");
    onFrame(frame, () => {
      const name = document.createElement("button");
      name.className = "fm-crew-model-name";
      name.dataset.crewModelName = "";
      name.style.width = "128px";
      name.textContent = "Claude Opus 5.6 through Grok Build";
      ring.firstElementChild?.append(name);
    });
    expect(await sweep().read("ring", ring), `mounted on frame ${frame}`).toEqual([
      "data-crew-model-name horizontal overflow",
    ]);
  }
});

/**
 * Run 52277629891 missed the counting row's overflow: a card draws its files
 * whole until its body, which draws in a process of its own, has said how
 * tall it is, then folds them once a size observer finds their room too
 * short. The sweep read the files still whole (INF-19214).
 */
test("a counting row is read however late its card's body draws", async () => {
  for (const frame of [1, 2, 3, 4, 30]) {
    const card = screenOf(
      `<div style="width:200px;height:120px;overflow-y:auto">
        <iframe sandbox srcdoc="<p>Soundings</p>" title="Soundings body" style="display:block;height:0;border:0"></iframe>
        <div data-files>${"<div>spec.md</div>".repeat(4)}</div>
      </div>`,
    );
    const room = card.firstElementChild as HTMLElement;
    const body = room.querySelector("iframe") as HTMLIFrameElement;
    const files = room.querySelector("[data-files]") as HTMLElement;
    const fold = new ResizeObserver(() => {
      if (room.scrollHeight <= room.clientHeight) return;
      const count = document.createElement("div");
      count.dataset.cardFilesCountLine = "";
      count.style.whiteSpace = "nowrap";
      count.textContent = "Pokaż wszystkie pliki dołączone do tej karty, razem 5";
      files.replaceChildren(count);
    });
    fold.observe(body);
    onFrame(frame, () => {
      body.style.height = "80px";
      body.setAttribute("data-frame-drawn", "");
    });
    const read = await sweep().read("card", card);
    fold.disconnect();
    expect(read, `body drawn on frame ${frame}`).toContain(
      "data-card-files-count-line horizontal overflow",
    );
  }
});
