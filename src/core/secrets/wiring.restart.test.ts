import { generateKeyPairSync } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_DEVICE_WORDS, SECRET_USE_CARD, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { INPUT } from "../../../tests/helpers/settingsHome";
import { TaskService } from "../tasks/taskService";
import { httpSecretBroker } from "./httpBroker";
import { startSecrets } from "./wiring";

// Intent: INF-12938. After Infinitary restarts, a "Let <device> approve
// Secrets uses?" card from the earlier run is taken down or works again: a
// Confirm and allow pressed on it never closes as chosen while nothing is
// saved. Its passes lived only in the earlier run's memory, and so did a use
// card's. An ask's card still comes back with a new pass.
// Custody and the system confirmation are stand-ins; the card stack is a map
// that outlives the restart, as the saved stack does.

const PHONE = { device: "8F3C2A1E-5B7D-4C9A-9E21-0D4B6F8A7C35", label: "Test iPhone" };

function home() {
  const custody = disposableCustody();
  const userData = scratchDir("secrets-restart-");
  const stack = new Map<string, Card>();
  const withdrawn: { id: string; reason: string }[] = [];
  let confirms = 0;
  const db = freshDatabase();
  const start = () => {
    // A task service per run, as a restart makes: the earlier run hears of no later close.
    const tasks = new TaskService({ db, repos: { get: () => undefined }, strict: true });
    let decide: ((offer: string) => Promise<void>) | undefined;
    const started = startSecrets({
      host: {
        custody,
        authentication: {
          available: async () => true,
          confirm: async () => {
            confirms += 1;
            return true;
          },
        },
      },
      userData,
      worktreesDir: join(userData, "worktrees"),
      beforeUse: async () => {},
      supervisor: {
        cards: {
          get: (id) => stack.get(id),
          values: () => stack.values(),
          hostCards: {
            raiseHostCard: (card) => {
              stack.set(card.id, {
                ...card,
                author: "host",
                priority: 0,
                status: "ready",
                createdAt: stack.get(card.id)?.createdAt ?? Date.now(),
              });
            },
            withdrawHostCard: (id, reason) => {
              if (stack.get(id)?.author !== "host") return;
              stack.delete(id);
              withdrawn.push({ id, reason });
            },
          },
        },
        steer: {
          secretsUseStarted: () => {},
          secretsUseEnded: () => {},
          secretsAnswered: () => {},
        },
        hostOps: {
          setSecretsDecision: (decision) => {
            decide = decision;
          },
        },
      },
      tasks,
      emit: () => {},
    });
    started.secrets.registerBroker(
      httpSecretBroker({
        id: "calendar",
        label: "Google Calendar",
        resolve: () => ({
          url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
          method: "GET",
          credentials: {
            token: {
              ref: INPUT.ref,
              delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
            },
          },
          operation: "Read planning calendar",
          read: true,
          result: "Calendar events to the integration owner",
        }),
        send: async () => new Response("{}", { headers: { "content-type": "application/json" } }),
      }),
    );
    /** The captain's click on a card's button, as the card's chrome sends it. */
    const press = async (id: string, label: string) => {
      const effect = stack.get(id)?.actions.find((action) => action.label === label)?.effect;
      if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
        throw new Error(`No ${label} on ${id}.`);
      await decide?.(effect.arg);
    };
    return { ...started, press, tasks };
  };
  return {
    custody,
    start,
    stack,
    withdrawn,
    confirms: () => confirms,
    ids: () => [...stack.keys()],
  };
}

const ENROLL_CARD = `card-secrets-enroll-${PHONE.device}`;
const offeredKey = () =>
  generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64");

