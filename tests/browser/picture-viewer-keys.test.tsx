import type React from "react";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import integrationsUrl from "../../docs-site/public/pictures/integrations-dark.webp?url";
import settingsUrl from "../../docs-site/public/pictures/settings-dark.webp?url";
import { ExpandedPart } from "../../src/renderer/src/cards/ExpandedPart";
import { FileViewer } from "../../src/renderer/src/cards/FileViewer";
import { PictureViewer } from "../../src/renderer/src/design/cards/PictureViewer";
import { TextReader } from "../../src/renderer/src/design/cards/TextReader";
import { fakeBridge } from "./bridge";

/**
 * The full-window viewers - the picture viewer, the file viewer, the text reader and a card part
 * full screen - hear every key, whatever an earlier window listener
 * redraws, because a listener added during a key's dispatch never hears that key (INF-14048: Esc
 * closes the viewer and the arrows page it; docs/keyboard.md: Escape closes the one topmost thing).
 */

const viewer = () => document.querySelector<HTMLElement>("[data-picture-viewer]");
const count = () => viewer()?.querySelector("[data-picture-count]")?.textContent;

test("the picture viewer hears each key while an earlier window listener redraws its owner", async () => {
  let redraw: () => void = () => {};
  // Registered before the viewer opens, so it runs first for every key, as a message box's own
  // key listener does.
  const before = () => redraw();
  window.addEventListener("keydown", before, true);
  let closed = 0;
  function Owner() {
    const [draws, setDraws] = useState(0);
    redraw = () => setDraws((n) => n + 1);
    return (
      <PictureViewer
        title={`Pictures not sent yet ${draws}`}
        pictures={[
          { src: settingsUrl, alt: "settings.png", width: 0, height: 0 },
          { src: integrationsUrl, alt: "integrations.png", width: 0, height: 0 },
        ]}
        index={1}
        onClose={() => {
          closed += 1;
        }}
      />
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Owner />));
  await expect.poll(count).toBe("2 / 2");

  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(count).toBe("1 / 2");
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(count).toBe("2 / 2");
  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(count).toBe("1 / 2");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => closed).toBe(1);

  window.removeEventListener("keydown", before, true);
  await act(async () => root.unmount());
  host.remove();
});

test("Esc closes the file viewer and nothing under it while an earlier window listener redraws its owner", async () => {
  // The viewer lets go of its open file through the bridge as it closes.
  const { api } = fakeBridge({ "inf:cards:view-close": { ok: true } });
  Object.defineProperty(window, "infinitary", { value: api, configurable: true });
  let redraw: () => void = () => {};
  // Registered before the viewer opens, as the listener that hides shown details on every Esc is.
  const before = () => redraw();
  window.addEventListener("keydown", before, true);
  let under = 0;
  const reachedUnder = (event: KeyboardEvent) => {
    if (event.key === "Escape") under += 1;
  };
  window.addEventListener("keydown", reachedUnder);
  let closed = 0;
  function Owner() {
    const [, setDraws] = useState(0);
    redraw = () => setDraws((n) => n + 1);
    return (
      <FileViewer
        name="settings.webp"
        open={() =>
          Promise.resolve({
            id: "5b0d8c2e1f3a4c6b9e7d2a4f6c8e0b1d",
            url: settingsUrl,
            kind: "picture",
            type: "image/webp",
            name: "settings.webp",
            bytes: 54_000,
          })
        }
        saving={false}
        saveLine={undefined}
        onSave={() => {}}
        onClose={() => {
          closed += 1;
        }}
      />
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Owner />));
  await expect.poll(() => document.querySelector("[data-file-viewer] iframe")).not.toBeNull();

  await userEvent.keyboard("{Escape}");
  await expect.poll(() => closed).toBe(1);
  expect(under).toBe(0);

  window.removeEventListener("keydown", before, true);
  window.removeEventListener("keydown", reachedUnder);
  await act(async () => root.unmount());
  host.remove();
  Reflect.deleteProperty(window, "infinitary");
});

/**
 * Draws `viewer` under an owner that an earlier window listener redraws on every key, counting the
 * Escapes that reach past it to a later listener, as the stack under a viewer would hear them.
 */
async function underRedraws(viewer: (closed: () => void) => React.ReactNode) {
  let redraw: () => void = () => {};
  const before = () => redraw();
  window.addEventListener("keydown", before, true);
  const seen = { under: 0, closed: 0 };
  const reachedUnder = (event: KeyboardEvent) => {
    if (event.key === "Escape") seen.under += 1;
  };
  window.addEventListener("keydown", reachedUnder);
  function Owner() {
    const [, setDraws] = useState(0);
    redraw = () => setDraws((n) => n + 1);
    // A new close handler on every draw, as an owner writing it inline gives.
    return viewer(() => {
      seen.closed += 1;
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Owner />));
  return {
    seen,
    async done() {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", reachedUnder);
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("Esc closes the text reader and nothing under it while an earlier window listener redraws its owner", async () => {
  const drawn = await underRedraws((closed) => (
    <TextReader
      label="Text not sent yet"
      marker="data-text-reader"
      name="notes.txt"
      size="12 bytes"
      content={{ text: "first line\nsecond line" }}
      closeLabel="Close"
      onClose={closed}
    />
  ));
  await expect.poll(() => document.querySelector("[data-text-reader]")).not.toBeNull();

  await userEvent.keyboard("{Escape}");
  await expect.poll(() => drawn.seen.closed).toBe(1);
  expect(drawn.seen.under).toBe(0);
  await drawn.done();
});

test("Esc closes a card part full screen and nothing under it while an earlier window listener redraws its owner", async () => {
  // The part's frame reads its store and data through the bridge as it mounts.
  const { api } = fakeBridge({});
  Object.defineProperty(window, "infinitary", { value: api, configurable: true });
  const drawn = await underRedraws((closed) => (
    <ExpandedPart
      title="A card"
      cardId="card-part-keys"
      body="<p>A part</p>"
      index={0}
      state=""
      theme="dark"
      onClose={closed}
    />
  ));
  await expect.poll(() => document.querySelector("[data-expanded-part] button")).not.toBeNull();
  // On the overlay's own chrome, where the viewer's window listener hears Esc; inside the frame
  // the part's own keys are its.
  document.querySelector<HTMLElement>("[data-expanded-part] button")?.focus();

  await userEvent.keyboard("{Escape}");
  await expect.poll(() => drawn.seen.closed).toBe(1);
  expect(drawn.seen.under).toBe(0);
  await drawn.done();
  Reflect.deleteProperty(window, "infinitary");
});
