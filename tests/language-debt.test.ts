import { expect, it } from "vitest";
import {
  additions,
  drawnBefore,
  languageDebt,
  type ScreenGroups,
  screenAdditions,
  screenLedger,
  screenPlatforms,
} from "../scripts/languageDebt";

// The language sweep's old findings can only shrink. Replacing one blank with another is growth too.
it("accounts for each occurrence of two catalog blanks independently", () => {
  const sites = (count: number, records: number) => [
    ...Array<string>(count).fill("settingsUsageRecordsOf count: String(reported)"),
    ...Array<string>(records).fill("settingsUsageRecordsOf records: String(amount.records)"),
  ];
  for (let a = 0; a <= 3; a++)
    for (let b = 0; b <= 3; b++)
      for (let c = 0; c <= 3; c++)
        for (let d = 0; d <= 3; d++) {
          const base = { settings: sites(a, b) };
          const now = { settings: sites(c, d) };
          expect(additions(base, now)).toHaveLength(Math.max(0, c - a) + Math.max(0, d - b));
          const check = languageDebt(base);
          for (const site of now.settings) check.report(site, 420, "format the blank");
          expect(check.finish()).toHaveLength(Math.abs(c - a) + Math.abs(d - b));
        }
});

// The sweep measured different line widths on Linux and Mac. A finding belongs only to the platform that showed it.
it("keeps each screen allowance on its measured platforms", () => {
  const on = ["en-XA home/first-launch"];
  const issues = ["fm-gate-choice-line horizontal overflow"];
  for (const platform of [...screenPlatforms, undefined]) {
    const groups = { "app/stage": [{ platform, on, issues }] };
    for (const runner of screenPlatforms) {
      const expected = platform === undefined || runner === platform ? 1 : 0;
      expect(screenLedger(groups, runner)["app/stage"]).toHaveLength(expected);
    }
  }
});

// A new seeded home shows the stage's shared faults at the smallest window, which one fix to the stage clears everywhere.
it("lets a screen the base never drew list only its owner's findings in its language", () => {
  const stage = ["data-card-envelope horizontal overflow", "span vertical overflow"];
  const base: ScreenGroups = {
    "app/stage": [
      { on: ["pl home/card-list-room"], issues: stage },
      {
        platform: "linux",
        on: ["pl home/card-list-room"],
        issues: ["div horizontal overflow"],
      },
      { on: ["en-XA home/card-list-room"], issues: ["span text: Mock Model"] },
    ],
    "cards/record": [{ on: ["pl activity"], issues: ["data-record-card horizontal overflow"] }],
  };
  const growth = (on: string, issues: string[], owner = "app/stage", platform?: "linux") =>
    screenPlatforms.map((runner) =>
      screenAdditions(
        base,
        {
          ...base,
          [owner]: [...(base[owner] ?? []), { platform, on: [on], issues }],
        },
        runner,
        drawnBefore(new Set(["card-list-room"])),
      ),
    );
  // The same faults, more often than any one old screen shows them.
  expect(growth("pl home/card-new", [...stage, ...stage])).toEqual([[], [], []]);
  expect(growth("en-XA home/card-new", ["span text: Mock Model"])).toEqual([[], [], []]);
  expect(growth("pl home/card-new", ["div horizontal overflow"], "app/stage", "linux")).toEqual([
    [],
    [],
    [],
  ]);
  const newKind = (issue: string, owner = "app/stage") => [
    `${owner}: pl home/card-new: ${issue} is new to ${owner} in this language; fix it rather than growing the language ledger`,
  ];
  // A kind the owner holds only on another runner, in another language or under another owner is new.
  expect(growth("pl home/card-new", ["div horizontal overflow"])).toEqual([
    newKind("div horizontal overflow"),
    [],
    newKind("div horizontal overflow"),
  ]);
  expect(growth("pl home/card-new", ["span text: Mock Model"])).toEqual(
    screenPlatforms.map(() => newKind("span text: Mock Model")),
  );
  expect(growth("pl home/card-new", ["data-record-card horizontal overflow"])).toEqual(
    screenPlatforms.map(() => newKind("data-record-card horizontal overflow")),
  );
  expect(growth("pl home/card-new", stage, "cards/record")).toEqual(
    screenPlatforms.map(() => stage.flatMap((issue) => newKind(issue, "cards/record"))),
  );
});

// A screen the base drew may hold an exception its ledger dropped, and another sweep's screen has no seed to be new by.
it("keeps every screen the base drew to its own old findings", () => {
  const issues = ["span vertical overflow"];
  const base: ScreenGroups = {
    "app/stage": [{ on: ["pl home/card-list-room", "pl home/card-place"], issues }],
    "settings/general": [{ on: ["pl settings/general"], issues }],
  };
  const drawn = drawnBefore(new Set(["card-list-room", "card-place", "card-old"]));
  for (const [owner, screen] of [
    ["app/stage", "pl home/card-old"],
    ["settings/general", "pl settings/new"],
    ["settings/general", "pl home"],
  ] as const) {
    const now = { ...base, [owner]: [...(base[owner] ?? []), { on: [screen], issues }] };
    expect(screenAdditions(base, now, "mac", drawn)).toEqual([
      `${owner}: ${screen}: span vertical overflow is new; fix it rather than growing the language ledger`,
    ]);
  }
  // A fix that drops an old screen's exception cannot pay for restoring another.
  const now = {
    ...base,
    "app/stage": [{ on: ["pl home/card-list-room"], issues: [...issues, ...issues] }],
  };
  expect(screenAdditions(base, now, "mac", drawn)).toHaveLength(1);
});
