import { useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useCardPresentation } from "../../src/renderer/src/cards/cardPresentation";
import "../../src/renderer/src/design/styles.css";

/**
 * A card's body takes its placeholder's place once the card's thread is read
 * (StackedCard's `bodyPending`), and one that came after the stage had begun
 * watching the card was never watched. INF-16716: opening someone else's own
 * story on their merge card then left the card at its closed height, the story
 * in a scroller a few lines tall (tests/e2e/their-own-story.spec.ts, on hosted
 * Linux).
 *
 * The heights are that card's there: 432 px closed, and a body 200 px taller
 * with the story open, as far as the window let it grow.
 */
const CLOSED = 432;
const STORY = 200;
const FOOTER = 172;

function Card({ body }: { body: number | null }) {
  const shell = useRef<HTMLDivElement>(null);
  useCardPresentation(shell, "card-contribution", "body-1", "safe", true);
  return (
    <div data-card-envelope="" style={{ height: 700 }}>
      <div ref={shell} data-card-presentation="" style={{ width: 800 }}>
        <div data-stage-entry="shown" style={{ position: "relative" }}>
          <section data-response-card="" style={{ display: "flex", flexDirection: "column" }}>
            <div
              data-card-middle=""
              style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
            >
              <div data-card-body="" style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
                {body === null ? (
                  <div key="placeholder" aria-busy="true" style={{ minHeight: CLOSED - FOOTER }} />
                ) : (
                  <div key="body">
                    <div data-frame="" style={{ height: body }} />
                  </div>
                )}
              </div>
            </div>
            <div data-card-actions="" style={{ height: FOOTER, flexShrink: 0 }} />
          </section>
        </div>
      </div>
    </div>
  );
}

test("a card whose body came late grows around a fold opened in it", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = (body: number | null) => flushSync(() => root.render(<Card body={body} />));
  const shell = () => host.querySelector("[data-card-presentation]") as HTMLElement;
  const height = () => shell().getBoundingClientRect().height;
  const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  try {
    draw(null);
    await expect.poll(height).toBe(CLOSED);
    draw(CLOSED - FOOTER);
    // What the body's arrival itself schedules is over before the fold opens.
    await nextFrame();
    await nextFrame();
    expect(height()).toBe(CLOSED);

    // The frame's page reports its new height, and only the frame's style changes.
    draw(CLOSED - FOOTER + STORY);
    await expect.poll(height).toBe(CLOSED + STORY);
  } finally {
    root.unmount();
    host.remove();
  }
});
