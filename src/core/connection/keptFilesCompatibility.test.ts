import { type KeptFilesSaved, keptFilesSavedSchema } from "@shared/keptFiles";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// INF-18986's review: a window from before `kept-files-refused` reads the answer to a chosen time
// strictly, so one with `refused` in it would say the time was not saved when it was.

/** The answer as a view from before the change reads it: the same shape, strict, without `refused`. */
const olderAnswer = keptFilesSavedSchema.omit({ refused: true });

const saved: KeptFilesSaved = {
  length: "week",
  bytes: 0,
  tasks: 0,
  goes: { week: 0, "30-days": 0, "90-days": 0, year: 0, forever: 0 },
  refused:
    "Studio could not delete some of the files: EACCES: permission denied, unlink 'rivet.js'",
};

it("answers an older view its saved time without what stayed, and tells a current view", async () => {
  const at = await home({ dispatch: (async () => saved) as CoreDispatch });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: ["kept-files-there"] });
  const current = await connectClient(grant, {
    changes: ["kept-files-there", "kept-files-refused"],
  });
  try {
    const read = await older.invoke("inf:retention:kept-files:set", ["week"]);
    expect(olderAnswer.parse(read)).toEqual({
      length: "week",
      bytes: 0,
      tasks: 0,
      goes: { week: 0, "30-days": 0, "90-days": 0, year: 0, forever: 0 },
    });
    expect(
      keptFilesSavedSchema.parse(await current.invoke("inf:retention:kept-files:set", ["week"])),
    ).toEqual(saved);
  } finally {
    await older.close();
    await current.close();
  }
});
