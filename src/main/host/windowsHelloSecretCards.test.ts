import { readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { OwnWindow } from "@core/ownWindow";
import type { FreshAuthentication } from "@core/secrets/approvals";
import * as m from "@shared/i18n/messages.generated";
import { SECRET_APPROVAL_CARD_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { fixture, INPUT, type Raised } from "../../../tests/helpers/settingsHome";
import {
  createWindowsFreshAuthentication,
  HELLO_AVAILABILITY,
  type WindowsAuthenticationApi,
} from "./windowsFreshAuthentication";

// Intent: #1591 (INF-13822's reproduction). On a Windows PC with a Windows
// Hello PIN, presses on several Secrets cards queued behind one unanswered
// Hello prompt with no limit, a press waiting behind it spent its window
// before its own prompt showed, two Always allow presses kept only the first
// decision, and a prompt still asked for a PIN after its ask ended. Each
// press now takes its turn and reads its window and decision then, a prompt
// comes down when its window passes or its ask ends, the card says a prompt
// is open, and a press whose ask ended saves nothing (docs/secrets.md,
// "Trusted approvals", "Saved decisions").
// The real Windows adapter and Secrets controller run over a stand-in for
// Windows Hello whose prompts wait for the test to type the PIN; custody is
// disposable and each program is a real one this computer runs.

const VERIFIED = 0;
const CANCELED = 6;

/** Windows Hello's prompts, one shown at a time as Windows shows them, each waiting for its PIN. */
function windowsHello() {
  const open: { reason: string; answer: (verified: boolean) => void }[] = [];
  /** The window each prompt was asked over, by its handle; null where it stood on its own. */
  const over: (number | null)[] = [];
  const api: WindowsAuthenticationApi = {
    helloAvailability: async () => HELLO_AVAILABILITY.available,
    helloVerify: (reason, window, ended) =>
      new Promise((resolve) => {
        over.push(window ? Number(window.readBigUInt64LE(0)) : null);
        const prompt = {
          reason,
          answer: (verified: boolean) => {
            open.splice(open.indexOf(prompt), 1);
            resolve(verified ? VERIFIED : CANCELED);
          },
        };
        open.push(prompt);
        // What IAsyncInfo.Cancel does to a real prompt: it closes, answering as not verified.
        ended?.addEventListener("abort", () => prompt.answer(false), { once: true });
      }),
    passwordConfirm: async () => false,
    passwordSet: async () => undefined,
  };
  return {
    authentication: createWindowsFreshAuthentication({}, api),
    open,
    over,
    shown: () => over.length,
    /** The person types the PIN into the prompt on screen. */
    pin: () => {
      const prompt = open[0];
      if (!prompt) throw new Error("No Windows Hello prompt is open.");
      prompt.answer(true);
    },
  };
}

async function home(asks: (own: FreshAuthentication) => FreshAuthentication = (own) => own) {
  const hello = windowsHello();
  const f = fixture(hello.authentication ? { authentication: asks(hello.authentication) } : {});
  for (const ref of ["deploy", "release"])
    await f.settings.put({ ...INPUT, ref, label: `${ref} key`, environment: "Work" });
  const cwd = await realpath(f.dir);
  const ran = join(cwd, "ran");
  const script = join(cwd, "upload.sh");
  // i18n-exempt: the test script's own shell text, never shown to a person
  await writeFile(script, `test -n "$KEY" && echo "$*" >> "${ran}"\n`);
  const run = (task: string, arg: string, ref: string) =>
    f.settings.commandFor({ task }).inject({
      id: `${task}${arg}`,
      reason: "Upload the build",
      cwd,
      argv: ["/bin/sh", script, arg],
      env: { KEY: ref },
    });
  /** The newest drawing of the card a use is on. */
  const cardOf = (id: string) => [...f.cards].reverse().find((card) => card.id === id) as Raised;
  const state = async (request: string) => {
    const view = await f.settings.view();
    return (
      view.uses.find((use) => use.request === request)?.state ??
      view.history.find((item) => item.request === request)?.state
    );
  };
  const settled = async (request: string, expected: string) =>
    vi.waitFor(async () => expect(await state(request)).toBe(expected), { timeout: 5_000 });
  const shows = (count: number) =>
    vi.waitFor(() => expect(hello.open).toHaveLength(count), { timeout: 5_000 });
  return {
    f,
    hello,
    run,
    cardOf,
    state,
    settled,
    shows,
    ran: async () => (await readFile(ran, "utf8").catch(() => "")).trim().split("\n").sort(),
  };
}

const labels = (card: Raised) => card.actions.map((action) => action.label);

describe("Secrets card presses with Windows Hello", () => {
  it("gives a press waiting behind an open prompt its whole window once its own prompt shows", async () => {
    const h = await home();
    const a = await h.run("task-a", "--a", "deploy");
    const cardA = h.f.cards.at(-1)?.id as string;
    const pressA = h.f.click(SECRETS_WORDS.once, h.cardOf(cardA));
    await h.shows(1);
    h.f.advance(60_000);
    const b = await h.run("task-b", "--b", "release");
    const cardB = h.f.cards.at(-1)?.id as string;
    expect(cardB).not.toBe(cardA);
    const pressB = h.f.click(SECRETS_WORDS.once, h.cardOf(cardB));
    // B waits behind A's prompt, and its card says a prompt is open, offering only Not now.
    await vi.waitFor(() => expect(h.cardOf(cardB).body).toContain(m.secretsApprovalPromptOpen()));
    expect(labels(h.cardOf(cardB))).toEqual([SECRETS_WORDS.deny]);
    expect((await h.f.settings.view()).message).toBe(m.secretsApprovalPromptOpen());
    expect(h.hello.shown()).toBe(1);
    h.f.advance(40_000);
    h.hello.pin();
    await pressA;
    await h.settled(a.request, "completed");
    await h.shows(1);
    // 330 seconds after B was pressed, 290 after its own prompt showed.
    h.f.advance(290_000);
    h.hello.pin();
    await pressB;
    await h.settled(b.request, "completed");
    expect(await h.ran()).toEqual(["--a", "--b"]);
  });

  it("keeps both decisions when Always allow is pressed on two cards before either PIN", async () => {
    const h = await home();
    const a = await h.run("task-a", "--a", "deploy");
    const pressA = h.f.click(SECRETS_WORDS.always, h.f.cards.at(-1));
    await h.shows(1);
    const b = await h.run("task-b", "--b", "release");
    const pressB = h.f.click(SECRETS_WORDS.always, h.f.cards.at(-1));
    h.hello.pin();
    await pressA;
    await h.shows(1);
    h.hello.pin();
    await pressB;
    await h.settled(a.request, "completed");
    await h.settled(b.request, "completed");
    const view = await h.f.settings.view();
    expect(view.message).toBe(SECRET_APPROVAL_CARD_WORDS.allowed);
    expect([...(view.alwaysAllowed ?? [])].sort()).toEqual(["deploy", "release"]);
    // Both runs again: neither asks.
    expect((await h.run("task-a", "--again-a", "deploy")).state).not.toBe("waiting");
    expect((await h.run("task-b", "--again-b", "release")).state).not.toBe("waiting");
  });

  it("takes an unanswered prompt down when its window passes, and the next press asks", async () => {
    const h = await home();
    const a = await h.run("task-a", "--a", "deploy");
    const cardA = h.f.cards.at(-1)?.id as string;
    const pressA = h.f.click(SECRETS_WORDS.once, h.cardOf(cardA));
    await h.shows(1);
    h.f.advance(301_000);
    await pressA;
    await h.shows(0);
    expect(await h.state(a.request)).toBe("waiting");
    expect((await h.f.settings.view()).message).toBe(SECRET_APPROVAL_CARD_WORDS.unconfirmed);
    expect(labels(h.cardOf(cardA))).toContain(SECRETS_WORDS.always);
    const again = h.f.click(SECRETS_WORDS.once, h.cardOf(cardA));
    await h.shows(1);
    h.hello.pin();
    await again;
    await h.settled(a.request, "completed");
  });

  it("takes the prompt down when its ask is cancelled, and saves nothing", async () => {
    const h = await home();
    const a = await h.run("task-a", "--a", "deploy");
    const pressA = h.f.click(SECRETS_WORDS.always, h.f.cards.at(-1));
    await h.shows(1);
    await h.f.settings.commandFor({ task: "task-a" }).cancel(a.request);
    await pressA;
    await h.shows(0);
    expect(await h.state(a.request)).toBe("cancelled");
    const view = await h.f.settings.view();
    expect(view.alwaysAllowed ?? []).toEqual([]);
    expect(view.message).not.toBe(SECRET_APPROVAL_CARD_WORDS.allowed);
    expect(await h.ran()).toEqual([""]);
  });

  it("takes the prompt down when Not now is pressed while it is open", async () => {
    const h = await home();
    const a = await h.run("task-a", "--a", "deploy");
    const cardA = h.f.cards.at(-1)?.id as string;
    const pressA = h.f.click(SECRETS_WORDS.once, h.cardOf(cardA));
    await h.shows(1);
    expect(labels(h.cardOf(cardA))).toEqual([SECRETS_WORDS.deny]);
    await h.f.click(SECRETS_WORDS.deny, h.cardOf(cardA));
    await pressA;
    await h.shows(0);
    expect(await h.state(a.request)).toBe("denied");
    expect(await h.ran()).toEqual([""]);
  });
});

// Intent: #791 and #2263 (INF-12094's reproduction, fix direction 2). On an installed Windows app
// Secrets confirm in the background run, which has no window, so its prompt went out with no
// owner and opened behind the maximized window the person pressed in.
describe("a Windows Hello prompt the background run asks", () => {
  const HANDLE = 264_502;

  /** The run, with the window opened beside it answering as its program does, unless none is open. */
  const run = (window?: { changes: string[]; answers: number | null }) => {
    const own = new OwnWindow(({ id, ask }) => {
      if (ask.kind === "confirmation-window")
        own.answer(id, { kind: "confirmation-window", window: window?.answers ?? null });
    });
    if (window) own.here({ show: () => {}, onGone: () => {}, changes: window.changes });
    return home((authentication) => own.confirmation(authentication));
  };

  it.each([
    {
      beside: "the window opened beside it",
      window: { changes: ["window-confirmation-owner"], answers: HANDLE },
      over: HANDLE,
    },
    {
      beside: "no window, where the one beside it is minimized",
      window: { changes: ["window-confirmation-owner"], answers: null },
      over: null,
    },
    {
      beside: "no window, where the one beside it is from before it could be asked",
      window: { changes: ["window-secret-copy"], answers: HANDLE },
      over: null,
    },
    { beside: "no window, where none is open", window: undefined, over: null },
  ])("opens over $beside, and its PIN runs the use", async ({ window, over }) => {
    const h = await run(window);
    const use = await h.run("task-a", "--a", "deploy");
    const press = h.f.click(SECRETS_WORDS.once, h.f.cards.at(-1));
    await h.shows(1);
    expect(h.hello.over).toEqual([over]);
    h.hello.pin();
    await press;
    await h.settled(use.request, "completed");
  });
});
