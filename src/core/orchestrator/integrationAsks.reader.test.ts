/**
 * The unsafe data reader's one approval card (docs/forge.md, "A reader's
 * writes"; docs/integrations.md, "A reader's integrations"): its kept write
 * where its project lives and its kept integration call share one card with
 * only Not now and Only this time, and one click runs the ticked rows once;
 * and only a reader's session gets the typed integration tools, which reach
 * its reader rules. Each case drives a real CrewSupervisor through the crew harness.
 * INF-8889's approved plan, part 2 (runbook-offers): a pick on an offer row
 * sends or holds back no write, so each ticked write goes as ticked, and a
 * card closed with no pick retires only its own rows.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  allowFieldOf,
  INTEGRATION_APPROVAL_WORDS,
  type IntegrationApprovalChoice,
  NOT_ALLOWED_WHY,
} from "@shared/integrations";
import {
  APPROVAL_ROW_LIMIT,
  type BuildRowAsk,
  buildRowFieldOf,
  type ForgeWriteAsk,
  type IntegrationAsk,
  type WebReadAsk,
  WRITE_ASK_CAP,
} from "@shared/writeAsk";
import { describe, expect, it, vi } from "vitest";
import {
  bundledRunbooks,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { BUILTIN_OFFERS, builtinOfferRow } from "../../../tests/helpers/readerOffers";
import type { IntegrationAskTaken, TaskIntegrations } from "../integrations";
import { seedProject } from "../workspace/seedProject";
import { CardChoiceUnavailableError } from "./cardActions";
import { CardDrafts } from "./cardDrafts";
import type { CrewmateSpec } from "./crewSession";
import type { WriteAskSent } from "./githubGateway";

fakeCrewTimersEachTest();

const comment: ForgeWriteAsk = {
  id: "comment",
  kind: "github",
  host: "github.com",
  place: "GitHub",
  via: "project",
  method: "POST",
  path: "/repos/octo/meter/issues/12/comments",
  body: JSON.stringify({ body: "Thanks, this reproduces." }),
  at: 1,
};
const note: IntegrationAsk = {
  id: "note",
  kind: "integration",
  integration: "mcp-notes",
  connection: "mcp-notes#1",
  place: "Notes",
  action: "add_note",
  label: "Add a note",
  description: "Adds a note to the end of the list.",
  effect: "changes",
  reason: "Remember issue 12 for the captain.",
  signature: "add_note:changes",
  input: JSON.stringify({ text: "Issue 12 reproduces" }),
  at: 2,
};
const read: IntegrationAsk = {
  ...note,
  id: "read",
  action: "list_notes",
  label: "List notes",
  effect: "reads",
  reason: "Check what the captain already noted.",
  input: "{}",
  at: 3,
};

describe("an unsafe data reader's one approval card", () => {
  it("lists its write and its integration calls as ticked rows, and runs the ticked ones once", async () => {
    const sent = vi.fn(
      async (
        _taskId: string,
        taken: IntegrationAskTaken,
        _choice: string,
      ): Promise<WriteAskSent> =>
        "ask" in taken
          ? {
              ok: true,
              ask: taken.ask,
              call: "",
              place: "",
              outcome: { kind: "ran" },
              answer: "ok",
            }
          : { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } },
    );
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, { sendTakenIntegrationAsk: sent });
    const folder = join(h.paths.fleetDir, "meter");
    mkdirSync(join(folder, ".git"), { recursive: true });
    const repo = seedProject(h.db, { id: "meter", name: "meter", path: folder, setupKind: "init" });
    h.repos.configure(repo.id, { origin: "https://github.com/octo/meter.git" });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Read the waiting issues",
      intent: {
        ...intentOf("read the waiting issues and note the real ones"),
        constraints: [{ kind: "read-only" as const }],
      },
      repoId: repo.id,
      shape: { unsafe_data_reader: true },
    });
    await tick();

    h.tasks.delivery.keepWriteAsk(taskId, comment);
    expect(h.supervisor.integrationAsks.askForge(taskId, comment)).toBe(false);
    for (const ask of [note, read]) {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      expect(h.supervisor.integrationAsks.askIntegration(taskId, ask)).toBe(true);
    }
    await tick();

    const cards = h.supervisor.cards.snapshot().filter((card) => card.taskId === taskId);
    expect(cards.map((card) => card.id)).toEqual(["write-ask-comment"]);
    const card = cards[0];
    expect(card?.title).toBe("Allow these calls?");
    expect(card?.actions.map((action) => action.label)).toEqual([
      INTEGRATION_APPROVAL_WORDS.deny,
      INTEGRATION_APPROVAL_WORDS.once,
    ]);
    expect(card?.body).toContain("POST /repos/octo/meter/issues/12/comments");
    // Each integration row says whether it reads, changes or sends, and names
    // its reason as the crewmate's words, since that model reads strangers'.
    const row = (id: string) => card?.body.split(`data-inf-ask-row="${id}"`)[1]?.split("</li>")[0];
    expect(row("note")).toContain("Notes: Add a note");
    expect(row("note")).toContain(
      "Changes something outside your project. Adds a note to the end of the list.",
    );
    expect(row("note")).toContain("Issue 12 reproduces");
    expect(row("note")).toContain(
      "Why, in the crewmate's words: Remember issue 12 for the captain.",
    );
    expect(row("read")).toContain("Notes: List notes");
    expect(row("read")).toContain("Reads and changes nothing.");
    expect(row("comment")).not.toContain("Reads and changes nothing.");

    expect(
      h.supervisor.cardActions.act(
        "write-ask-comment",
        "once",
        "chrome",
        {
          answers: [
            { name: allowFieldOf("comment"), values: ["allow"], changed: false },
            { name: allowFieldOf("note"), values: [], changed: true },
            { name: allowFieldOf("read"), values: ["allow"], changed: false },
          ],
        },
        { id: "gesture-0001", lifecycleId: card?.lifecycleId, offerId: card?.offerId },
      ),
    ).toEqual({});
    await tick();
    await tick();

    expect(
      sent.mock.calls.map(
        ([, taken, choice]) => `${"ask" in taken ? taken.ask.id : "-"} ${choice}`,
      ),
    ).toEqual(["comment once", "read once"]);
    const left = h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === "note");
    expect(left?.outcome).toEqual({ kind: "refused", why: NOT_ALLOWED_WHY, declined: true });
    expect(h.supervisor.cards.get("write-ask-comment")).toBeUndefined();
  });
});

// INF-7712's approved plan, part 5: "Accepted when rewording #147 on an
// 8-row card keeps #152's row and removes the old #147 reply."
describe("a reword on a reader's full approval card", () => {
  const cardId = "write-ask-offer-152";
  const offer: BuildRowAsk = {
    id: "offer-152",
    kind: "build",
    place: "GitHub",
    issue: 152,
    issueUrl: "https://github.com/octo/meter/issues/152",
    start: "reproduce",
    title: "Reproduce the stuck sync on issue 152",
    goal: "Issue 152's stuck sync is reproduced or ruled out.",
    why: "The reporter says sync stops after sleep.",
    at: 1,
  };
  const reply = (id: string, issue: number, words: string, at: number): ForgeWriteAsk => ({
    ...comment,
    id,
    path: `/repos/octo/meter/issues/${issue}/comments`,
    body: JSON.stringify({ body: words }),
    at,
  });
  const FILLER = "fills-";
  const fullCard = async () => {
    const sent = vi.fn(
      async (_taskId: string, taken: IntegrationAskTaken): Promise<WriteAskSent> =>
        "ask" in taken
          ? { ok: true, ask: taken.ask, call: "", place: "", outcome: { kind: "ran" } }
          : { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } },
    );
    // A row an older build kept names only how it starts, and reads as the
    // built-in offer of that id (docs/saved-data-compatibility.md, "Reader offers").
    const h = setup(fakeCrewmate(), { sendTakenIntegrationAsk: sent, runbooks: bundledRunbooks() });
    const folder = join(h.paths.fleetDir, "meter");
    mkdirSync(join(folder, ".git"), { recursive: true });
    const repo = seedProject(h.db, { id: "meter", name: "meter", path: folder, setupKind: "init" });
    h.repos.configure(repo.id, { origin: "https://github.com/octo/meter.git" });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Read the waiting issues",
      intent: {
        ...intentOf("read the waiting issues and draft a reply to each"),
        constraints: [{ kind: "read-only" as const }],
      },
      repoId: repo.id,
      shape: { unsafe_data_reader: true },
    });
    await tick();
    const rows: (BuildRowAsk | ForgeWriteAsk)[] = [
      offer,
      reply("reply-147", 147, "We will add this soon.", 2),
      ...[148, 149, 150, 151, 153, 154].map((issue, n) =>
        reply(`reply-${issue}`, issue, `Thanks for issue ${issue}.`, n + 3),
      ),
    ];
    // A reword keeps the id of the ask it replaces, as the gateway hands it on.
    const arrive = (ask: BuildRowAsk | ForgeWriteAsk, replaces?: string) => {
      h.tasks.delivery.keepWriteAsk(taskId, ask, replaces);
      return h.supervisor.integrationAsks.askForge(
        taskId,
        replaces === undefined ? ask : { ...ask, id: replaces },
      );
    };
    // The card's last free rows: kept naming it already, since each arrival
    // draws every row again; the last of `rows` then draws them all.
    for (const ask of rows.slice(0, -1)) arrive(ask);
    for (let n = 0; n < APPROVAL_ROW_LIMIT - rows.length; n++)
      h.tasks.delivery.keepWriteAsk(taskId, {
        ...reply(`${FILLER}${n}`, 1000 + n, `Thanks for issue ${1000 + n}.`, 9),
        card: cardId,
      });
    for (const ask of rows.slice(-1)) arrive(ask);
    await tick();
    const body = () => h.supervisor.cards.get(cardId)?.body ?? "";
    const drawn = () =>
      [...body().matchAll(/data-inf-(?:ask|build)-row="([^"]+)"/g)].map((m) => m[1] ?? "");
    /** The rows this file names, without the ones that only fill the card. */
    const shown = () => drawn().filter((id) => !id.startsWith(FILLER));
    const cardOf = (id: string) =>
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === id)?.card;
    expect(drawn()).toHaveLength(APPROVAL_ROW_LIMIT);
    return { h, taskId, sent, arrive, body, shown, cardOf };
  };
  const sentIds = (sent: ReturnType<typeof vi.fn>) =>
    sent.mock.calls
      .map(([, taken]) =>
        "ask" in (taken as IntegrationAskTaken) ? (taken as { ask: { id: string } }).ask.id : "-",
      )
      .filter((id) => !id.startsWith(FILLER));

  it("keeps #152's row and shows the reworded #147 reply in the old one's row", async () => {
    const { arrive, body, shown } = await fullCard();
    const reworded = reply(
      "reworded-147",
      147,
      "We will not add this, because it duplicates #120.",
      40,
    );

    expect(arrive(reworded, "reply-147")).toBe(true);
    await tick();

    expect(shown()).toEqual([
      "reply-147#1",
      "reply-148",
      "reply-149",
      "reply-150",
      "reply-151",
      "reply-153",
      "reply-154",
      "offer-152",
    ]);
    expect(body()).toContain("because it duplicates #120.");
    expect(body()).not.toContain("We will add this soon.");
    expect(body()).not.toContain("data-inf-asks-more");
    expect(body()).not.toContain("Joined while this card waited");
  });

  // A row the captain unticked stays unticked when its words change, even
  // on a build that names rows by id alone, and a click answers only the
  // rows its card drew, refused before the card resolves so its saved picks stay.
  it("keeps a saved untick through a reword and through a click on an offer that drew other rows", async () => {
    const { h, taskId, sent, arrive, body, shown } = await fullCard();
    const drafts = new CardDrafts(h.db, () => {});
    const opened = h.supervisor.cards.get(cardId);
    drafts.change(cardId, {
      since: 0,
      ...(opened?.lifecycleId ? { lifecycle: opened.lifecycleId } : {}),
      answers: [
        { name: allowFieldOf("reply-147"), values: [], changed: true },
        { name: buildRowFieldOf("offer-152"), values: ["skip"], changed: true },
      ],
    });
    arrive(reply("reworded-147", 147, "We will not add this.", 40), "reply-147");
    await tick();
    expect(body()).toContain(`name="${allowFieldOf("reply-147")}"`);
    // A reword kept but never drawn, as when the app stops between the two.
    h.tasks.delivery.keepWriteAsk(
      taskId,
      reply("reworded-148", 148, "Fixed in the next version.", 41),
      "reply-148",
    );
    const saved = () => drafts.read().find((draft) => draft.cardId === cardId)?.answers ?? [];
    const click = (gesture: string) => {
      const card = h.supervisor.cards.get(cardId);
      return h.supervisor.cardActions.act(
        cardId,
        "once",
        "chrome",
        { answers: saved() },
        { id: gesture, lifecycleId: card?.lifecycleId, offerId: card?.offerId },
      );
    };

    expect(() => click("gesture-0001")).toThrow(CardChoiceUnavailableError);
    await tick();

    expect(sent).not.toHaveBeenCalled();
    expect(shown()).toContain("reply-148#1");
    expect(body()).toContain("Fixed in the next version.");
    expect(saved().map(({ name, values }) => [name, values])).toEqual([
      [allowFieldOf("reply-147"), []],
      [buildRowFieldOf("offer-152"), ["skip"]],
    ]);

    click("gesture-0002");
    await tick();
    await tick();

    expect(sentIds(sent)).toEqual([
      "reply-148",
      "reply-149",
      "reply-150",
      "reply-151",
      "reply-153",
      "reply-154",
    ]);
    expect((sent.mock.calls[0]?.[1] as { ask: ForgeWriteAsk } | undefined)?.ask.body).toContain(
      "Fixed in the next version.",
    );
    const outcome = h.tasks
      .get(taskId)
      ?.delivery?.writeAsks?.find((ask) => ask.id === "reply-147")?.outcome;
    expect(outcome).toEqual({ kind: "refused", why: NOT_ALLOWED_WHY, declined: true });
  });

  // A full card starts another; INF-8889's approved plan: a reply to an
  // issue whose offer row waits on a later card goes as the captain ticked it.
  const offerFor = (issue: number, at: number): BuildRowAsk => ({
    ...offer,
    id: `offer-${issue}`,
    issue,
    issueUrl: `https://github.com/octo/meter/issues/${issue}`,
    title: `Reproduce the crash on issue ${issue}`,
    at,
  });
  const clickOnce = (
    h: Awaited<ReturnType<typeof fullCard>>["h"],
    id: string,
    answers: { name: string; values: string[]; changed: true }[],
  ) => {
    const card = h.supervisor.cards.get(id);
    return h.supervisor.cardActions.act(
      id,
      "once",
      "chrome",
      { answers },
      { id: "gesture-0003", lifecycleId: card?.lifecycleId, offerId: card?.offerId },
    );
  };
  const rowsOn = (h: Awaited<ReturnType<typeof fullCard>>["h"], id: string) =>
    [
      ...(h.supervisor.cards.get(id)?.body ?? "").matchAll(/data-inf-(?:ask|build)-row="([^"]+)"/g),
    ].map((m) => m[1]);

  it("sends a ticked reply on its own card's click, though its issue's offer row waits on a later card", async () => {
    const { h, sent, arrive, body, shown, cardOf } = await fullCard();

    expect(arrive(offerFor(154, 50))).toBe(true);
    expect(arrive(reply("reply-160", 160, "Thanks for issue 160.", 51))).toBe(true);
    await tick();

    expect(shown()).toContain("reply-154");
    expect(cardOf("offer-154")).toBe("write-ask-offer-154");
    expect(body()).not.toContain("data-inf-waits-for-build");
    expect(body()).toContain('data-inf-asks-more="2"');
    expect(body()).toContain("They come up on a card of their own once you answer this one.");

    clickOnce(h, cardId, [
      { name: buildRowFieldOf("offer-152"), values: ["start"], changed: true },
    ]);
    await tick();
    await tick();

    expect(sentIds(sent)).toContain("reply-154");
    expect(rowsOn(h, "write-ask-offer-154")).toEqual(["reply-160", "offer-154"]);
  });

  it("refuses an unticked reply whose offer row waits on a later card, where it is", async () => {
    const { h, taskId, sent, arrive, cardOf } = await fullCard();
    arrive(offerFor(154, 50));
    await tick();

    clickOnce(h, cardId, [{ name: allowFieldOf("reply-154"), values: [], changed: true }]);
    await tick();
    await tick();

    expect(sentIds(sent)).not.toContain("reply-154");
    expect(cardOf("reply-154")).toBe(cardId);
    expect(
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === "reply-154")?.outcome,
    ).toEqual({ kind: "refused", why: NOT_ALLOWED_WHY, declined: true });
    expect(rowsOn(h, "write-ask-offer-154")).toEqual(["offer-154"]);
  });

  it("joins a reply kept before the app stopped to the reader's cards at start", async () => {
    const { h, taskId, cardOf } = await fullCard();
    // Kept, then the app stopped before the reply named its card.
    h.tasks.delivery.keepWriteAsk(taskId, reply("reply-170", 170, "Thanks for issue 170.", 70));

    const restarted = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      async () => fakeCrewmate(),
      { runbooks: bundledRunbooks() },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();

    expect(cardOf("reply-170")).toBe("write-ask-reply-170");
    expect(restarted.cards.get(cardId)?.body).toContain('data-inf-asks-more="1"');
    await restarted.disposeAll();
  });

  it("draws the card up again at start, still aside, so a reply named to a later card before a stop shows in its fold", async () => {
    const { h, taskId } = await fullCard();
    // Named to a later card, then the app stopped before the card up was redrawn.
    h.tasks.delivery.keepWriteAsk(taskId, reply("later-152", 152, "We looked into it.", 60));
    h.tasks.delivery.listWriteAsk(taskId, "later-152", "write-ask-later-152");
    expect(h.supervisor.cards.get(cardId)?.body).not.toContain("data-inf-asks-more");
    h.supervisor.cards.setMinimized(cardId, true);

    const restarted = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      async () => fakeCrewmate(),
      { runbooks: bundledRunbooks() },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();

    const body = restarted.cards.get(cardId)?.body ?? "";
    expect(body).toContain('data-inf-asks-more="1"');
    expect(restarted.cards.get(cardId)?.minimized).toBe(true);
    await restarted.disposeAll();
  });

  it("leaves a card set aside as it was at start when nothing on it changed", async () => {
    const { h } = await fullCard();
    h.supervisor.cards.setMinimized(cardId, true);
    const offer = h.supervisor.cards.get(cardId)?.offerId;

    const restarted = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      async () => fakeCrewmate(),
      { runbooks: bundledRunbooks() },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();

    expect(restarted.cards.get(cardId)?.minimized).toBe(true);
    expect(restarted.cards.get(cardId)?.offerId).toBe(offer);
    await restarted.disposeAll();
  });

  it("keeps a card set aside at start when a reply kept before the stop joins it then", async () => {
    const { h, taskId, cardOf } = await fullCard();
    h.supervisor.cards.setMinimized(cardId, true);
    // Kept, then the app stopped before the reply named its card.
    h.tasks.delivery.keepWriteAsk(taskId, reply("later-152", 152, "We looked into it.", 60));

    const restarted = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace },
      async () => fakeCrewmate(),
      { runbooks: bundledRunbooks() },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();

    expect(cardOf("later-152")).toBe("write-ask-later-152");
    expect(restarted.cards.get(cardId)?.body).toContain('data-inf-asks-more="1"');
    expect(restarted.cards.get(cardId)?.minimized).toBe(true);
    await restarted.disposeAll();
  });

  // Older builds held a reply for an issue whose row waited on a full card on
  // a card behind it (`~2`); a saved one still comes up right after its base
  // card, before a card that began later (docs/integrations.md, `pagesOf`).
  it("brings up a card an older build kept behind a full one right after it, before a card that began later", async () => {
    const { h, taskId, arrive, cardOf } = await fullCard();
    // An older build kept this reply before its issue's row arrived, then
    // held it on a card behind the row's full card.
    h.tasks.delivery.keepWriteAsk(taskId, reply("held-154", 154, "We will look at it.", 49));
    arrive(offerFor(154, 50));
    for (const issue of [161, 162, 163, 164, 165, 166, 167])
      arrive(reply(`reply-${issue}`, issue, `Thanks for issue ${issue}.`, issue));
    arrive(reply("reply-170", 170, "Thanks for issue 170.", 170));
    await tick();
    expect(cardOf("reply-167")).toBe("write-ask-offer-154");
    // It listed eight rows on a card, so this reply began one of its own.
    h.tasks.delivery.listWriteAsk(taskId, "reply-170", "write-ask-reply-170");
    h.tasks.delivery.listWriteAsk(taskId, "held-154", "write-ask-offer-154~2");

    clickOnce(h, cardId, []);
    await tick();
    await tick();
    expect(rowsOn(h, "write-ask-offer-154")).toHaveLength(8);

    clickOnce(h, "write-ask-offer-154", []);
    await tick();
    await tick();

    expect(rowsOn(h, "write-ask-offer-154~2")).toEqual(["held-154"]);
    expect(h.supervisor.cards.get("write-ask-reply-170")).toBeUndefined();
  });

  it("closes an offer card as a duplicate with no pick: only its own rows retire, and the next card comes up with the issue's reply", async () => {
    const { h, taskId, sent, arrive } = await fullCard();
    arrive(reply("later-152", 152, "We looked into the stuck sync.", 60));
    arrive(reply("reply-170", 170, "Thanks for issue 170.", 70));
    await tick();
    h.supervisor.cards.put({
      id: "card-earlier-offer",
      taskId,
      author: "host",
      title: "The same offer, raised earlier",
      meta: "",
      body: "<p>Issue 152.</p>",
      actions: [],
      priority: 30,
      status: "ready",
      createdAt: Date.now(),
    });

    expect(
      h.supervisor.flagDuplicate({
        cardId,
        duplicateOf: "card-earlier-offer",
        note: "raised twice",
      }),
    ).toMatchObject({ status: "flagged" });
    await tick();

    const asks = h.tasks.get(taskId)?.delivery?.writeAsks;
    expect(asks?.find((ask) => ask.id === "offer-152")?.outcome?.kind).toBe("refused");
    expect(asks?.find((ask) => ask.id === "later-152")?.outcome).toBeUndefined();
    expect(rowsOn(h, "write-ask-later-152")).toEqual(["later-152", "reply-170"]);
    expect(sent).not.toHaveBeenCalled();
  });

  it("takes a Not now that names no offer, declines only the card's own rows, and brings up the issue's later reply", async () => {
    const { h, taskId, sent, arrive } = await fullCard();
    arrive(reply("later-152", 152, "We looked into the stuck sync.", 60));
    arrive(reply("reply-170", 170, "Thanks for issue 170.", 70));
    await tick();

    h.supervisor.cardActions.act(cardId, "deny", "chrome", { answers: [] });
    await tick();
    await tick();

    const asks = h.tasks.get(taskId)?.delivery?.writeAsks;
    expect(asks?.find((ask) => ask.id === "offer-152")?.outcome).toEqual({
      kind: "refused",
      why: "The captain chose Not now. Nothing was filed.",
    });
    expect(asks?.find((ask) => ask.id === "later-152")?.outcome).toBeUndefined();
    expect(rowsOn(h, "write-ask-later-152")).toEqual(["later-152", "reply-170"]);
    expect(sentIds(sent)).not.toContain("later-152");
    expect(sentIds(sent)).not.toContain("reply-170");
  });

  it("retires the rows of a card its crewmate withdrew, so they no longer count as waiting asks kept", async () => {
    const { h, taskId, arrive, shown } = await fullCard();
    const rows = shown();
    arrive(reply("reply-170", 170, "Thanks for issue 170.", 70));
    await tick();

    h.supervisor.closeCard(cardId, { kind: "crewmate", taskId });
    arrive(reply("reply-171", 171, "Thanks for issue 171.", 71));
    await tick();

    const kept = h.tasks.get(taskId)?.delivery?.writeAsks ?? [];
    expect(kept).toHaveLength(WRITE_ASK_CAP);
    expect(kept.filter((ask) => ask.sentAt === undefined).map((ask) => ask.id)).toEqual([
      "reply-171",
      "reply-170",
    ]);
    for (const ask of kept.filter((one) => rows.includes(one.id)))
      expect(ask.outcome).toEqual({
        kind: "refused",
        why: "You withdrew the approval card this write waited on, so the app never sent it.",
      });
  });

  it("leaves the issue's reply on a later card waiting when its crewmate withdraws the card with the offer row", async () => {
    const { h, taskId, sent, arrive, cardOf } = await fullCard();
    arrive(reply("later-152", 152, "We looked into the stuck sync.", 60));
    arrive(reply("reply-170", 170, "Thanks for issue 170.", 70));
    await tick();
    expect(cardOf("later-152")).toBe("write-ask-later-152");

    const answer = h.supervisor.closeCard(cardId, { kind: "crewmate", taskId });
    await tick();

    expect(answer).not.toContain("Also withdrawn");
    const asks = h.tasks.get(taskId)?.delivery?.writeAsks;
    expect(asks?.find((ask) => ask.id === "later-152")?.outcome).toBeUndefined();
    expect(rowsOn(h, "write-ask-later-152")).toEqual(["later-152", "reply-170"]);
    expect(sent).not.toHaveBeenCalled();
  });

  it("refuses Only this time that names no offer it was read from, and keeps the card up", async () => {
    const { h, sent } = await fullCard();

    expect(() => h.supervisor.cardActions.act(cardId, "once")).toThrow(CardChoiceUnavailableError);
    await tick();

    expect(sent).not.toHaveBeenCalled();
    expect(h.supervisor.cards.get(cardId)).toBeDefined();
  });

  it("brings up the issue's later reply on its own card after Don't file, for the captain to send or decline", async () => {
    const { h, taskId, sent, arrive, cardOf } = await fullCard();
    arrive(reply("later-152", 152, "We looked into the stuck sync.", 60));
    await tick();
    expect(cardOf("later-152")).toBe("write-ask-later-152");

    const card = h.supervisor.cards.get(cardId);
    h.supervisor.cardActions.act(
      cardId,
      "once",
      "chrome",
      { answers: [{ name: buildRowFieldOf("offer-152"), values: ["skip"], changed: true }] },
      { id: "gesture-0004", lifecycleId: card?.lifecycleId, offerId: card?.offerId },
    );
    await tick();
    await tick();

    expect(sentIds(sent)).not.toContain("later-152");
    expect(
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === "later-152")?.outcome,
    ).toBeUndefined();
    expect(rowsOn(h, "write-ask-later-152")).toEqual(["later-152"]);
  });
});

