import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { attachmentPath, keepImages } from "@core/attachments";
import type { Core } from "@core/index";
import { type MessageFile, withPastedFiles } from "@core/overflow";
import { sentPictureRefs } from "@core/storage/sentPictureRead";
import { seedTask } from "@core/tasks/seedTask";
import type { SentPictureOwner } from "@shared/attachments";
import type { FmEvent } from "@shared/events";
import { budgetTimer } from "./budgets";
import type { ControlRequest } from "./phoneControlBody";

/**
 * The computer's side of the sent-rows part (INF-7521's approved plan, parts 2
 * and 3; docs/composer.md, "Pictures you sent" and "Files you sent"): what the
 * captain sent beside their words, in each place the phone draws it, and a
 * gate on each picture's read so a journey can hold one back, fail it, or find
 * its saved copy gone, and count the reads that reached the computer.
 */

const root = join(import.meta.dirname, "..", "..");
const png = (path: string) => readFileSync(join(root, path)).toString("base64");
/** Two pictures a person sends, the first wide and busy, the second small; and a third for a picture alone. */
const PICTURES = {
  wide: png("release-notes/pictures/home-scene-never-cut-light.png"),
  small: png("packaging/build/dmg-background.png"),
  alone: png("release-notes/pictures/activity-settles-setting-runs-light.png"),
};

