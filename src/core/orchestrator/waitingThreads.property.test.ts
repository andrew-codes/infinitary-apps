import type { Card } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { TaskGraphRefusal } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import { AnswerDeliveryCheck } from "./answerDeliveryCheck";
import { AskEnding } from "./askEnding";

/**
 * The rule (docs/task-capture.md, "Answer delivery"): whatever was written
 * between two turns, a turn's end that reads only the messages that may have
 * moved leaves every message, retry and notice exactly as one that reads
 * every open message does.
 *
 * Each case plays one random script of the app's own writes twice: once with
 * the one check the app keeps, and once with a new check at every turn's end,
 * which has kept nothing and so reads every message.
 */

const SEED = 17329;
const CASES = Number(process.env.WAITING_THREADS_CASES ?? 60);
const STEPS = 60;

type Check = { current: AnswerDeliveryCheck; turnEnds: () => void };

function play(seed: number, keeps: boolean) {
  const next = seededRandom(seed);
  const chance = (share: number) => next() < share;
  const db = freshDatabase();
  let clock = 1_000;
  const now = () => (clock += 10);
  const tasks = new TaskService({ db, strict: true, now });
  const inbox = new InboxStore(db, { now });
  const up = new Map<string, Card>();
  const stored = new Map<string, Card>();
  const shown = new Map<string, number>();
  const seen = new Map<string, { cardId: string; at: number }[]>();
  const requests = new Map<string, "pending" | "unread">();
  const answeredOn = new Map<string, string>();
  const said: string[] = [];
  const show = (card: Partial<Card> & Pick<Card, "id">) => {
    const full: Card = {
      author: "firstmate",
      priority: 30,
      title: `Card ${card.id}`,
      meta: "",
      body: "<p>What the work found.</p>",
      actions: [],
      status: "ready",
      createdAt: now(),
      ...card,
    };
    up.set(full.id, full);
    stored.set(full.id, full);
    shown.set(full.id, now());
    return full;
  };
  const ending = new AskEnding({
    tasks,
    openCards: () => up.values(),
    storedCard: (id) => stored.get(id),
    shownAt: (card) => shown.get(card.id) ?? 0,
    seenCards: (taskId) => seen.get(taskId) ?? [],
    requestOpen: (id) => requests.get(id),
    answeredOn: (id) => answeredOn.get(id),
  });
  const boot = () =>
    new AnswerDeliveryCheck({
      tasks,
      inbox,
      now,
      ending,
      raiseNotice: (card) => {
        said.push(`notice ${card.id}`);
        show({ ...card, author: "host" });
      },
      withdrawNotice: (cardId, reason) => {
        said.push(`withdrawn ${cardId}: ${reason}`);
        up.delete(cardId);
      },
      cardTitle: (cardId) => stored.get(cardId)?.title,
    });
  const check: Check = {
    current: boot(),
    turnEnds: () => {
      if (!keeps) check.current = boot();
    },
  };
  let walks = 0;
  const { capture } = tasks;
  const coverage = capture.askCoverage.bind(capture);
  capture.askCoverage = (...args) => {
    walks += 1;
    return coverage(...args);
  };

  const works: string[] = [];
  const asks: string[] = [];
  const cards: string[] = [];
  /** The cards a choice filed work from. */
  const chosen: string[] = [];
  let unjudged: string[] = [];
  /** The work still in the record, the newest few most of the time, so one message's moves meet. */
  const live = () => {
    const known = works.filter((id) => tasks.get(id));
    return chance(0.7) ? known.slice(-4) : known;
  };
  const running = () => live().filter((id) => tasks.get(id)?.status === "active");
  const newWork = (more: Partial<Parameters<typeof seedTask>[1]> = {}) => {
    const id = `t${works.length}`;
    seedTask(tasks, {
      id,
      title: `Work ${id}`,
      status: pickFrom(next, ["running", "running", "idle", "queued"] as const),
      ...more,
    });
    works.push(id);
    return id;
  };
  const cardOf = (taskId: string | undefined, more: Partial<Card> = {}) => {
    const id = `c${cards.length}`;
    cards.push(id);
    show({
      id,
      ...(taskId ? { taskId } : {}),
      ...(chance(0.7) ? { answering: true } : {}),
      ...(chance(0.15)
        ? {
            actions: [
              { id: "merge", label: "Merge", effect: { kind: "merge", after: "close" } },
            ] as Card["actions"],
          }
        : {}),
      ...more,
    });
    return id;
  };
  const raise = (taskId: string, cardId: string) =>
    capture.recordCardRaised(taskId, { cardId, kind: "note", title: `Card ${cardId}` });
  /** A link or plan that would close a loop is refused, as the app refuses it. */
  const unlessRefused = (write: () => void) => {
    try {
      write();
    } catch (refused) {
      if (!(refused instanceof TaskGraphRefusal)) throw refused;
    }
  };

  /** What the first mate did for the message in the turn that read it. */
  const serve = (ask: string) => {
    const known = live();
    const old = known.length > 0 ? pickFrom(next, known) : undefined;
    pickFrom(next, [
      () => capture.attachAsk(ask, newWork(), "tool:spawn_crewmate", true),
      () => capture.attachAsk(ask, newWork(), "tool:spawn_crewmate", true),
      () => old && capture.attachAsk(ask, old, "tool:steer_crewmate"),
      () => old && capture.attachAsk(ask, old, "host:fallback"),
      () => {
        if (!old) return;
        const request = `r-${ask}-${old}`;
        capture.attachAsk(ask, old, "tool:steer_crewmate", undefined, true);
        capture.tieRequest(ask, old, request);
        requests.set(request, "pending");
      },
      () => {
        // The first mate's own card names no task; its record leads to one.
        const card = cardOf(undefined);
        if (old && chance(0.5)) raise(old, card);
        capture.noteDelivery([ask], {
          outcome: "action",
          kind: "card",
          tool: "emit_card",
          ref: card,
          at: now(),
        });
      },
      () =>
        capture.noteDelivery([ask], {
          outcome: "action",
          kind: pickFrom(next, ["reaction", "spoken"] as const),
          tool: "emote",
          at: now(),
        }),
      () => {},
    ])();
  };

  const moves: (() => void)[] = [
    // The captain's message, read and acted on.
    ...Array.from({ length: 5 }, () => () => {
      const ask = `m${asks.length}`;
      asks.push(ask);
      capture.openAsk({ id: ask, text: `Message ${ask}` });
      serve(ask);
      if (chance(0.3)) serve(ask);
      capture.closeAsk(ask, "closed");
      unjudged.push(ask);
    }),
    // Work that goes on from earlier work, with or without an origin of its own.
    ...Array.from({ length: 3 }, () => () => {
      const known = live();
      if (known.length === 0) return;
      const from = pickFrom(next, known);
      const key = tasks.get(from)?.key;
      const hop = Math.floor(next() * 6);
      const id = newWork(
        hop === 0
          ? { parentId: from }
          : hop === 1
            ? { shape: { kind: "implement", basis: key } }
            : hop === 2
              ? { shape: { kind: "implement", escalate_from: key } }
              : hop === 3
                ? { shape: { kind: "implement", branch_from: key } }
                : {},
      );
      if (hop === 4) unlessRefused(() => tasks.graph.link(from, id, "replaced-by", "firstmate"));
      if (hop === 5) tasks.graph.linkMergeStep(id, from, now(), true);
      const origin = next();
      if (origin < 0.35) {
        const card = cardOf(from);
        raise(from, card);
        capture.saveOrigin(id, { kind: "chose", cardId: card, card: "Pick one", choice: "Go" });
        chosen.push(card);
        // The plan ends with the choice that started its build.
        if (chance(0.7) && tasks.get(from)?.status === "active")
          tasks.close(from, { status: "done", reason: "answered", actor: "host" });
      } else if (origin < 0.45)
        capture.saveOrigin(id, { kind: "report", taskId: from, words: { text: "Go", at: now() } });
      else if (origin < 0.5) capture.saveOrigin(id, { kind: "automation", ruleId: "nightly" });
    }),
    // Work ends, by a close or by leaving the record.
    ...Array.from({ length: 5 }, () => () => {
      const known = running();
      if (known.length === 0) return;
      const id = pickFrom(next, known);
      tasks.close(
        id,
        chance(0.7)
          ? { status: "done", reason: "answered", actor: "host" }
          : { status: "dropped", reason: "cancelled", actor: "host" },
      );
    }),
    () => {
      const known = live();
      if (known.length > 0 && chance(0.5)) tasks.archive.discardFailedSpawn(pickFrom(next, known));
    },
    // Links and plans move.
    () => {
      const links = tasks.graph.allLinks();
      if (links.length === 0) return;
      const link = pickFrom(next, links);
      tasks.graph.unlink(link.fromId, link.toId, link.type, "firstmate");
    },
    () => {
      const known = running();
      if (known.length < 2) return;
      const basis = chance(0.4) ? "" : (tasks.get(pickFrom(next, known))?.key ?? "");
      unlessRefused(() => void tasks.updateFields(pickFrom(next, known), { basis }, "firstmate"));
    },
    // A tie becomes work.
    () => {
      const known = live();
      if (asks.length === 0 || known.length === 0) return;
      capture.attachAsk(pickFrom(next, asks), pickFrom(next, known), "tool:settle_task");
    },
    // A card goes up, is raised again (perhaps on other work), is revised or leaves.
    ...Array.from({ length: 3 }, () => () => {
      const known = live();
      if (known.length === 0) return;
      const task = pickFrom(next, known);
      const card = cardOf(
        chance(0.8) ? task : undefined,
        chance(0.5) ? { author: "crewmate" } : {},
      );
      if (chance(0.6)) raise(task, card);
    }),
    ...Array.from({ length: 2 }, () => () => {
      const known = live();
      const from = chosen.length > 0 && chance(0.6) ? chosen : cards;
      if (known.length > 0 && from.length > 0) raise(pickFrom(next, known), pickFrom(next, from));
    }),
    ...Array.from({ length: 2 }, () => () => {
      const open = [...up.values()].filter((card) => cards.includes(card.id));
      if (open.length === 0) return;
      const card = pickFrom(next, open);
      show({ ...card, answering: chance(0.5) || undefined });
    }),
    ...Array.from({ length: 3 }, () => () => {
      const open = [...up.values()].filter((card) => cards.includes(card.id));
      if (open.length === 0) return;
      const card = pickFrom(next, open);
      const how = next();
      if (how < 0.35) ending.captainResponded(card, "choice");
      else if (how < 0.6) ending.captainResponded({ ...card, actions: [] }, "close");
      else if (how < 0.8 && card.taskId)
        seen.set(card.taskId, [...(seen.get(card.taskId) ?? []), { cardId: card.id, at: now() }]);
      up.delete(card.id);
    }),
    // A request is answered, then its answer is read.
    ...Array.from({ length: 2 }, () => () => {
      if (requests.size === 0) return;
      const request = pickFrom(next, [...requests.keys()]);
      if (requests.get(request) === "pending" && chance(0.7)) requests.set(request, "unread");
      else {
        requests.delete(request);
        if (chance(0.3) && cards.length > 0) answeredOn.set(request, pickFrom(next, cards));
      }
    }),
    // The captain takes a message back.
    () => {
      if (asks.length === 0 || chance(0.6)) return;
      const ask = pickFrom(next, asks);
      capture.takeBack(ask);
      check.current.takenBack(ask);
    },
    // The lane holds something that may start more work, then empties of all but its retries.
    () => {
      if (chance(0.5)) inbox.enqueue(FIRSTMATE_RECIPIENT, "A report", "report", "agent");
    },
    ...Array.from({ length: 2 }, () => () => {
      const rows = inbox.allFor(FIRSTMATE_RECIPIENT);
      inbox.ack(rows.filter((row) => row.facts?.kind !== "answer-missing").map((row) => row.id));
    }),
    // A write that moves nothing a message waits on.
    () => {
      const known = live();
      if (known.length > 0)
        tasks.note(pickFrom(next, known), "Still going", { news: false, feed: false });
    },
  ];

  const ends: unknown[] = [];
  const turnEnd = () => {
    check.turnEnds();
    const retry = inbox
      .allFor(FIRSTMATE_RECIPIENT)
      .find((row) => row.facts?.kind === "answer-missing");
    // The one retry is served alone, and sometimes shows its answer.
    if (retry?.facts?.kind === "answer-missing" && chance(0.6)) {
      const { askId } = retry.facts;
      check.current.adopt([retry]);
      inbox.ack([retry.id]);
      if (chance(0.5)) {
        const ref = cardOf(undefined, { answering: true });
        check.current.note({ outcome: "action", kind: "card", tool: "emit_card", ref }, [askId]);
      }
    }
    const held = chance(0.1);
    walks = 0;
    check.current.endTurn({ asks: unjudged, held, unread: [] });
    if (!held) unjudged = [];
    ends.push({
      asks: asks.map((id) => {
        const ask = capture.getAsk(id);
        return [id, ask?.delivery, ask?.answeredAt !== null, ask?.answerCardId, ask?.noticeCardId];
      }),
      retries: inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .flatMap((row) => (row.facts?.kind === "answer-missing" ? [row.facts.askId] : [])),
      said: [...said],
    });
    return walks;
  };

  let read = 0;
  try {
    for (let step = 0; step < STEPS; step += 1) {
      pickFrom(next, moves)();
      // Several writes between two turns, as crewmates work on.
      if (chance(0.4)) read += turnEnd();
      // Nothing running, the app reads every message after a close.
      if (chance(0.02)) check.current.sweep();
    }
  } finally {
    db.close();
  }
  return { ends, read, said };
}

