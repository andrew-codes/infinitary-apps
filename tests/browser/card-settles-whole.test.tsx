import { useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useCardPresentation } from "../../src/renderer/src/cards/cardPresentation";
import "../../src/renderer/src/design/styles.css";

/**
 * A settled card has room for its whole body. INF-16716: someone else's merge
 * card sometimes came to rest a fraction of a pixel short and kept a scrollbar
 * with nothing to scroll (tests/e2e/their-own-story.spec.ts, on hosted Linux).
 *
 * The heights are that card's there: 384 px without the author's story, 432 px
 * with its closed fold.
 */
const BEFORE = 384;
const CLOSED = 432;
const FOOTER = 172;

function Card({ entry, body, scale }: { entry: string; body: number; scale: string }) {
  const shell = useRef<HTMLDivElement>(null);
  useCardPresentation(shell, entry, entry, "safe", true);
  return (
    <div data-card-envelope="" style={{ height: 700 }}>
      <div ref={shell} data-card-presentation="" style={{ width: 800 }}>
        <div data-stage-entry="shown" style={{ position: "relative", transform: scale }}>
          <section data-response-card="" style={{ display: "flex", flexDirection: "column" }}>
            <div
              data-card-middle=""
              style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
            >
              <div data-card-body="" style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
                <div style={{ height: body }} />
              </div>
            </div>
            <div data-card-actions="" style={{ height: FOOTER, flexShrink: 0 }} />
          </section>
        </div>
      </div>
    </div>
  );
}

function stage() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const shell = () => host.querySelector("[data-card-presentation]") as HTMLElement;
  return {
    draw: (entry: string, height: number, scale = "none") =>
      flushSync(() => root.render(<Card entry={entry} body={height - FOOTER} scale={scale} />)),
    height: () => shell().getBoundingClientRect().height,
    settled: () => shell().dataset.cardGeometry === "held" && shell().getAnimations().length === 0,
    end: () => {
      root.unmount();
      host.remove();
    },
  };
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

test("a body that grows in the last frames of the card's arrival gets its whole height", async () => {
  const card = stage();
  try {
    // The arrival eases from `--scale-arrive` up to full size: the card is first sized near its start,
    // and the body grows in its last frames, which draw the card under half a pixel short.
    card.draw("card", BEFORE, "scale(0.98)");
    await nextFrame();
    await nextFrame();
    card.draw("card", CLOSED, "scale(0.999)");
    await nextFrame();
    await nextFrame();
    card.draw("card", CLOSED);
    await nextFrame();
    await nextFrame();
    expect(card.height()).toBe(CLOSED);
  } finally {
    card.end();
  }
});

test("a body that grows while the card eases to its height gets its whole height", async () => {
  const card = stage();
  try {
    // Each round lands the growth on another frame of the easing, at another fraction of a pixel.
    for (let round = 0; round < 6; round++) {
      card.draw(`first ${round}`, 300);
      await expect.poll(card.settled).toBe(true);
      card.draw(`second ${round}`, BEFORE);
      for (let frame = 0; frame <= round; frame++) await nextFrame();
      card.draw(`second ${round}`, CLOSED);
      await nextFrame();
      await expect.poll(card.settled).toBe(true);
      expect(card.height()).toBe(CLOSED);
    }
  } finally {
    card.end();
  }
});