/** A PNG's own width and height, read from its header, which the phone tells each drawn picture apart by. */
const sizeOf = (data: string) => {
  const bytes = Buffer.from(data, "base64");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

/** A build log as a person pastes one: 160 lines, about 11 KB, the e2e journey's own. */
export const SENT_ROWS_LOG = Array.from(
  { length: 160 },
  (_, i) =>
    `2026-11-30T12:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z ` +
    `[build] step ${i + 1}/160 compiling src/renderer/module-${i}.tsx ok`,
).join("\n");

type Which = "words" | "alone";
/** A read the journey names: by the kind of record that sent it and the picture's number, and for the
 * conversation, which of its two messages. */
type Named = { kind: SentPictureOwner["kind"]; number: number; which?: Which };
type Gate = { mode: "hold" | "fail"; release: () => void; released: Promise<void> };

/** Made as the test home starts, so it hears every first mate turn; answers the part's control commands. */
export function phoneSentRowControls(core: Core) {
  let busy = false;
  let ended = 0;
  core.events.subscribe((channel, payload) => {
    const event = payload as FmEvent;
    if (channel !== "inf:event" || event.type !== "firstmate_state") return;
    busy = event.busy;
    if (!busy) ended += 1;
  });
  const turns = () => ({ busy, ended });
  /** Waits, on the core's own events, for a state the computer reaches; a step that never gets there fails. */
  const until = (predicate: () => boolean) =>
    new Promise<void>((resolve, reject) => {
      if (predicate()) return resolve();
      const off = core.events.subscribe(() => {
        if (!predicate()) return;
        timer.cancel();
        off();
        resolve();
      });
      const timer = budgetTimer(() => {
        off();
        reject(new Error("The sent rows never reached their promised Mac state"));
      }, 60_000);
    });
  const asks: Partial<Record<Which, string>> = {};
  const gates = new Map<string, Gate>();
  /** Every read of each picture that reached the computer, by owner and number, and the last owner of each kind. */
  const attempts = new Map<string, number>();
  const owners = new Map<SentPictureOwner["kind"], SentPictureOwner>();
  const waiters = new Set<() => void>();
  const key = (kind: string, id: string | number | undefined, number: number) =>
    `${kind}:${id ?? "*"}:${number}`;
  const named = (read: Named) =>
    key(read.kind, read.kind === "ask" ? asks[read.which ?? "words"] : undefined, read.number);
  const counted = (read: Named) => {
    const id = read.kind === "ask" ? asks[read.which ?? "words"] : undefined;
    let total = 0;
    for (const [at, count] of attempts) {
      const [kind, owner, number] = at.split(":");
      if (
        kind === read.kind &&
        Number(number) === read.number &&
        (id === undefined || owner === id)
      )
        total += count;
    }
    return total;
  };
  const firstmateTurn = async (send: () => Promise<unknown>) => {
    const before = turns().ended;
    await send();
    await until(() => !turns().busy && turns().ended > before);
  };
  /** Sends a conversation message and answers its saved id once its first mate turn has ended. */
  const converse = async (text: string) => {
    const before = new Set(core.services.tasks.capture.listAsks().map((ask) => ask.id));
    await core.dispatch("inf:converse", [
      text
        ? {
            text,
            files: [{ text: SENT_ROWS_LOG }],
            images: [
              { mimeType: "image/png", data: PICTURES.wide, name: "north-entrance.png" },
              { mimeType: "image/png", data: PICTURES.small, name: "south-entrance.png" },
            ],
          }
        : { images: [{ mimeType: "image/png", data: PICTURES.alone, name: "buoy-survey.png" }] },
    ]);
    let id = "";
    await until(() => {
      const ask = core.services.tasks.capture.listAsks().find((one) => !before.has(one.id));
      id = ask?.id ?? "";
      return ask !== undefined && ask.turnState !== "open" && !turns().busy;
    });
    return id;
  };

  const controls = {
    /**
     * The four places a captain's pictures and paste show on the phone: a first mate card's thread, a past card's
     * choice, the conversation (a message with words and one with a picture alone) and a task's Crewmate tab.
     */
    async seed() {
      for (const card of await core.dispatch("inf:cards:list", []))
        await core.dispatch(
          card.noteDone && !card.noteDone.closesTask ? "inf:cards:note-done" : "inf:cards:close",
          [card.id],
        );
      const cards = core.services.supervisor.cards;
      const two = [
        { mimeType: "image/png" as const, data: PICTURES.wide, name: "north-entrance.png" },
        { mimeType: "image/png" as const, data: PICTURES.small, name: "south-entrance.png" },
      ];
      const thread = {
        title: "Which harbour entrance goes on the cover?",
        words: "Here are both entrances and the survey log.",
      };
      const threadId = core.services.supervisor.addFirstmateCard({
        id: "phone-sent-thread",
        title: thread.title,
        body: "<p>The cover has room for one entrance.</p>",
        actions: [
          { id: "north", label: "North entrance", default: true },
          { id: "south", label: "South entrance" },
        ],
      });
      cards.closeOut({ kind: "firstmate" }, "turn-end");
      cards.flushBroadcast();
      await firstmateTurn(() =>
        core.dispatch("inf:cards:reply", [
          threadId,
          { text: thread.words, files: [{ text: SENT_ROWS_LOG }], images: two },
        ]),
      );
      const past = { title: "Print the harbour chart this week?" };
      const pastId = core.services.supervisor.addFirstmateCard({
        id: "phone-sent-past",
        title: past.title,
        body: "<p>The printer can take it on Thursday.</p>",
        actions: [
          { id: "print", label: "Print it", default: true },
          { id: "hold", label: "Hold the print" },
        ],
      });
      cards.closeOut({ kind: "firstmate" }, "turn-end");
      cards.flushBroadcast();
      await firstmateTurn(() =>
        core.dispatch("inf:cards:act", [
          pastId,
          "print",
          "chrome",
          { answers: [], files: [{ text: SENT_ROWS_LOG }], images: two.slice(0, 1) },
        ]),
      );
      const conversation = { words: "Both entrances, and the build log from this morning." };
      asks.words = await converse(conversation.words);
      asks.alone = await converse("");
      const task = seedTask(core.services.tasks, {
        id: "phone-sent-task",
        title: "Redraw the harbour entrances",
        status: "idle",
      });
      const steer = { words: "Use these two entrances and this log." };
      const files: MessageFile[] = [];
      const text = withPastedFiles(steer.words, [{ text: SENT_ROWS_LOG }], files, "crewmate");
      core.services.tasks.turns.recordSteer(task.id, {
        text,
        actor: "captain",
        outcome: "recorded-held",
        via: "crewmate-tab",
        decision: null,
        cardId: null,
        inboxId: null,
        words: { from: 0, to: steer.words.length },
        pictures: keepImages("phone-sent-steer", two),
        files,
      });
      return {
        names: two.map((picture) => picture.name),
        sizes: two.map((picture) => sizeOf(picture.data)),
        alone: "buoy-survey.png",
        thread: { ...thread, id: threadId },
        past: { ...past, id: pastId },
        conversation,
        task: { id: task.id, title: task.title },
        steer,
        logLine: "[build] step 42/160 compiling src/renderer/module-41.tsx ok",
      };
    },

    /** The test home's dispatch runs this before each read: it counts the read, then holds or fails it as gated. */
    async read(channel: string, args: unknown): Promise<void> {
      if (channel !== "inf:pictures:sent" || !Array.isArray(args)) return;
      const [owner, number] = args as [SentPictureOwner, number];
      owners.set(owner.kind, owner);
      const at = key(owner.kind, owner.id, number);
      attempts.set(at, (attempts.get(at) ?? 0) + 1);
      for (const wake of waiters) wake();
      const gate = gates.get(at) ?? gates.get(key(owner.kind, undefined, number));
      if (!gate) return;
      if (gate.mode === "fail") throw new Error("The picture could not be read");
      await gate.released;
    },

    /**
     * Holds or fails a picture's reads from now on, or lets them through again, answering any it held. A release
     * with `afterMs` answers the journey first and the held read that long after, so the journey is already watching
     * the phone when the picture reaches it.
     */
    gate(body: string) {
      const asked = JSON.parse(body) as Named & {
        mode: "hold" | "fail" | "release";
        afterMs?: number;
      };
      const at = named(asked);
      const held = gates.get(at);
      if (held && asked.mode === "release" && asked.afterMs) {
        // The gate stays until it lets go, so a read that arrives in between waits as the held one does.
        setTimeout(() => {
          if (gates.get(at) === held) gates.delete(at);
          held.release();
        }, asked.afterMs);
        return { ok: true, reads: counted(asked) };
      }
      gates.delete(at);
      held?.release();
      if (asked.mode !== "release") {
        let release = () => {};
        const released = new Promise<void>((resolve) => {
          release = resolve;
        });
        gates.set(at, { mode: asked.mode, release, released });
      }
      return { ok: true, reads: counted(asked) };
    },

    /** Waits until this many reads of a picture reached the computer, and answers how many did. */
    async reads(body: string) {
      const asked = JSON.parse(body) as Named & { atLeast?: number };
      const enough = () => counted(asked) >= (asked.atLeast ?? 0);
      if (!enough())
        await new Promise<void>((resolve, reject) => {
          const wake = () => {
            if (!enough()) return;
            timer.cancel();
            waiters.delete(wake);
            resolve();
          };
          const timer = budgetTimer(() => {
            waiters.delete(wake);
            reject(new Error(`${counted(asked)} reads of ${named(asked)} reached the computer`));
          }, 30_000);
          waiters.add(wake);
        });
      return { reads: counted(asked) };
    },

    /** Deletes the saved copy of a picture the phone has read, as a cleanup or a person might. */
    gone(body: string) {
      const asked = JSON.parse(body) as Named;
      const owner = owners.get(asked.kind);
      const ref = owner && sentPictureRefs(core.services.recordDatabase, owner)?.[asked.number - 1];
      if (!ref) throw new Error(`The phone read no ${asked.kind} picture ${asked.number}`);
      rmSync(attachmentPath(ref));
      return { ok: true };
    },

    showPast(id: string): Promise<unknown> {
      return core.dispatch("inf:cards:show-past", [id]);
    },
  };
  /** The part's control commands, each reading its body only once it is one of them; undefined for any other. */
  const command = async (
    request: ControlRequest,
    name: string | undefined,
    read: (request: ControlRequest) => Promise<string>,
  ): Promise<unknown> => {
    const body = () => read(request);
    switch (`${request.method} ${name}`) {
      case "POST sent-rows":
        return controls.seed();
      case "POST sent-gate":
        return controls.gate(await body());
      case "POST sent-reads":
        return controls.reads(await body());
      case "POST sent-gone":
        return controls.gone(await body());
      case "POST sent-past":
        return controls.showPast(await body());
      default:
        return undefined;
    }
  };
  return { read: controls.read, command };
}
