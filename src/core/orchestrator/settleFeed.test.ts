import { inLanguage } from "@shared/i18n/current";
import { englishOf, saidPart, wordSaid } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import { FakeForge } from "../../../tests/helpers/prCiHarness";
import {
  HEAD,
  PR,
  settleWorld,
  standingApproval,
  TASK,
} from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { LEFT_OUT_WORDS } from "../batches/combine";
import type { ForgePull } from "../forge";
import { ActivityStore } from "../storage/activityStore";
import { seedTask } from "../tasks/seedTask";
import { recentFeed } from "../tasks/taskFeed";
import { batchPlaceAttempt } from "./batchPlaceAttempt";
import { closedUnmerged, hostRemoved, readinessStop, readinessStops } from "./mergeHostState";
import { guidanceOutcome, type PrOutcome, withdrawnOutcome } from "./mergeOutcome";
import { settleFeedSaid } from "./settleService";

// INF-7274's review: a local merge refused because the default branch is
// open in another folder keeps its plain line as a fact, worded in the
// language of whoever reads the feed, not the one the app spoke when it
// refused.
describe("a refused local merge's feed line", () => {
  const refusal = {
    ok: false,
    text: "Cannot merge: main is checked out at /work/video-script; switch that folder to another branch first.",
    problem:
      "main is checked out at /work/video-script; switch that folder to another branch first.",
  };

  it("saves English beside it and words German where it is read, whatever the app spoke then", () => {
    const fact = inLanguage("de", () => settleFeedSaid("land", refusal));
    if (typeof fact === "string") throw new Error(`expected a fact, got "${fact}"`);
    expect(englishOf(fact)).toBe(
      "Cannot merge: the branch it merges into is open in another folder - switch that folder to another branch first",
    );
    expect(inLanguage("de", () => wordSaid(fact))).toBe(
      "Zusammenführen nicht möglich: der Branch, in den es zusammengeführt wird, ist in einem anderen Ordner geöffnet – wechsle dort zuerst zu einem anderen Branch",
    );
  });
});

// The captain chose, on INF-4883's review, that the line after a merge past
// the branch rules say what it went past in every shipped language. A merge
// that keeps its task open shows its line through the task's note, so the
// note keeps the merge's own fact, as a merged close does.
describe("a merge that keeps its task open", () => {
  it("shows the merge's own line in Activity, worded in the reader's language", () => {
    const world = settleWorld();
    world.settle.finishContinued(TASK, undefined, {
      ok: true,
      text: "Merged #23 on GitHub with failed checks.",
      line: "Merged #23 on GitHub with failed checks",
      lineSaid: { m: "mergedChangeWithFailedChecks", a: { change: "#23", place: "GitHub" } },
      continued: true,
    });
    const line = recentFeed(world.tasks, new ActivityStore(world.db), 50).find((each) =>
      each.text.includes("#23"),
    );
    expect(line?.text).toBe("Merged #23 on GitHub with failed checks");
    const said = line?.said;
    if (!said) throw new Error(`the line saved no fact: ${line?.text}`);
    expect(inLanguage("de", () => wordSaid(said))).toBe(
      "#23 auf GitHub mit fehlgeschlagenen Überprüfungen zusammengeführt",
    );
  });
});

