import { savedOwnThemeSchema } from "@shared/ownColorThemes";
import { appearanceSchema } from "@shared/preferences";
import { settledLook } from "@shared/themeLook";
import { expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { randomLook, randomSeed } from "../../../tests/helpers/themeLooks";
import { lookFor } from "../connection/cardCompatibility";
import { unreadLook } from "../connection/viewHello";
import { openInMemoryDatabase } from "./db";
import { SettingsStore } from "./settingsStore";

// Rules (the approved plan for a theme's look; docs/themes.md, "A theme's look"):
// 1. Own themes saved with any looks read back exactly as they were saved.
// 2. The row an older version reads holds each theme as its colors alone.
// 3. A view from before looks is answered every own theme as its colors alone, and one with them whole.
// Each case is a list of one to four themes of any six colors, each with any look or none, saved
// over the list of the case before it, so a look left behind by an earlier list would show.
const SEED = 0x186_06;
const CASES = 400;

const olderTheme = savedOwnThemeSchema.omit({ look: true });

it(`keeps each own theme's look apart and gives it back, over ${CASES} seeded lists`, () => {
  const next = seededRandom(SEED);
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const row = (key: string) =>
    (
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
        | { value: string }
        | undefined
    )?.value;
  const before = unreadLook({ changes: ["own-color-themes", "shared-own-list"] } as never);
  const since = unreadLook({
    changes: ["own-color-themes", "shared-own-list", "theme-looks"],
  } as never);
  let looks = 0;
  for (let i = 0; i < CASES; i++) {
    const themes = pickFrom(next, [["a"], ["a", "b"], ["b", "c"], ["a", "b", "c", "d"]]).map(
      (name) => {
        const look = next() < 0.7 ? settledLook(randomLook(next)) : undefined;
        if (look) looks += 1;
        return { id: `own-${name}`, name, colors: randomSeed(next), ...(look ? { look } : {}) };
      },
    );
    const plain = themes.map(({ id, name, colors }) => ({ id, name, colors }));
    settings.setOwnList({ themes });
    const again = new SettingsStore(db);
    expect(again.getOwnList().themes, `case ${i}`).toEqual(themes);
    expect(again.getAppearance().ownColorThemes, `case ${i}`).toEqual(themes);

    const saved = JSON.parse(row("own-color-themes") as string) as { themes: unknown[] };
    expect(
      saved.themes.map((theme) => olderTheme.parse(theme)),
      `case ${i}`,
    ).toEqual(plain);

    const list = again.getOwnList();
    const appearance = again.getAppearance();
    expect(lookFor("inf:settings:own-list:get", list, before), `case ${i}`).toEqual({
      ...list,
      themes: plain,
    });
    expect(lookFor("inf:settings:own-list:get", list, since), `case ${i}`).toEqual(list);
    expect(
      appearanceSchema.parse(lookFor("inf:settings:appearance:get", appearance, before))
        .ownColorThemes,
      `case ${i}`,
    ).toEqual(plain);
  }
  // Most lists carry a look, so the rules are tried on one, not skipped.
  expect(looks).toBeGreaterThan(CASES);
  settings.setOwnList({ themes: [] });
  expect(row("own-theme-looks")).toBeUndefined();
});