// The nightly product audit (INF-16337): a reader's page ask still on its
// card after its work was done held the first mate's close as done twice,
// since the card still asked the captain. The fix retires the pages, never
// opened, on the reader's finished report and in the first mate's close;
// its writes and offer rows stay.
describe("a reader's waiting pages once its work is done", () => {
  const page: WebReadAsk = {
    id: "page-forum",
    kind: "web",
    url: "https://forum.meter.example/t/idle?from=12",
    place: "forum.meter.example",
    at: 3,
  };
  const offer: BuildRowAsk = {
    id: "offer-152",
    kind: "build",
    place: "GitHub",
    issue: 152,
    issueUrl: "https://github.com/octo/meter/issues/152",
    start: "reproduce",
    title: "Reproduce the stuck sync on issue 152",
    goal: "Issue 152's stuck sync is reproduced or ruled out.",
    why: "The reporter says sync stops after sleep.",
    at: 1,
  };
  const reader = async (asks: readonly (ForgeWriteAsk | WebReadAsk | BuildRowAsk)[]) => {
    const sent = vi.fn(
      async (_taskId: string, taken: IntegrationAskTaken): Promise<WriteAskSent> =>
        "ask" in taken
          ? { ok: true, ask: taken.ask, call: "", place: "", outcome: { kind: "ran" } }
          : { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } },
    );
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, { sendTakenIntegrationAsk: sent, runbooks: bundledRunbooks() });
    const folder = join(h.paths.fleetDir, "meter");
    mkdirSync(join(folder, ".git"), { recursive: true });
    const repo = seedProject(h.db, { id: "meter", name: "meter", path: folder, setupKind: "init" });
    h.repos.configure(repo.id, { origin: "https://github.com/octo/meter.git" });
    // An outside intake read is a step of its round, as INF-15758 was.
    const { taskId } = await h.supervisor.intake.commission({
      title: "Read issue 152",
      intent: {
        ...intentOf("read issue 152 and say what it needs"),
        constraints: [{ kind: "read-only" as const }],
      },
      repoId: repo.id,
      shape: { unsafe_data_reader: true, internal_step: true },
    });
    await tick();
    for (const ask of asks) {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      h.supervisor.integrationAsks.askForge(taskId, ask);
    }
    await tick();
    const kept = (id: string) =>
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === id);
    const rows = (cardId: string) =>
      [
        ...(h.supervisor.cards.get(cardId)?.body ?? "").matchAll(
          /data-inf-(?:ask|build)-row="([^"]+)"/g,
        ),
      ].map((m) => m[1]);
    const report = async (text: string, finished: boolean) => {
      const receipt = await h.specs[0]?.onReport?.(
        text,
        undefined,
        finished ? { finished: true } : undefined,
      );
      await endTurn(crewmate, taskId);
      return receipt;
    };
    return { h, taskId, sent, kept, rows, report };
  };

  it("retires a finished reader's page, never opened, and keeps its offer row on the card", async () => {
    const { h, sent, kept, rows, report } = await reader([offer, page]);
    expect(rows("write-ask-offer-152")).toEqual(["page-forum", "offer-152"]);

    const receipt = await report("Issue 152 reproduces after sleep.", true);

    expect(receipt).toContain(`never opened: ${page.url}`);
    expect(kept(page.id)?.outcome).toEqual({
      kind: "refused",
      why: "You reported your work finished, so the app never opened this page.",
    });
    expect(kept(offer.id)?.sentAt).toBeUndefined();
    expect(rows("write-ask-offer-152")).toEqual(["offer-152"]);
    expect(h.supervisor.cards.get("write-ask-offer-152")?.actions.length).toBeGreaterThan(0);
    expect(sent).not.toHaveBeenCalled();
  });

  it("takes a finished reader's card of pages down, so the first mate's close passes", async () => {
    const { h, taskId, sent, kept, report } = await reader([page]);
    expect(h.supervisor.cards.get("write-ask-page-forum")).toBeDefined();

    await report("Issue 152 needs nothing more.", true);

    expect(h.supervisor.cards.get("write-ask-page-forum")).toBeUndefined();
    expect(kept(page.id)?.outcome).toEqual({
      kind: "refused",
      why: "You reported your work finished, so the app never opened this page.",
    });
    const closed = await h.supervisor.settling.done.close(taskId, { why: "answered" });
    expect(closed.text).toContain('Closed METE-1 "Read issue 152" as answered.');
    expect(closed).toMatchObject({ ok: true });
    expect(h.tasks.get(taskId)?.status).toBe("done");
    expect(sent).not.toHaveBeenCalled();
  });

  it("lets the first mate close a reader whose card asks only about a page, which retires never opened", async () => {
    const { h, taskId, sent, kept, report } = await reader([page]);
    await report("Issue 152 needs nothing more; one page waits on the captain.", false);
    expect(h.supervisor.cards.get("write-ask-page-forum")?.actions.length).toBeGreaterThan(0);

    const closed = await h.supervisor.settling.done.close(taskId, { why: "answered" });

    expect(closed.text).toContain('Closed METE-1 "Read issue 152" as answered.');
    expect(closed).toMatchObject({ ok: true });
    expect(h.tasks.get(taskId)?.status).toBe("done");
    expect(kept(page.id)?.outcome).toEqual({
      kind: "refused",
      why: "Your task closed as done, so the app never opened this page.",
    });
    expect(h.supervisor.cards.get("write-ask-page-forum")).toBeUndefined();
    expect(sent).not.toHaveBeenCalled();
  });

  it("still holds the first mate's close on a card with a write beside the page, which keeps waiting", async () => {
    const { h, taskId, kept, rows, report } = await reader([comment, page]);
    await report("Issue 152 needs a reply; it and one page wait on the captain.", false);

    const held = await h.supervisor.settling.done.close(taskId, { why: "answered" });

    expect(held).toMatchObject({ ok: false });
    expect(held.text).toContain(
      'its card "Allow writes on GitHub and web pages?" still asks the captain.',
    );
    expect(kept(page.id)?.sentAt).toBeUndefined();
    expect(kept(comment.id)?.sentAt).toBeUndefined();
    expect(rows("write-ask-comment")).toEqual(["comment", "page-forum"]);
  });
});