// The ask, a follow-up to outside issue #1408: the app's own merge of a pull
// request, refused by a hold, showed that hold in English in every language.
// Each case holds the merge while its request is out, as the last look finds
// it, and reads the Activity line that the refusal saved.
describe("the app's own merge of a pull request that a hold refuses", () => {
  type World = ReturnType<typeof settleWorld>;

  async function refusedLine(hold: (world: World) => void) {
    const world = settleWorld();
    world.live.autonomy = true;
    world.merge = async (_guard, boundary) => {
      hold(world);
      const refusal = boundary?.beforeDispatch(HEAD);
      return refusal
        ? withdrawnOutcome(refusal)
        : { ok: true, text: `Merged #${PR} on GitHub.`, receipt: { head: HEAD } };
    };
    const answer = await world.settle.reportCardSettle(
      TASK,
      "merge-pr",
      undefined,
      undefined,
      undefined,
      "app",
    );
    const line = recentFeed(world.tasks, new ActivityStore(world.db), 50).find((each) =>
      each.text.startsWith("Cannot merge"),
    );
    if (!line?.said) throw new Error(`the line saved no fact: ${line?.text ?? "no line"}`);
    const said = line.said;
    return { answer, english: line.text, german: inLanguage("de", () => wordSaid(said)) };
  }

  it.each<[string, (world: World) => void, string, string]>([
    [
      "a question about it opened",
      (world) =>
        world.cards.put({
          id: "card-question",
          taskId: TASK,
          author: "crewmate",
          priority: 1,
          title: "Which meter reads first?",
          meta: TASK,
          body: "<p>Which meter reads first?</p>",
          actions: [
            { id: "left", label: "The left one", default: true },
            { id: "right", label: "The right one" },
          ],
          status: "ready",
          createdAt: 1_000,
        }),
      "Cannot merge: a question about it is waiting for your answer - answer it, or press Merge yourself",
      "Zusammenführen nicht möglich: eine Frage dazu wartet auf deine Antwort – beantworte sie oder führe sie selbst zusammen",
    ],
    [
      "its crewmate started working",
      (world) => {
        world.live.runtime = "streaming";
      },
      "Cannot merge: its crewmate is still working - press Merge once it finishes",
      "Zusammenführen nicht möglich: ihr Crewmitglied arbeitet noch – führe sie zusammen, sobald es fertig ist",
    ],
    [
      "its project's settings changed",
      (world) => world.repos.configure("project", { rigor: "reviewed" }),
      "Cannot merge: its settings changed while it was merging - press Merge to try again",
      "Zusammenführen nicht möglich: ihre Einstellungen haben sich während des Zusammenführens geändert – führe sie erneut zusammen",
    ],
    [
      "it was set to ask first",
      (world) => {
        world.live.autonomy = false;
      },
      "Cannot merge: this merge is yours to decide - press Merge on its card",
      "Zusammenführen nicht möglich: über dieses Zusammenführen entscheidest du – führe sie auf ihrer Karte zusammen",
    ],
  ])("names the hold in the reader's language when %s", async (_case, hold, english, german) => {
    const line = await refusedLine(hold);
    expect(line.answer.ok).toBe(false);
    expect(line.english).toBe(english);
    expect(line.german).toBe(german);
  });

  it("names the part it waits on by its key", async () => {
    let key = "";
    const line = await refusedLine((world) => {
      key = seedTask(world.tasks, {
        id: "meter-part",
        title: "Calibrate the second meter",
        parentId: TASK,
        status: "queued",
      }).key;
    });
    expect(key).not.toBe("");
    expect(line.english).toContain(key);
    expect(line.german).toContain(key);
    expect(line.german).toMatch(/^Zusammenführen nicht möglich: /);
  });

  it("words the host's own hold in the reader's language, naming the host", () => {
    const { plain, plainSaid } = readinessStops("git.example.com").blocked;
    const fact = settleFeedSaid("merge-pr", {
      ok: false,
      text: "Cannot merge yet: git.example.com reads !71 as blocked.",
      plain,
      plainSaid,
    });
    if (typeof fact === "string") throw new Error(`expected a fact, got "${fact}"`);
    expect(englishOf(fact)).toBe(
      "Cannot merge: git.example.com holds it for a required review or another rule on the main branch",
    );
    expect(inLanguage("de", () => wordSaid(fact))).toBe(
      "Zusammenführen nicht möglich: git.example.com hält sie für ein erforderliches Review oder eine andere Regel auf dem Hauptbranch zurück",
    );
  });
});

