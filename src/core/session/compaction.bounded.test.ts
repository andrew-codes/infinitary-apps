import { expect, it } from "vitest";
import { catalogLimits } from "../../../tests/helpers/piStubRuntime";
import { compactionTrigger, firstmateCompaction, summaryCompaction } from "./compaction";

/**
 * INF-17701's approved plan, the rule to check in every case: the first
 * mate's point under Automatic is its measured reload plus 250,000 tokens,
 * never under 300,000 or over 500,000; it never drops as the reload grows,
 * never passes a price step and never changes a number the person picked.
 *
 * A bounded check: every whole reload from 1 to 1,000,000 tokens, the largest
 * window a model offers, run on the real rule.
 */
const LARGEST = 1_000_000;
const TOOLS_SEAT = { maxContextTokens: 300_000, belowPriceStep: true } as const;
/** A seat served commands summarizes about 9,000 tokens sooner (INF-15538). */
const COMMANDS_SEAT = { maxContextTokens: 291_000, belowPriceStep: true } as const;

/** Every reload at which `broken` holds, a few at most, so one run names them without a million assertions. */
function reloadsWhere(broken: (reload: number) => boolean): number[] {
  const found: number[] = [];
  for (let reload = 1; reload <= LARGEST && found.length < 5; reload += 1)
    if (broken(reload)) found.push(reload);
  return found;
}

it.each([TOOLS_SEAT, COMMANDS_SEAT])(
  "keeps 250,000 tokens above every reload, between the floor of $maxContextTokens and 500,000",
  (floor) => {
    let last = 0;
    const broken = reloadsWhere((reload) => {
      const point = firstmateCompaction(reload, floor).maxContextTokens ?? 0;
      const dropped = point < last;
      last = point;
      const room = point - reload;
      return (
        dropped ||
        point < floor.maxContextTokens ||
        point > 500_000 ||
        (reload <= 250_000 && room < 250_000) ||
        (point > floor.maxContextTokens && point < 500_000 && room !== 250_000)
      );
    });
    expect(broken).toEqual([]);
    expect(firstmateCompaction(undefined, floor)).toEqual(floor);
  },
);

it.each([
  [40_000, 300_000],
  [158_000, 408_000],
  [400_000, 500_000],
])("a reload of %i sets the point at %i", (reload, point) => {
  expect(firstmateCompaction(reload, TOOLS_SEAT)).toEqual({
    maxContextTokens: point,
    belowPriceStep: true,
  });
});

it("never passes a model's price step, whatever the reload", () => {
  // GPT-6.1 Sol's own price rises at 272,000; Pi keeps 16,384 free below it.
  const steps = (catalogLimits("openai-codex", "gpt-6.1-sol").cost.tiers ?? []).map(
    (tier) => tier.inputTokensAbove,
  );
  expect(steps).toEqual([272_000]);
  const broken = reloadsWhere(
    (reload) =>
      compactionTrigger(firstmateCompaction(reload, TOOLS_SEAT), steps, 40_000, 16_384) !== 255_616,
  );
  expect(broken).toEqual([]);
  // A step only a raised point can reach still holds it back.
  expect(
    compactionTrigger(firstmateCompaction(200_000, TOOLS_SEAT), [400_000], 40_000, 16_384),
  ).toBe(383_616);
});

it("never changes a number the person picked, or each model's own limit", () => {
  const broken = reloadsWhere((reload) => {
    const automatic = firstmateCompaction(reload, TOOLS_SEAT);
    return (
      ([150_000, 200_000, 300_000, 500_000] as const).some((picked) => {
        const rule = summaryCompaction(picked, automatic);
        return rule.maxContextTokens !== picked || rule.belowPriceStep !== undefined;
      }) || Object.keys(summaryCompaction("model", automatic)).length > 0
    );
  });
  expect(broken).toEqual([]);
});