describe("Don't file on a reader's offer row", () => {
  // Don't file on a reproduce row, and the plan offer's Welcome a pull
  // request, which the Outside work items runbook declares as filing nothing
  // (INF-8889): a choice the row's own offer declares reads as a pick.
  it.each([
    { start: "reproduce" as const, pick: "skip" },
    { start: "plan" as const, pick: "welcome" },
  ])(
    "files nothing on $pick on a $start row and sends the same click's ticked replies, to that issue and another",
    async ({ start, pick }) => {
      const sent = vi.fn(
        async (_taskId: string, taken: IntegrationAskTaken): Promise<WriteAskSent> =>
          "ask" in taken
            ? {
                ok: true,
                ask: taken.ask,
                call: "",
                place: "GitHub",
                outcome: { kind: "answered", status: 201, requestId: null },
              }
            : { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } },
      );
      const crewmate = fakeCrewmate();
      const h = setup(crewmate, { sendTakenIntegrationAsk: sent, runbooks: bundledRunbooks() });
      const folder = join(h.paths.fleetDir, "meter");
      mkdirSync(join(folder, ".git"), { recursive: true });
      const repo = seedProject(h.db, {
        id: "meter",
        name: "meter",
        path: folder,
        setupKind: "init",
      });
      h.repos.configure(repo.id, { origin: "https://github.com/octo/meter.git" });
      const { taskId } = await h.supervisor.intake.commission({
        title: "Read the waiting issues",
        intent: {
          ...intentOf("read the waiting issues and draft a reply to each"),
          constraints: [{ kind: "read-only" as const }],
        },
        repoId: repo.id,
        shape: { unsafe_data_reader: true },
      });
      await tick();

      const other: ForgeWriteAsk = {
        ...comment,
        id: "other",
        path: "/repos/octo/meter/issues/13/comments",
        body: JSON.stringify({ body: "Thanks, this is a question we can answer." }),
        at: 2,
      };
      const row: BuildRowAsk = {
        id: "row",
        kind: "build",
        place: "GitHub",
        issue: 12,
        issueUrl: "https://github.com/octo/meter/issues/12",
        start,
        title: "Reproduce the meter's stuck reading",
        goal: "The meter's reading updates within a minute after it wakes from sleep.",
        why: "The reporter sees the same reading for an hour after the meter wakes.",
        at: 3,
      };
      for (const ask of [comment, other, row]) {
        h.tasks.delivery.keepWriteAsk(taskId, ask);
        h.supervisor.integrationAsks.askForge(taskId, ask);
      }
      await tick();
      const card = h.supervisor.cards.get("write-ask-comment");
      expect(card?.body).toContain("POST /repos/octo/meter/issues/13/comments");
      expect(card?.body).toContain("data-inf-build-row");

      h.supervisor.cardActions.act(
        "write-ask-comment",
        "once",
        "chrome",
        {
          answers: [
            { name: allowFieldOf("comment"), values: ["allow"], changed: false },
            { name: allowFieldOf("other"), values: ["allow"], changed: false },
            { name: allowFieldOf("row"), values: ["allow"], changed: false },
            { name: buildRowFieldOf("row"), values: [pick], changed: true },
          ],
        },
        { id: "gesture-0002", lifecycleId: card?.lifecycleId, offerId: card?.offerId },
      );
      await tick();
      await tick();

      expect(sent.mock.calls.map(([, taken]) => ("ask" in taken ? taken.ask.id : "-"))).toEqual([
        "comment",
        "other",
      ]);
      const outcome = (id: string) =>
        h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === id)?.outcome;
      expect(outcome("row")).toEqual({
        kind: "refused",
        why: "The captain's pick files nothing. Nothing was filed.",
      });
      expect(h.tasks.list().filter((task) => task.id !== taskId)).toEqual([]);
      const heard = [...crewmate.steer.mock.calls.map(([text]) => text), ...crewmate.promptCalls]
        .filter((text) => text.includes("write-answered") || text.includes("ask row"))
        .join("\n");
      expect(heard).toContain(`They picked ${pick} on offer ${start}.`);
    },
  );
});