// The ask, the follow-up to the holds above: every other reason Activity gives for a refused
// merge reads in the reader's language too. Each refusal here is the one the merge itself
// answers for the pull request, batch or failure named, and each line is what Activity saves.
describe("a refused merge's remaining reasons", () => {
  const worded = (refused: PrOutcome | undefined) => {
    if (!refused) throw new Error("nothing refused the merge");
    const fact = settleFeedSaid("merge-pr", refused);
    if (typeof fact === "string") throw new Error(`expected a fact, got "${fact}"`);
    return { english: englishOf(fact), german: inLanguage("de", () => wordSaid(fact)) };
  };
  const forge = new FakeForge();
  const pull = (patch: Partial<ForgePull>): ForgePull => ({
    number: PR,
    state: "open",
    merged: false,
    headSha: HEAD,
    branch: "fm/task-meter",
    base: "main",
    readiness: "clean",
    ...patch,
  });
  const placed = (place: Parameters<typeof batchPlaceAttempt>[1]) =>
    batchPlaceAttempt(forge, place, { head: HEAD });

  it.each<[string, () => PrOutcome | undefined, string, string]>([
    [
      "its pull request is no longer open",
      () => readinessStop(forge, pull({ state: "closed" }), { head: HEAD }),
      "Cannot merge: its pull request is no longer open",
      "Zusammenführen nicht möglich: ihr Pull Request ist nicht mehr offen",
    ],
    [
      "its pull request was closed without merging",
      () => closedUnmerged(forge, pull({ state: "closed" })),
      "Cannot merge: its pull request was closed without merging",
      "Zusammenführen nicht möglich: ihr Pull Request wurde geschlossen, ohne zusammengeführt zu werden",
    ],
    [
      "it moved past the approved version",
      () => readinessStop(forge, pull({ headSha: "b".repeat(40) }), { head: HEAD }),
      "Cannot merge: it changed after the version you approved",
      "Zusammenführen nicht möglich: sie hat sich nach der von dir bestätigten Version geändert",
    ],
    [
      "the host's merge queue removed it",
      () => hostRemoved(forge, { number: PR, branch: "fm/task-meter", headSha: HEAD, url: null }),
      "Cannot merge: it was removed from the merge queue without merging",
      "Zusammenführen nicht möglich: sie wurde aus der Merge-Warteschlange entfernt, ohne zusammengeführt zu werden",
    ],
    [
      "newer words wait for its crewmate",
      () => guidanceOutcome("the captain's newer words wait for the crewmate's declaration"),
      "Cannot merge: its crewmate has not answered your newer message yet",
      "Zusammenführen nicht möglich: ihr Crewmitglied hat noch nicht auf deine neuere Nachricht geantwortet",
    ],
    [
      "its batch left it out",
      () => placed({ state: "left-out", reason: LEFT_OUT_WORDS.conflict }),
      "Cannot merge: it was left out of its batch",
      "Zusammenführen nicht möglich: sie wurde nicht in ihr Bündel aufgenommen",
    ],
    [
      "its batch sent it back",
      () => placed({ state: "sent-back", reason: "Its date test fails.", number: 31 }),
      "Cannot merge: it was sent back from its batch",
      "Zusammenführen nicht möglich: sie wurde aus ihrem Bündel zurückgeschickt",
    ],
    [
      "its batch's checks failed",
      () => placed({ state: "failed", checks: ["unit-tests"], number: 31 }),
      "Cannot merge: the checks of its batch failed",
      "Zusammenführen nicht möglich: die Überprüfungen ihres Bündels sind fehlgeschlagen",
    ],
    [
      "it waits on another change in a loop",
      () =>
        placed({
          state: "waiting",
          place: "line",
          loop: { path: ["INF-11400"] },
        }),
      "Cannot merge: it waits on INF-11400, in a loop of changes that wait on each other",
      "Zusammenführen nicht möglich: sie wartet auf INF-11400, in einem Kreis von Änderungen, die aufeinander warten",
    ],
    [
      "the host could not be reached",
      () => ({
        ok: false,
        text: "Cannot merge: could not reach GitHub: socket hang up",
        problem: "could not reach GitHub: socket hang up",
      }),
      "Cannot merge: could not reach the project's host - try again",
      "Zusammenführen nicht möglich: der Host des Projekts war nicht erreichbar – versuche es erneut",
    ],
    [
      "it failed in a way no rule knows",
      () => ({ ok: false, text: "Cannot merge: boom", problem: "boom" }),
      "Cannot merge: something went wrong - try again",
      "Zusammenführen nicht möglich: etwas ist schiefgelaufen – versuche es erneut",
    ],
  ])("say it in the reader's language when %s", (_case, refuse, english, german) => {
    expect(worded(refuse())).toEqual({ english, german });
  });

  it("say it in the reader's language when the approval ends while its request is out", async () => {
    const world = settleWorld();
    const standing = standingApproval();
    const waiting = standingApproval({
      id: "approval-2",
      generation: 2,
      target: { ...standing.target, prNumber: PR + 1, branch: "fm/task-meter-docs" },
    });
    seedDelivery(world.tasks, TASK, { mergeAuthorization: { ...standing, queued: [waiting] } });
    world.merge = async (guard) => {
      world.approvals.revokeMergeAuthorization(
        TASK,
        saidPart("recordNoteMergeWhyCaptainInterrupted"),
      );
      const refusal = guard?.beforeDispatch(HEAD);
      return refusal ? withdrawnOutcome(refusal) : { ok: true, text: "Merged." };
    };
    await world.settle.reportCardSettle(TASK, "merge-pr");
    const feed = recentFeed(world.tasks, new ActivityStore(world.db), 50);
    const read = (language: "en" | "de") =>
      feed.map(({ said, text }) => (said ? inLanguage(language, () => wordSaid(said)) : text));
    const german = read("de");
    expect(read("en")).toEqual(
      expect.arrayContaining([
        "Noted: The captain's kept merge approval ended: the captain interrupted the crewmate.",
        `Noted: The kept merge approvals of #${PR + 1} ended too: the captain interrupted the crewmate.`,
      ]),
    );
    expect(german).toContain(
      "Zusammenführen nicht möglich: die Bestätigung zum Zusammenführen ist beendet",
    );
    expect(german).toContain(
      "Notiert: Die vorgemerkte Bestätigung des Kapitäns zum Zusammenführen ist beendet: der Kapitän hat das Crewmitglied unterbrochen.",
    );
    expect(german).toContain(
      `Notiert: Die vorgemerkten Bestätigungen zum Zusammenführen von #${PR + 1} sind ebenfalls beendet: der Kapitän hat das Crewmitglied unterbrochen.`,
    );
  });
});