describe("Secrets cards across a restart", () => {
  it("takes down a code card and a use card the earlier run raised, and keeps an ask's", async () => {
    const h = home();
    const before = h.start();
    await before.secrets.put(INPUT);
    const key = offeredKey();
    await before.secrets.enroll({ ...PHONE, key });
    await before.secrets.broker({
      id: "read-calendar",
      reason: "Read my next planning meeting",
      broker: "calendar",
      input: { calendar: "primary" },
    });
    await before.secrets.askToKeep(null, {
      id: "stripe",
      reason: "Charge the test card",
      secrets: [{ name: "Stripe test key", place: "Test" }],
    });
    const use = h.ids().find((id) => id.startsWith(SECRET_USE_CARD));
    const ask = h.ids().find((id) => id.startsWith("card-secrets-ask-"));
    expect(h.stack.get(ENROLL_CARD)?.title).toBe(SECRET_DEVICE_WORDS.enrollTitle(PHONE.label));
    expect(use).toBeDefined();
    expect(ask).toBeDefined();
    const askBefore = JSON.stringify(h.stack.get(ask ?? "")?.actions);

    // Infinitary quits and starts again on the same data and custody; the stack is restored.
    const after = h.start();
    await after.secrets.resumeAsks();

    expect(h.withdrawn).toEqual([
      { id: ENROLL_CARD, reason: SECRET_DEVICE_WORDS.restarted },
      { id: use, reason: expect.any(String) },
    ]);
    expect(h.ids()).toEqual([ask]);
    // The ask came back on its own card with a new pass.
    expect(JSON.stringify(h.stack.get(ask ?? "")?.actions)).not.toBe(askBefore);
    expect(h.confirms()).toBe(0);
    expect((await after.secrets.approvals(PHONE.device)).device).toBeNull();
  });

  it("raises a working code card when the device offers its key again after the restart", async () => {
    const h = home();
    const before = h.start();
    await before.secrets.put(INPUT);
    const key = offeredKey();
    await before.secrets.enroll({ ...PHONE, key });
    const after = h.start();
    expect(h.stack.has(ENROLL_CARD)).toBe(false);

    await after.secrets.enroll({ ...PHONE, key });
    await after.press(ENROLL_CARD, SECRET_DEVICE_WORDS.confirm);

    expect(h.confirms()).toBe(1);
    expect((await after.secrets.approvals(PHONE.device)).device?.generation).toBe(1);
  });

  // Intent: INF-17050, the captain's choice "Keep the yes through restarts,
  // saved on disk until the task closes". The task record's own history tells
  // Secrets of a close it could not hear, even once the task is open again.
  it("asks again for a task that closed and opened again while Secrets were locked, and not for one that stayed open", async () => {
    const h = home();
    const before = h.start();
    await before.secrets.put(INPUT);
    for (const id of ["stream", "steady"])
      before.tasks.create({ id, title: id, prompt: "p", repoId: null });
    before.tasks.create({
      id: "part",
      title: "Part",
      prompt: "p",
      repoId: null,
      parentId: "stream",
    });
    const cwd = await realpath(scratchDir("secrets-restart-work-"));
    const use = { cwd, argv: ["/usr/bin/env", "true"], env: { KEY: INPUT.ref } };
    for (const task of ["stream", "steady"]) {
      const asked = await before.secrets
        .commandFor({ task })
        .inject({ ...use, id: `allow-${task}`, reason: "Upload the build" });
      const card = h.ids().find((id) => id.startsWith(SECRET_USE_CARD)) ?? "";
      await before.press(card, SECRETS_WORDS.task);
      await vi.waitFor(async () =>
        expect(
          (await before.secrets.view()).history.find((one) => one.request === asked.request)?.state,
        ).toBe("completed"),
      );
    }

    h.custody.state = "locked";
    const locked = h.start();
    await locked.secrets.resumeAsks();
    locked.tasks.close("stream", {
      status: "done",
      reason: "finished",
      actor: "host",
      data: { container: true },
    });
    expect(locked.tasks.reopenHeldContainers()).toEqual(["stream"]);

    const after = h.start();
    await after.secrets.resumeAsks();
    h.custody.state = "open";
    const decision = async (task: string) =>
      (await after.secrets.commandFor({ task }).check(use)) as unknown;
    expect(await decision("stream")).toMatchObject({ decision: "ask" });
    expect(await decision("steady")).toMatchObject({ decision: "allow", allowedBy: "task" });
  });
});
