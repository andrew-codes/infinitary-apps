import type { ChangePresentation, StagedChangePresentation } from "@shared/changePresentation";
import { describe, expect, it, vi } from "vitest";
import { BRANCH, HEAD, home, REPO, STORY, TASK } from "../../../tests/helpers/ownBatchChangeHome";
import { BATCH_OPEN_WORDS } from "./changePublication";
import { MERGE_CARD_WORDS } from "./mergeCardSteps";
import { batchSquash } from "./storySquash";

describe("a new story of a change its batch already carries", () => {
  // Intent: the outside request #1080 and the captain's approved plan for it (INF-19800): say
  // before confirmation that new commit words restart the batch's checks for every change in it
  // and that the earlier message avoids this, say it again after, and block nothing.
  it.each(["open_change", "show_merge_card"])(
    "says before and after a story is confirmed with %s that its new commit message restarts its batch's checks, and says nothing for a new title alone",
    async (tool) => {
      const at = home();
      vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(HEAD);
      await at.confirmed();
      at.guard();
      await at.batches.enqueue(REPO, {
        taskId: TASK,
        branch: BRANCH,
        head: HEAD,
        ...batchSquash(STORY),
        at: 1_000,
      });
      await at.pass();
      const version = at.open()?.head;
      expect(version).toBeDefined();
      const { revision: _revision, taskId: _task, destination: _where, ...words } = STORY;
      const tell = async (revision: number, changed: Partial<ChangePresentation>) => {
        const before = await at.service.publication.preparePresentation(TASK, {
          ...words,
          ...changed,
          version: 2,
          checked: [{ check: "Date tests", result: "The parser's date tests passed." }],
        } as StagedChangePresentation);
        expect(before).toContain(`Prepared presentation ${revision} for ${HEAD}.`);
        const title = changed.title ?? STORY.title;
        const after =
          tool === "open_change"
            ? await at.service.publication.open(TASK, { title, presentation: revision })
            : await at.service.mergeCard.walk(TASK);
        await at.pass();
        return { before, after };
      };

      const title = "fix(parser): keep a date's own time zone";
      const retitled = await tell(2, { title });
      expect(retitled.before).not.toContain("Note:");
      expect(JSON.stringify(retitled.after)).not.toContain("Note:");
      expect(at.open()).toMatchObject({ head: version, members: [{ title }] });

      const subject = "fix(parser): keep the offset a date was written with";
      const reworded = await tell(3, {
        title,
        squash: { subject, body: STORY.squash?.body as string },
      });
      expect(reworded.before).toContain(BATCH_OPEN_WORDS.willRestartChecks(STORY.title));
      expect(reworded.after).toEqual(
        tool === "open_change"
          ? `${BATCH_OPEN_WORDS.confirmed(BRANCH)}\n\n${BATCH_OPEN_WORDS.restartsChecks}`
          : expect.objectContaining({
              did: [
                `${MERGE_CARD_WORDS.batchConfirmed(BRANCH)} ${BATCH_OPEN_WORDS.restartsChecks}`,
              ],
            }),
      );
      expect(at.open()?.head).not.toBe(version);
      expect(at.open()?.members[0]).toMatchObject({ title, squashSubject: subject });
    },
  );
});
