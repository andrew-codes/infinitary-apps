import { describe, expect, it } from "vitest";
import { SETTLED_BY_REPLY_ACTION_ID } from "./endedCard";
import { inLanguage } from "./i18n/current";
import { cardWordsMark, englishOf, said, wordSaid } from "./i18n/said";
import { pastCardEndingSaid, pastCardEndingWords, pastEndingWords } from "./pastCard";

describe("pastEndingWords", () => {
  it("says each way a card ended in the captain's words", () => {
    const at = 1;
    expect(pastEndingWords({ how: "chose", at, actionId: "go", label: "Approve and build" })).toBe(
      "You chose Approve and build",
    );
    expect(pastEndingWords({ how: "chose", at, label: "Merge", by: "crewmate" })).toBe(
      "Its crewmate chose Merge",
    );
    expect(pastEndingWords({ how: "dismissed", at })).toBe("Closed without choosing");
    expect(pastEndingWords({ how: "author-withdrawal", at })).toBe("Withdrawn by its author");
    expect(pastEndingWords({ how: "host-withdrawal", at })).toBe("Taken down by the app");
    expect(pastEndingWords({ how: "task-retired", at })).toBe("Taken down when the task ended");
    expect(pastEndingWords({ how: "duplicate", at })).toBe("Closed as a duplicate");
    expect(pastEndingWords({ how: "unknown", at })).toBe("Closed");
  });
});

describe("pastCardEndingWords", () => {
  // INF-500: the home's own receipt of a body-script choice on a first mate
  // card (INF-81's past-frame-main-reproduction.json) read "You chose".
  const scripted = {
    author: "firstmate" as const,
    ending: {
      how: "chose" as const,
      at: 1792413753302,
      actionId: "body",
      label: "Keep this chart",
      by: "frame" as const,
    },
  };

  it("credits a body script's choice to its card's author, never the captain", () => {
    expect(pastCardEndingWords(scripted)).toBe("Your first mate chose Keep this chart");
    expect(pastCardEndingWords({ ...scripted, author: "crewmate" })).toBe(
      "Its crewmate chose Keep this chart",
    );
    // A host card's script chooses for the first mate, as its resolution does.
    expect(pastCardEndingWords({ ...scripted, author: "host" })).toBe(
      "Your first mate chose Keep this chart",
    );
  });

  it("keeps the captain's own click his, whoever wrote the card", () => {
    const clicked = { ...scripted, ending: { ...scripted.ending, by: "captain" as const } };
    expect(pastCardEndingWords(clicked)).toBe("You chose Keep this chart");
    expect(pastCardEndingWords({ ...clicked, author: "crewmate" })).toBe(
      "You chose Keep this chart",
    );
  });
});

// INF-15160: a task record's Cards row says how each closed card ended in the
// reader's language, as the past card's own line does, from this fact.
describe("pastCardEndingSaid", () => {
  const at = 1797605793969;
  // The project move card's body (`MOVE_CARD_SAID`, projectChanges.ts).
  const move = {
    author: "host" as const,
    body: cardWordsMark([
      said("projectsMoveTitleOwn", { repositories: "harbour-charts" }),
      said("projectsMoveApply"),
      said("projectsMoveNotNow"),
    ]),
    ending: {
      how: "chose" as const,
      at,
      actionId: "apply",
      label: "Apply move",
      by: "captain" as const,
    },
  };
  const french = (past: Parameters<typeof pastCardEndingSaid>[0]) =>
    inLanguage("fr", () => wordSaid(pastCardEndingSaid(past)));

  it("words a chosen button from the fact its card saved, as the past card's line does", () => {
    expect(englishOf(pastCardEndingSaid(move))).toBe("You chose Apply move");
    expect(french(move)).toBe("Vous avez choisi Appliquer le déplacement");
    expect(inLanguage("ar", () => wordSaid(pastCardEndingSaid(move)))).toBe("اخترت تطبيق النقل");
    // The first mate pictures card's Move button fills its model's name (hostCards.ts).
    const pictures = {
      author: "host" as const,
      body: cardWordsMark([
        said("cardPicturesUnreadTitle"),
        said("cardPicturesUnreadMove", { model: "Claude Opus 5.5" }),
        said("cardPicturesUnreadSettings"),
      ]),
      ending: { ...move.ending, actionId: "move", label: "Move to Claude Opus 5.5" },
    };
    expect(french(pictures)).toBe("Vous avez choisi Passer à Claude Opus 5.5");
  });

  it("keeps a label its card saved no fact for in the words it was written in", () => {
    const plan = {
      author: "firstmate" as const,
      body: "<p>Chart the harbour from the soundings.</p>",
      ending: {
        how: "chose" as const,
        at,
        actionId: "go",
        label: "Approve and build",
        by: "captain" as const,
      },
    };
    expect(french(plan)).toBe("Vous avez choisi Approve and build");
    expect(englishOf(pastCardEndingSaid(plan))).toBe("You chose Approve and build");
  });

  it("words every other ending in the reader's language", () => {
    const body = "<p>Soundings are in.</p>";
    const settled = {
      author: "crewmate" as const,
      body,
      ending: {
        how: "chose" as const,
        at,
        actionId: SETTLED_BY_REPLY_ACTION_ID,
        label: "Settled by your reply",
        by: "crewmate" as const,
      },
    };
    expect(french(settled)).toBe("Réglée par votre réponse");
    expect(french({ author: "crewmate", body, ending: { how: "dismissed", at } })).toBe(
      "Fermée sans choix",
    );
    expect(french({ author: "crewmate", body, ending: { how: "duplicate", at } })).toBe(
      "Fermée comme doublon",
    );
  });
});

// INF-15156: a past note saves the button pressed in English, as
// `CardService.readNote` does, and a French window read "Vous avez choisi Got it".
describe("a past note's button", () => {
  const read = { how: "chose" as const, at: 1, actionId: "note-done", by: "captain" as const };

  it("reads in the window's language", () => {
    expect(
      inLanguage("fr", () =>
        pastEndingWords({ ...read, label: "Got it", labelSaid: { m: "cardGotIt" } }),
      ),
    ).toBe("Vous avez choisi Compris");
    expect(
      inLanguage("ar", () =>
        pastEndingWords({ ...read, label: "Done", labelSaid: { m: "cardAnswerDone" } }),
      ),
    ).toBe("اخترت تم");
  });

  it("reads in the reader's language on the record's Cards row, its English as before", () => {
    const note = {
      author: "crewmate" as const,
      body: "<p>The checklist has three open items; I am fixing the first.</p>",
      ending: { ...read, label: "Got it", labelSaid: { m: "cardGotIt" } },
    };
    expect(pastCardEndingSaid(note)).toEqual({
      m: "pastEndingYouChose",
      a: { label: { m: "cardGotIt" } },
    });
    expect(inLanguage("fr", () => wordSaid(pastCardEndingSaid(note)))).toBe(
      "Vous avez choisi Compris",
    );
    expect(englishOf(pastCardEndingSaid(note))).toBe("You chose Got it");
  });

  it("leaves another choice's label as saved", () => {
    expect(inLanguage("fr", () => pastEndingWords({ ...read, label: "Got it" }))).toBe(
      "Vous avez choisi Got it",
    );
    expect(
      inLanguage("fr", () => pastEndingWords({ ...read, actionId: "go", label: "Got it" })),
    ).toBe("Vous avez choisi Got it");
    expect(inLanguage("fr", () => pastEndingWords({ ...read, label: "Lu" }))).toBe(
      "Vous avez choisi Lu",
    );
  });
});
