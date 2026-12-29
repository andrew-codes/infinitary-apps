import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import tokyoClock from "../../../tests/fixtures/personal-skills/tokyo-clock/manifest.json";
import { harness } from "../../../tests/helpers/pluginInstallerHarness";
import { checkoutScratchDir } from "../../../tests/helpers/scratchDirs";
import { consentCardId } from "./pluginInstaller";

/**
 * Outside issue #2052, reported from the Windows app: a panel added from a
 * person's own folder asked for a name in its manifest and showed a maker.
 * The real installer, record and panel loader take a nameless one from a real
 * Windows folder here; `folderMaker.bounded.test.ts` holds the whole rule on
 * the other systems, and `tests/e2e/installed-panels.spec.ts` its header.
 */
describe.runIf(process.platform === "win32")("a panel from a person's own Windows folder", () => {
  it("is added with no maker, from a card naming the whole folder", async () => {
    // The personal workspace starts as a real git repository, whose commit can
    // wait seconds on the temp folder's disk (docs/testing/flush-heavy-tests.md).
    const h = await harness({ scratch: checkoutScratchDir });
    try {
      const folder = h.plugin("my-clock", {
        "manifest.json": JSON.stringify(tokyoClock),
        "panel.tsx": readFileSync(
          join(process.cwd(), "tests/fixtures/personal-skills/tokyo-clock/panel.tsx"),
          "utf8",
        ),
      });
      expect(folder).toMatch(/^[A-Z]:\\.*\\my-clock$/i);
      await h.installer.install({ source: "path", spec: folder });
      const card = h.cards().find((one) => one.id === consentCardId("my-clock"));
      expect(card?.title).toBe("Add the Tokyo panel?");
      expect(card?.body).toContain(`${folder.slice(0, -"my-clock".length)}<b>my-clock</b>`);
      expect(card?.body).toContain(m.cardConsentNoMaker());
      h.supervisor.cardActions.act(consentCardId("my-clock"), "add");
      await h.settled();
      expect(h.installed()).toMatchObject([
        {
          id: "my-clock",
          title: "Tokyo",
          by: null,
          error: null,
          frame: { version: expect.any(String) },
        },
      ]);
      expect(h.feed()).toEqual(['added "Tokyo"']);
    } finally {
      h.personal.dispose();
    }
  });
});