// INF-8889's approved plan, part 2, formal verification: a pick by itself
// sends or withholds no write. A bounded check over every built-in offer and
// choice, with either button, each with a ticked and an unticked reply to the
// row's own issue, through the real click path: each reply goes as its own
// tick and the button say, never as the pick.
describe("the write rule across every built-in offer, choice and button", () => {
  const cases = BUILTIN_OFFERS.flatMap((offer) =>
    offer.declaration.choices.flatMap((choice) =>
      (["once", "deny"] as const).map((button) => ({
        offer: offer.declaration.id,
        choice: choice.id,
        button,
      })),
    ),
  );

  it("covers every choice of both built-in offers", () => {
    // reproduce: start, later, skip; plan: start, later, welcome, skip; two buttons each.
    expect(cases).toHaveLength(14);
  });

  it.each(cases)("$offer, $choice, $button: each reply goes as its own tick", async (c) => {
    // The gateway sends a taken write only on Only this time; the stub stands
    // in for that send, so a call with "once" is a write that went out.
    const sent = vi.fn(
      async (
        _taskId: string,
        taken: IntegrationAskTaken,
        _choice: IntegrationApprovalChoice,
      ): Promise<WriteAskSent> =>
        "ask" in taken
          ? {
              ok: true,
              ask: taken.ask,
              call: "",
              place: "GitHub",
              outcome: { kind: "answered", status: 201, requestId: null },
            }
          : { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } },
    );
    const h = setup(fakeCrewmate(), { sendTakenIntegrationAsk: sent, runbooks: bundledRunbooks() });
    const folder = join(h.paths.fleetDir, "meter");
    mkdirSync(join(folder, ".git"), { recursive: true });
    const repo = seedProject(h.db, { id: "meter", name: "meter", path: folder, setupKind: "init" });
    h.repos.configure(repo.id, { origin: "https://github.com/octo/meter.git" });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Read the waiting issues",
      intent: {
        ...intentOf("read the waiting issues and draft a reply to each"),
        constraints: [{ kind: "read-only" as const }],
      },
      repoId: repo.id,
      shape: { unsafe_data_reader: true },
    });
    await tick();
    const words = {
      goal: "The meter's reading updates within a minute after it wakes from sleep.",
      why: "The reporter sees the same reading for an hour after the meter wakes.",
    };
    const row: BuildRowAsk = {
      id: "row",
      kind: "build",
      place: "GitHub",
      issue: 12,
      issueUrl: "https://github.com/octo/meter/issues/12",
      offer: builtinOfferRow(c.offer, words),
      title: "Look into the meter's stuck reading",
      ...words,
      at: 3,
    };
    const ticked: ForgeWriteAsk = { ...comment, id: "ticked", at: 1 };
    const unticked: ForgeWriteAsk = {
      ...comment,
      id: "unticked",
      body: JSON.stringify({ body: "We are looking into it." }),
      at: 2,
    };
    for (const ask of [ticked, unticked, row]) {
      h.tasks.delivery.keepWriteAsk(taskId, ask);
      h.supervisor.integrationAsks.askForge(taskId, ask);
    }
    await tick();
    const card = h.supervisor.cards.get("write-ask-ticked");
    expect(card?.body).toContain("data-inf-build-row");

    h.supervisor.cardActions.act(
      "write-ask-ticked",
      c.button,
      "chrome",
      {
        answers: [
          { name: allowFieldOf("ticked"), values: ["allow"], changed: false },
          { name: allowFieldOf("unticked"), values: [], changed: true },
          { name: allowFieldOf("row"), values: ["allow"], changed: false },
          { name: buildRowFieldOf("row"), values: [c.choice], changed: true },
        ],
      },
      { id: "gesture-0002", lifecycleId: card?.lifecycleId, offerId: card?.offerId },
    );
    await tick();
    await tick();

    const outcome = (id: string) =>
      h.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === id)?.outcome;
    const sentOnce = sent.mock.calls
      .filter(([, , choice]) => choice === "once")
      .map(([, taken]) => ("ask" in taken ? taken.ask.id : "-"));
    expect(sentOnce).toEqual(c.button === "once" ? ["ticked"] : []);
    expect(outcome("unticked")).toEqual({ kind: "refused", why: NOT_ALLOWED_WHY, declined: true });
    await h.supervisor.disposeAll?.();
  });
});

