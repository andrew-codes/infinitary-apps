import type { DecisionOffering } from "@shared/decisions";
import { expect, it } from "vitest";
import { type DecisionProviderAccount, decisionProviderReading } from "./decisionCatalog";

// Intent: the captain's ask behind INF-16365 - "supported model choices don't
// show up until the user signs in to the right providers", so the Decisions
// list names every provider and says which can answer now. The rule: a
// decision provider reads ready in the list exactly when a model from it can
// be picked, which is when one of its accounts is turned on and signed in and
// its catalog lists a decision model; otherwise it reads locked with the step
// that would unlock it, and either way it names how many models it lists.
// Bounded check: every list of up to two accounts, each turned on or paused
// and signed in, signed out or not read yet, against no models, one or three.

const jev: DecisionOffering = {
  id: "typesafe/jev-1.13",
  name: "Jev 1.13",
  vendor: "TypeSafe",
  inputPrice: 0.042,
};
const catalogs: DecisionOffering[][] = [
  [],
  [jev],
  [jev, { ...jev, id: "respan/span-01", name: "Span-01" }, { ...jev, id: "other/m-2" }],
];

const one: DecisionProviderAccount[] = [];
for (const enabled of [true, false])
  for (const connected of [true, false, undefined]) one.push({ enabled, connected });
const accountLists: DecisionProviderAccount[][] = [
  [],
  ...one.map((account) => [account]),
  ...one.flatMap((first) => one.map((second) => [first, second])),
];

it("reads a decision provider ready exactly when one of its models can be picked, and names what unlocks it otherwise", () => {
  let cases = 0;
  for (const accounts of accountLists)
    for (const listed of catalogs) {
      const { entry, offered } = decisionProviderReading("openrouter", accounts, listed);
      const signedIn = accounts.some((account) => account.enabled && account.connected === true);
      const pickable = signedIn && listed.length > 0;
      expect(entry.provider).toBe("openrouter");
      expect(entry.models).toBe(listed.length);
      expect(entry.state).toBe(pickable ? "ready" : "locked");
      expect(offered?.models).toEqual(pickable ? listed : undefined);
      const reason = pickable
        ? undefined
        : accounts.length === 0
          ? "no-account"
          : signedIn
            ? "no-models"
            : accounts.every((account) => !account.enabled)
              ? "paused"
              : "signed-out";
      expect(entry.reason).toBe(reason);
      cases += 1;
    }
  // 1 + 6 + 36 account lists, three catalogs each.
  expect(cases).toBe(43 * 3);
});
