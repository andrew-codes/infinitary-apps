import type { HomeRead } from "../browserFreshHome";
import seedCards, { asked as askedOfCards } from "./card-overlay-stays";
import seedCrew, { asked as askedOfCrew } from "./crewmate-tab-files";

export const asked: HomeRead[] = [...askedOfCards, ...askedOfCrew];

/** The overlay's stack of decisions, beside one task whose browser a hand-off opens. */
export default function seed(userDataDir: string, input: { titles: string[] }): void {
  seedCards(userDataDir, input);
  seedCrew(userDataDir);
}
