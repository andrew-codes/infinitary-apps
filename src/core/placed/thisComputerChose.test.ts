import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Router } from "@core/routing/router";
import { HERE, HERE_IN, placesAs } from "@shared/deviceNames";
import { inLanguage } from "@shared/i18n/current";
import { englishOf, type Said, wordSaid } from "@shared/i18n/said";
import { placementReasonSaid } from "@shared/placement";
import { describe, expect, it } from "vitest";
import { opus, pickWorld, world } from "../../../tests/helpers/automaticPlacementWorld";
import {
  orderPolicyOnlyRoute,
  preparePolicyOnlyRoute,
} from "../../../tests/helpers/policyOnlyRouting";
import { taskFeedLine } from "../tasks/taskFeed";

/**
 * INF-16993: Automatic's line saying it chose the first mate's own computer,
 * by its ordinary rules or by the decision model with no direction quoted,
 * named it by its placement row's English name, "This computer", with a
 * capital mid-sentence and in English whatever the app's language.
 */
function choseLine(w: ReturnType<typeof world>, taskId: string) {
  const record = w.tasks.get(taskId);
  if (!record) throw new Error("The task is gone.");
  const lines = w.tasks
    .timeline(taskId)
    .filter((event) => event.text.startsWith("Automatic chose"))
    .map((event) => taskFeedLine(record, event));
  expect(lines).toHaveLength(1);
  const line = lines[0];
  if (!line?.said) throw new Error("Activity's line carries no fact.");
  return { text: line.text, said: line.said };
}

const german = (fact: Said) => inLanguage("de", () => wordSaid(fact));

describe("Automatic's choice of this computer", () => {
  it("says this computer in Activity when its ordinary rules choose it", async () => {
    const w = world();
    try {
      const task = w.task("home", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ computerId: null });
      const line = choseLine(w, task.id);
      expect(line.text).toBe(
        "Automatic chose this computer: it can run this project and had room to start.",
      );
      expect(german(line.said)).toBe(
        "Automatisch hat die Aufgabe diesem Computer zugewiesen: Dort läuft dieses Projekt, und es gab Platz zum Starten.",
      );
      // Another computer's window names the first mate's computer.
      expect(englishOf(placesAs(line.said, "Mac mini"))).toBe(
        "Automatic chose Mac mini: it can run this project and had room to start.",
      );
    } finally {
      w.dispose();
    }
  });

  it("says this computer in Activity when the decision model picks it with no direction quoted", async () => {
    const w = pickWorld({
      allowed: () => true,
      pick: async () => ({ computerId: null, mode: "start", source: "jev/jev-1.13.0" }),
    });
    try {
      const task = w.task("picked", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ computerId: null });
      const line = choseLine(w, task.id);
      expect(line.text).toBe(
        "Automatic chose this computer: the decision model picked it, reading your standing directions (answered by jev/jev-1.13.0).",
      );
      expect(german(line.said)).toBe(
        "Automatisch hat die Aufgabe diesem Computer zugewiesen: Das Entscheidungsmodell hat sich nach deinen dauerhaften Vorgaben dafür entschieden (beantwortet von jev/jev-1.13.0).",
      );
    } finally {
      w.dispose();
    }
  });

  it("says this computer in Activity for a start on the runtime default, which names no model", async () => {
    const unnamed = { ...opus, result: { bucket: opus.result.bucket, rule: opus.result.rule } };
    const w = world(undefined, {
      router: {
        prepare: preparePolicyOnlyRoute,
        inOrder: orderPolicyOnlyRoute,
        preview: () => unnamed,
        commit: () => unnamed.result,
      } as unknown as Router,
    });
    try {
      const task = w.task("default", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ computerId: null });
      expect(w.tasks.get(task.id)).toMatchObject({ placement: null });
      expect(choseLine(w, task.id).text).toBe(
        "Automatic chose this computer: it can run this project and had room to start.",
      );
    } finally {
      w.dispose();
    }
  });

  it("says this computer in each catalog language's own words", () => {
    const basis = { taskId: "plan", taskKey: "INF-1870", computerId: null };
    const reasons: readonly [string, Said][] = [
      ["by the ordinary rules", placementReasonSaid({ computerId: null, computerName: HERE.This })],
      [
        "beside its basis",
        placementReasonSaid({ computerId: null, computerName: HERE.This, basis }),
      ],
      [
        "by the decision model",
        placementReasonSaid({ computerId: null, computerName: HERE.This, picked: {} }),
      ],
      [
        "by a named decision model",
        placementReasonSaid({
          computerId: null,
          computerName: HERE.This,
          picked: { source: "jev/jev-1.13.0" },
        }),
      ],
    ];
    const languages = readdirSync(join(import.meta.dirname, "../../shared/i18n/messages"));
    expect(languages.length).toBeGreaterThan(1);
    for (const language of languages) {
      const forms = (HERE_IN[language] ?? []).map((form) =>
        typeof form === "string" ? form : form[0],
      );
      for (const [what, fact] of reasons) {
        const worded = inLanguage(language, () => wordSaid(fact));
        expect(worded, `${language}, ${what}`).toBeDefined();
        expect(worded, `${language}, ${what}`).not.toContain(HERE.This);
        expect(
          forms.some((form) => worded?.includes(form)),
          `${language}, ${what}: ${worded}`,
        ).toBe(true);
      }
    }
  });
});