describe("an unsafe data reader's integration tools", () => {
  it("reach the reader's rules for a reader, and are absent for any other crewmate", async () => {
    const reached: string[] = [];
    const reach = (who: string): TaskIntegrations => ({
      list: async () => [{ name: "Notes", by: who }],
      show: async (name) => ({ name, by: who }),
      call: async (name, action, _input, _signal, reason) => {
        reached.push(`${who} ${name} ${action} ${reason}`);
        return { text: `${who} answered` };
      },
    });
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, {
      integrations: { forTask: () => reach("task"), forReader: () => reach("reader") },
    });
    const folder = join(h.paths.fleetDir, "meter");
    mkdirSync(join(folder, ".git"), { recursive: true });
    const repo = seedProject(h.db, { id: "meter", name: "meter", path: folder, setupKind: "init" });
    h.repos.configure(repo.id, { origin: "https://github.com/octo/meter.git" });
    await h.supervisor.intake.commission({
      title: "Read the waiting issues",
      intent: {
        ...intentOf("read the waiting issues and note the real ones"),
        constraints: [{ kind: "read-only" as const }],
      },
      repoId: repo.id,
      shape: { unsafe_data_reader: true },
    });
    await tick();
    const reader = h.specs.at(-1) as CrewmateSpec;
    expect(await reader.onIntegrations?.({})).toBe(
      JSON.stringify({ integrations: [{ name: "Notes", by: "reader" }] }),
    );
    expect(
      await reader.onUseIntegration?.({
        name: "Notes",
        action: "list_notes",
        reason: "Check notes.",
      }),
    ).toBe("reader answered");
    expect(reached).toEqual(["reader Notes list_notes Check notes."]);

    await h.supervisor.intake.commission({
      title: "Fix the meter",
      intent: intentOf("fix the meter"),
      repoId: repo.id,
    });
    await tick();
    const ordinary = h.specs.at(-1) as CrewmateSpec;
    expect(ordinary).not.toBe(reader);
    expect(ordinary.onIntegrations).toBeUndefined();
    expect(ordinary.onUseIntegration).toBeUndefined();
  });
});
