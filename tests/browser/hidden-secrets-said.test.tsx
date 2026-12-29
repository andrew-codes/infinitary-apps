import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { SaidText } from "../../src/renderer/src/cards/SaidText";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";

const MARK = "[redacted credential]";

// docs/private-details.md, "Hidden secrets": a crewmate's own words are drawn with their bold, code and lists.
test("a secret in formatted words has its own bar where it stands, and the words read as they do without bars", async () => {
  const words = [
    `Signed in with **${MARK}** and \`${MARK}\`.`,
    "",
    `- the old one was ${MARK}`,
    "",
    // A block's first line is not drawn, so the secret on it must not take the next one's bar.
    `\`\`\`sh ${MARK}`,
    `export ${MARK}`,
    "```",
  ].join("\n");
  const hidden = [...words.matchAll(/\[redacted credential\]/g)].map(({ index }, at) => ({
    start: index,
    end: index + MARK.length,
    kind: "secret" as const,
    ref: `said-${at}`,
  }));
  const bridge = fakeBridge({});
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const draw = async (marks: typeof hidden | undefined) => {
    const place = document.createElement("div");
    document.body.append(place);
    createRoot(place).render(
      <SaidText
        className="said"
        text={words}
        hidden={marks}
        from={{ taskId: TASK_ID, id: "u1" }}
      />,
    );
    await expect.poll(() => place.querySelectorAll("li, pre").length).toBe(2);
    return place;
  };
  const plain = await draw(undefined);
  const barred = await draw(hidden);
  expect(plain.querySelectorAll("[data-inf-secret]").length).toBe(0);
  expect(barred.textContent).toBe(plain.textContent);
  const bars = [...barred.querySelectorAll<HTMLElement>("[data-inf-secret]")];
  expect(bars.map((each) => each.parentElement?.closest("strong, code, li")?.tagName)).toEqual([
    "STRONG",
    "CODE",
    "LI",
    "CODE",
  ]);
  for (const each of bars) each.click();
  expect(bridge.requests("inf:tasks:secret")).toEqual(
    ["said-0", "said-1", "said-2", "said-4"].map((ref) => [TASK_ID, { ref }]),
  );
});