describe("a turn's end that reads only the messages that may have moved", () => {
  it("leaves every message, retry and notice as one that reads them all does", () => {
    const total = { kept: 0, whole: 0, notices: 0, withdrawn: 0, retried: 0, answered: 0 };
    for (let n = 0; n < CASES; n += 1) {
      const seed = SEED * 1_000 + n;
      const kept = play(seed, true);
      const whole = play(seed, false);
      expect(kept.ends, `seed ${seed}`).toEqual(whole.ends);
      total.kept += kept.read;
      total.whole += whole.read;
      total.notices += whole.said.filter((line) => line.startsWith("notice")).length;
      total.withdrawn += whole.said.filter((line) => line.startsWith("withdrawn")).length;
      const last = whole.ends.at(-1) as { asks: unknown[][] } | undefined;
      total.retried += last?.asks.filter((ask) => ask[1] === "retrying").length ?? 0;
      total.answered += last?.asks.filter((ask) => ask[2] === true).length ?? 0;
    }
    // The scripts reach every ending, and the kept check passes most messages over.
    expect(total.notices).toBeGreaterThan(CASES / 2);
    expect(total.withdrawn).toBeGreaterThan(0);
    expect(total.retried).toBeGreaterThan(CASES / 2);
    expect(total.answered).toBeGreaterThan(CASES / 2);
    expect(total.kept).toBeLessThan(total.whole * 0.75);
  });
});
