/**
 * INF-16227, part card-facts-wake: an open decision card's author hears once
 * when a task the card names by its exact key changes after the card's latest
 * revision. Fixture: the PR #2043 case, where a card said one task would start
 * only after another merged, the task started a day later, and nothing told
 * the card's writer.
 */
import type { Card } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { namedTaskHarness, seedAuthorAndNamed } from "../../../tests/helpers/namedTaskHarness";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { renderWake } from "./wakes";

const CHOICES = [
  { id: "send", label: "Send it to GitHub", default: true },
  { id: "hold", label: "Hold it" },
];

function guidanceCard(named: string, basis: string, words = "starts only after") {
  return {
    id: "pr-2043-design-guidance",
    title: "Send the design guidance to PR #2043's contributor?",
    body: `<p>${named} ${words} ${basis} merges, so the reply says the build waits.</p>`,
    actions: CHOICES,
  };
}

describe("NamedTaskWakes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("wakes the card's crewmate once when a task it names starts after its last revision", () => {
    const h = namedTaskHarness();
    const { author, named, basis } = seedAuthorAndNamed(h.tasks);
    const id = h.emit(author.id, guidanceCard(named.key, basis.key));
    h.tick();
    const revised = h.now();
    expect(h.emit(author.id, guidanceCard(named.key, basis.key, "will start only after"))).toBe(id);
    h.tick(27 * 3_600_000);
    const started = h.now();
    expect(h.tasks.starts.claimForDispatch(named.id)).toBe(true);
    h.look([named.id]);
    h.look([named.id]);
    h.look();
    expect(h.heard).toHaveLength(1);
    const heard = h.heard[0];
    expect(heard?.lane).toBe(author.id);
    expect(heard?.wake.facts).toEqual({
      kind: "named-task-changed",
      card: {
        id: `card-${author.id}-pr-2043-design-guidance`,
        title: "Send the design guidance to PR #2043's contributor?",
        revisedAt: revised,
      },
      task: { key: named.key, title: "Build the design guidance the contributor asked for" },
      change: "started",
      at: started,
    });
    const words = renderWake(heard?.wake ?? "", { timeZone: "America/Los_Angeles" });
    expect(words).toContain(`, ${named.key} started. You last revised the card before that, at `);
    expect(words).toContain(
      `Re-read the card and revise it under the same id if what it says about ${named.key} no longer holds`,
    );
    expect(h.inbox.pending(author.id).length).toBe(1);
  });

  it("wakes nothing for a change before the card's latest revision", () => {
    const h = namedTaskHarness();
    const { author, named, basis } = seedAuthorAndNamed(h.tasks);
    h.emit(author.id, guidanceCard(named.key, basis.key));
    h.tick();
    h.tasks.starts.claimForDispatch(named.id);
    h.tick();
    h.emit(author.id, guidanceCard(named.key, basis.key, "started before"));
    h.look();
    expect(h.heard).toEqual([]);
  });

  it("counts a thread reply as no revision", () => {
    const h = namedTaskHarness();
    const { author, named, basis } = seedAuthorAndNamed(h.tasks);
    const id = h.emit(author.id, guidanceCard(named.key, basis.key));
    h.tick();
    h.tasks.starts.claimForDispatch(named.id);
    h.tick();
    expect(
      h.cards.replyFromCrewmate(author.id, { cardId: id, text: "Still waiting." }),
    ).not.toMatch(/refused|Unknown/);
    h.look();
    expect(h.heard.map((one) => one.wake.facts)).toMatchObject([{ change: "started" }]);
  });

  it("wakes nothing once the card is closed", () => {
    const h = namedTaskHarness();
    const { author, named, basis } = seedAuthorAndNamed(h.tasks);
    const id = h.emit(author.id, guidanceCard(named.key, basis.key));
    h.tick();
    h.cards.resolve(h.cards.get(id) as Card, "hold", "hold");
    h.tick();
    h.tasks.starts.claimForDispatch(named.id);
    h.look();
    expect(h.heard).toEqual([]);
  });

  it("wakes nothing for a note, or for the crewmate's own task", () => {
    const h = namedTaskHarness();
    const { author, named, basis } = seedAuthorAndNamed(h.tasks);
    h.emit(author.id, { ...guidanceCard(named.key, basis.key), id: "note", actions: [] });
    h.emit(author.id, {
      id: "own",
      title: `Is ${author.key} still needed?`,
      body: `<p>${author.key} waits for the captain.</p>`,
      actions: CHOICES,
    });
    h.tick();
    h.tasks.starts.claimForDispatch(named.id);
    h.tasks.starts.setQueued(author.id, "unqueue-task", { actor: "captain" });
    h.look();
    expect(h.heard).toEqual([]);
  });

  it("tells each later change once: paused, then dropped", () => {
    const h = namedTaskHarness();
    const { author, basis } = seedAuthorAndNamed(h.tasks);
    h.emit(author.id, guidanceCard(basis.key, "the layout"));
    h.tick();
    h.tasks.starts.setQueued(basis.id, "unqueue-task", { actor: "captain" });
    h.look([basis.id]);
    h.tick();
    h.tasks.close(basis.id, { status: "dropped", reason: "cancelled", actor: "captain" });
    h.look([basis.id]);
    h.look();
    expect(h.heard.map((one) => one.wake.facts)).toMatchObject([
      { change: "paused" },
      { change: "dropped" },
    ]);
  });

  it("reads a merged close as merged", () => {
    const h = namedTaskHarness();
    const { author, basis } = seedAuthorAndNamed(h.tasks);
    h.emit(author.id, guidanceCard(basis.key, "the layout"));
    h.tick();
    h.tasks.close(basis.id, { status: "done", reason: "merged", actor: "host" });
    h.look();
    expect(h.heard.map((one) => one.wake.facts)).toMatchObject([{ change: "merged" }]);
  });

  it("tells a start out of the backlog after the card said the task waits there", () => {
    const h = namedTaskHarness();
    const { author, basis } = seedAuthorAndNamed(h.tasks);
    const id = h.emit(author.id, guidanceCard(basis.key, "the layout"));
    h.tick();
    h.tasks.starts.setQueued(basis.id, "unqueue-task", { actor: "captain" });
    h.look([basis.id]);
    h.tick();
    h.emit(author.id, {
      ...guidanceCard(basis.key, "the layout"),
      body: `<p>${basis.key} waits in the backlog.</p>`,
    });
    h.tick();
    const started = h.now();
    expect(h.tasks.starts.leaveBacklog(basis.id, { actor: "captain" })).toBe(true);
    h.look([basis.id]);
    h.look();
    expect(h.heard.map((one) => one.wake.facts)).toMatchObject([
      { change: "paused", card: { id } },
      { change: "started", at: started },
    ]);
  });

  it("tells a task not yet started moving from starting by itself to waiting for a Start", () => {
    const h = namedTaskHarness();
    const { author, named, basis } = seedAuthorAndNamed(h.tasks);
    const id = h.emit(author.id, guidanceCard(named.key, basis.key, "starts by itself once"));
    h.tick();
    const moved = h.now();
    expect(h.tasks.starts.setQueued(named.id, "unqueue-task", { actor: "captain" })).toEqual({
      ok: true,
      changed: true,
    });
    h.look([named.id]);
    h.tick();
    expect(h.tasks.starts.setQueued(named.id, "queue-task", { actor: "captain" })).toEqual({
      ok: true,
      changed: true,
    });
    h.look([named.id]);
    h.look();
    expect(h.heard.map((one) => one.wake.facts)).toMatchObject([
      { change: "unqueued", at: moved, card: { id } },
      { change: "queued", at: moved + 1_000 },
    ]);
    expect(renderWake(h.heard[0]?.wake ?? "", { timeZone: "America/Los_Angeles" })).toContain(
      `, ${named.key} was moved to the backlog: it waits for the captain's Start. You last revised`,
    );
  });

  // An edit's line carries its whole patch, policy included, even when the policy stays.
  it("tells an edit's start policy only when the edit moved it", () => {
    const h = namedTaskHarness();
    const { author, named, basis } = seedAuthorAndNamed(h.tasks);
    const id = h.emit(author.id, guidanceCard(named.key, basis.key, "starts by itself once"));
    h.tick();
    expect(
      h.tasks.updateFields(named.id, { priority: 1, startPolicy: "when-ready" }, "firstmate"),
    ).toEqual(["priority 1"]);
    h.look([named.id]);
    expect(h.heard).toEqual([]);
    h.tick();
    const moved = h.now();
    h.tasks.updateFields(named.id, { startPolicy: "on-request" }, "firstmate");
    h.look([named.id]);
    expect(h.heard.map((one) => one.wake.facts)).toMatchObject([
      { change: "unqueued", at: moved, card: { id } },
    ]);
  });

  it("wakes nothing for a task named only in the follow-up rows the host draws on a merge card", () => {
    const h = namedTaskHarness();
    const { author, named } = seedAuthorAndNamed(h.tasks);
    h.tasks.graph.link(named.id, author.id, "discovered-from", "crewmate");
    const id = h.emit(author.id, {
      id: "merge-guidance",
      title: "Merge the design guidance?",
      body: "<p>The guidance is ready to merge.</p>",
      actions: [
        { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "close" } },
      ],
    });
    expect(h.cards.get(id)?.body).toContain(named.key);
    h.tick();
    h.tasks.starts.claimForDispatch(named.id);
    h.look([named.id]);
    h.look();
    expect(h.heard).toEqual([]);
  });

  it("wakes the first mate once per change of a task its own card names, through the task's close", () => {
    const h = namedTaskHarness();
    const { named, basis } = seedAuthorAndNamed(h.tasks);
    const id = h.cards.addFirstmateCard(guidanceCard(named.key, basis.key));
    h.tick();
    h.tasks.starts.claimForDispatch(named.id);
    h.look([named.id]);
    h.tick();
    // The real close purges the task's inbox rows in its own transaction (`TaskClose`).
    h.tasks.together(() => {
      h.tasks.close(named.id, { status: "dropped", reason: "cancelled", actor: "captain" });
      h.inbox.purgeTask(named.id);
    });
    h.look([named.id]);
    h.look();
    expect(h.heard.map((one) => [one.lane, one.wake.facts])).toMatchObject([
      [FIRSTMATE_RECIPIENT, { change: "started", card: { id } }],
      [FIRSTMATE_RECIPIENT, { change: "dropped", card: { id } }],
    ]);
    expect(h.inbox.pending(FIRSTMATE_RECIPIENT).length).toBe(2);
  });
});
