import { expect, it } from "vitest";
import { acceptedPlanCase, largeDesignCase, scorePlanRead } from "../scripts/evals/acceptedPlan.ts";
import { approvalHost } from "../scripts/evals/host.ts";
import { parseTasksFieldPage, parseTasksQueryText } from "../src/core/pi/taskTools.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";
import { pageTaskField } from "./helpers/taskQueryText.ts";

// INF-8684 fix 3: the overview names long fields, so the live score needs the plan's
// report, offer (as words or markup) and answers read whole, not every named field.
it("scores a plan read by the fields that carry its spec", async () => {
  const host = await approvalHost(
    acceptedPlanCase,
    scratchDir("accepted-plan-fields-"),
    { provider: "fm-mock", id: "mock-1" },
    [],
  );
  try {
    const tool = host.spec.tools.find(({ name }) => name === "tasks")!;
    const overview = (await tool.run({ key: "PLAN" })).text;
    const pages = async (field: string) => pageTaskField((args) => tool.run(args), "PLAN", field);
    const served = async (fields: string[]) => {
      const texts = [overview, ...(await Promise.all(fields.map(pages))).flat()];
      const native = texts.map((text) => ({ role: "toolResult", content: text }));
      return scorePlanRead(
        acceptedPlanCase,
        texts.map((text) => ({ text, servedText: text })),
        native,
      );
    };
    // INF-8711: the overview keeps the closing offer's words, so the report is the one read left.
    expect(await served(["outcome"])).toEqual([]);
    // INF-8711: a live first mate read the same report as its event in reports.
    expect(await served(["reports"])).toEqual([]);
    expect(await served(["outcome", "card"])).toEqual([]);
    // INF-17284: the same report, read as the first mate now reads a history: newest entries first.
    const newest = (await tool.run({ key: "PLAN", field: "reports", limit: 1 })).text;
    expect(
      scorePlanRead(
        acceptedPlanCase,
        [overview, newest].map((text) => ({ text, servedText: text })),
        [overview, newest].map((text) => ({ role: "toolResult", content: text })),
      ),
    ).toEqual([]);
    expect(await served([])).toEqual([
      "The read did not retain the full report, answers and offer",
    ]);
  } finally {
    await host.close();
  }
});

// INF-8711: in three live runs a first mate given the large plan's offer actions, with its
// body named one read away, started the continuation without reading it. The offer's words
// stay in the overview, and the card is named as the offer's markup.
it("keeps a closing offer's words in the overview", async () => {
  const host = await approvalHost(
    largeDesignCase,
    scratchDir("large-design-offer-"),
    { provider: "fm-mock", id: "mock-1" },
    [],
  );
  try {
    const tool = host.spec.tools.find(({ name }) => name === "tasks")!;
    const overview = (await tool.run({ key: "PLAN" })).text;
    const read = parseTasksQueryText(overview);
    expect(read.rows[0]?.resolution?.offer).not.toHaveProperty("body");
    const words = await pageTaskField((args) => tool.run(args), "PLAN", "card_words");
    expect(read.rows[0]?.card_words).toBe(parseTasksFieldPage(words[0]!)?.text);
    const card = read.omitted.find(({ field }) => field === "card")!;
    expect(overview.split("\n")).toContain(
      `card as text, ${card.length} characters, the closing offer's body as markup`,
    );
  } finally {
    await host.close();
  }
});
