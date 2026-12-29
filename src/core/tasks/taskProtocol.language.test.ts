import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { speakLanguage } from "@shared/i18n/load";
import * as m from "@shared/i18n/messages.generated";
import { UNCOMPARED_WAIT } from "@shared/placement";
import { applyTaskBoardDelta } from "@shared/tasks";
import { afterEach, describe, expect, it } from "vitest";
import { taskProtocolFixture } from "../../../tests/helpers/taskProtocol";

/**
 * The board rows the core words follow the language chosen in Settings at
 * once: a queued row's wait line and its since date are worded again and
 * pushed on the language change itself, with no task written (INF-13323).
 */
describe("the board after a language change", () => {
  afterEach(() => setCurrentLanguage(SOURCE_LANGUAGE));

  it("pushes every kept row worded in the new language, with no task written", async () => {
    const f = taskProtocolFixture({ followLanguage: true });
    try {
      f.tasks.create({ id: "queued", title: "Tidy the release notes", prompt: "", repoId: "r1" });
      f.tasks.placement.setPlacementWait("queued", { ...UNCOMPARED_WAIT, since: f.clock() });
      f.tasks.create({ id: "other", title: "Write the changelog", prompt: "", repoId: "r1" });
      await f.settle();
      const [english] = f.boards();
      const englishLine = english?.tasks.find((row) => row.id === "queued")?.queueWait?.line;
      expect(englishLine?.startsWith(`${UNCOMPARED_WAIT.words} · since Jan `)).toBe(true);
      const seq = f.tasks.boardSeq();

      await speakLanguage("de");
      await f.settle();

      const [delta] = f.deltas();
      expect(f.tasks.boardSeq()).toBeGreaterThan(seq);
      const line = delta?.upserts.find((row) => row.id === "queued")?.queueWait?.line;
      expect(line?.startsWith(`${m.placeUncomparedWait()} · seit `)).toBe(true);
      expect(line).toMatch(/ Jan\., /);
      expect(line).not.toContain(UNCOMPARED_WAIT.words);
      // The pushed rows equal a board built from nothing in German, and a
      // client holding the English board takes the delta.
      const applied = english && delta ? applyTaskBoardDelta(english, delta) : null;
      const fresh = f.fresh();
      expect(applied?.tasks).toEqual(fresh.tasks);
      expect(f.protocol.board().tasks).toEqual(fresh.tasks);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("stops listening once disposed", async () => {
    const f = taskProtocolFixture({ followLanguage: true });
    try {
      f.tasks.create({ id: "queued", title: "Q", prompt: "", repoId: "r1" });
      await f.settle();
      f.protocol.dispose();
      const seq = f.tasks.boardSeq();
      await speakLanguage("de");
      await f.settle();
      expect(f.tasks.boardSeq()).toBe(seq);
      expect(f.deltas()).toHaveLength(0);
    } finally {
      f.db.close();
    }
  });
});
