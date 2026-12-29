import { shortStorySchema } from "@shared/changePresentation";
import { expect, it } from "vitest";
import {
  buildCrewmateSystemPrompt,
  type CrewmateProcedureFacts,
  shortStoryGuide,
} from "./piResources";

// Intent: INF-15990's approved plan, "One story, one report": the one command a builder ends a
// change with "is written out in its instructions, so it reads no help first", and "a change the
// captain called careful keeps the full story form".

const prompt = (procedure?: CrewmateProcedureFacts) =>
  buildCrewmateSystemPrompt("claude", true, true, procedure);

it("writes the command out for ordinary work with a change to merge, and for no other", () => {
  const told = (["direct-pr", "queue-pr", "local-only", "none"] as const).flatMap((delivery) =>
    (["standard", "quick", "none", "reviewed"] as const)
      .filter((rigor) => prompt({ delivery, rigor }).includes("ENDING A CHANGE"))
      .map((rigor) => `${delivery} ${rigor}`),
  );
  expect(told).toEqual([
    "direct-pr standard",
    "direct-pr quick",
    "direct-pr none",
    "queue-pr standard",
    "queue-pr quick",
    "queue-pr none",
    "local-only standard",
    "local-only quick",
    "local-only none",
  ]);
  expect(prompt()).toContain("ENDING A CHANGE");
});

it("writes out a story the call takes", () => {
  const guide = shortStoryGuide();
  const story = guide.slice(guide.indexOf('{"title"'), guide.indexOf('"open": []}') + 11);
  expect(shortStorySchema.safeParse(JSON.parse(story)).error).toBeUndefined();
});
