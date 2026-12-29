import type { Core } from "@core/index";
import { encodePng } from "../e2e/pictureFixtures";

/**
 * INF-16998's approved plan: a finger dragged sideways on a Before and After pair moves its line, and one dragged
 * up or down scrolls the card. The pair has words under it so the card is taller than the screen, and the card's
 * own script writes where the line stands as words, which each phone reads from the page. It writes only a changed
 * value: WebKit records a mutation for a write of the same words, so an unguarded write calls its own observer forever
 * and the card never draws on the iPhone.
 */
export async function raiseCompareCard(
  core: Core,
  clearPhoneCards: (core: Core) => Promise<void>,
): Promise<{ title: string; pair: string; line: string }> {
  await clearPhoneCards(core);
  const title = "Compare the harbour charts";
  // Photographs, not drawings: a phone's picture viewer opens no SVG named in a body, so a press on one would prove nothing.
  const chart = (red: number, green: number, blue: number) =>
    `data:image/png;base64,${encodePng(600, 300, () => [red, green, blue]).toString("base64")}`;
  const words = Array.from(
    { length: 24 },
    (_, line) =>
      `<p>Note ${line + 1} on the chart: the north basin's soundings moved after the dredging, and the buoys moved with them.</p>`,
  ).join("");
  core.services.supervisor.addFirstmateCard({
    id: "phone-compare",
    title,
    body: `<p>The harbour chart before and after the dredging.</p>
      <figure data-inf-compare><img alt="Chart before" src="${chart(42, 143, 189)}"><img alt="Chart after" src="${chart(189, 143, 42)}"><figcaption>The harbour chart</figcaption></figure>
      <p id="line-at">Line at 50</p>${words}<script>
      new MutationObserver(function () {
        const stage = document.querySelector("[role=slider]");
        const line = document.getElementById("line-at");
        const words = stage && "Line at " + stage.getAttribute("aria-valuenow");
        if (words && line.textContent !== words) line.textContent = words;
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-valuenow"] });
      </script>`,
    actions: [{ id: "seen", label: "Got it", default: true }],
  });
  core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
  core.services.supervisor.cards.flushBroadcast();
  return { title, pair: "The harbour chart: Before and After", line: "Line at 50" };
}
