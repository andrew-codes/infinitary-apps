import type { CrewTranscript } from "@shared/crewTranscript";
import type { ShownSecret } from "@shared/hiddenSecrets";
import { privateDetailsSecretGone } from "@shared/i18n/messages.generated";
import { IN_BROWSER_ATTRIBUTE } from "@shared/platform";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test } from "vitest";
import { userEvent } from "vitest/browser";
import { SecretText } from "../../src/renderer/src/app/SecretText";
import type { TaskDetail } from "../../src/shared/tasks";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { drawRecord } from "./recordFrame";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * What a window draws for a secret the app hid when the home's answer is not the plain one
 * (docs/private-details.md, "Hidden secrets"): an older home sends no marks, so its words stay as they are, and an
 * answer that comes late or not at all shows nothing. The journey `tests/e2e/hidden-secrets.spec.ts` owns the rest.
 */

const MARK = "[redacted credential]";
const VALUE = "DEMO_PASSWORD=lantern-4417-harbour";
const WORDS = `I signed in with ${MARK} and printed a test page.`;

const transcript = (marks: boolean, revision: string): CrewTranscript => ({
  taskId: TASK_ID,
  earlier: 0,
  revision,
  lines: [
    {
      kind: "said",
      id: "u1",
      at: Date.UTC(2026, 11, 20, 17, 3),
      text: WORDS,
      ...(marks
        ? {
            hidden: {
              text: [
                {
                  start: WORDS.indexOf(MARK),
                  end: WORDS.indexOf(MARK) + MARK.length,
                  kind: "secret" as const,
                  ref: "q8Yt",
                },
              ],
            },
          }
        : {}),
    },
  ],
});

const OUTPUT = `issued\n${MARK}`;
/** A call whose folded result hides a secret; its whole text is read on its own when the fold opens. */
const CALL: CrewTranscript["lines"][number] = {
  kind: "tool",
  id: "t1",
  at: Date.UTC(2026, 11, 20, 17, 4),
  name: "Bash",
  target: "printer sign-in",
  reading: "Signed in to the printer",
  result: { ref: "r1", lines: 2, preview: "issued", error: false, pictures: [] },
};

const said = () => document.querySelector<HTMLElement>('[data-crew-line="said"]');
const bar = () => said()?.querySelector<HTMLElement>("[data-inf-secret]") ?? null;

test("an older home's words stay as they are; a refused or late answer shows nothing, and the bar can be pressed again, after a restart too", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  let marks = false;
  let called = false;
  bridge.answer("inf:tasks:crewmate", () => {
    const read = transcript(marks, `${marks}:${called}`);
    return called ? { ...read, lines: [...read.lines, CALL] } : read;
  });
  const answers: ((answer: ShownSecret | null | Error) => void)[] = [];
  bridge.answer(
    "inf:tasks:secret",
    () =>
      new Promise((resolve, reject) =>
        answers.push((answer) => (answer instanceof Error ? reject(answer) : resolve(answer))),
      ),
  );
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openCrewmateView(TASK_ID);
  await expect.poll(() => said()?.textContent).toContain(WORDS);
  await stageAtRest();
  expect(bar()).toBeNull();

  // The same tab once the home sends marks.
  marks = true;
  bridge.push("inf:event", { type: "turn_end", taskId: TASK_ID });
  await expect.poll(() => bar()?.dataset.infSecret).toBe("hidden");
  const press = async (count: number) => {
    await userEvent.click(bar() as HTMLElement);
    await expect.poll(() => bridge.requests("inf:tasks:secret").length).toBe(count);
  };

  await press(1);
  expect(bridge.requests("inf:tasks:secret")).toEqual([[TASK_ID, { ref: "q8Yt" }]]);
  answers[0]?.(new Error("The connection to the other computer went mid-request."));
  await press(2);
  expect(bar()?.dataset.infSecret).toBe("hidden");

  // Esc lets go of every secret, one still on its way included.
  const { hideShownPrivate } = await import("../../src/renderer/src/app/privateOnScreen");
  hideShownPrivate();
  answers[1]?.({ ref: "q8Yt", value: VALUE, places: [] });
  await press(3);
  expect(document.body.textContent).not.toContain(VALUE);
  answers[2]?.({ ref: "q8Yt", value: VALUE, places: [] });
  await expect.poll(() => bar()?.dataset.infSecret).toBe("shown");
  expect(said()?.textContent).toContain(`I signed in with ${VALUE} and printed a test page.`);

  // One the home no longer keeps says so to the keyboard that asked, with no second look needed.
  hideShownPrivate();
  await expect.poll(() => bar()?.dataset.infSecret).toBe("hidden");
  bar()?.blur();
  await userEvent.tab();
  bar()?.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => bridge.requests("inf:tasks:secret").length).toBe(4);
  answers[3]?.(null);
  await expect.poll(() => bar()?.dataset.infSecret).toBe("gone");
  await expect
    .poll(() => document.querySelector("[data-icon-label]:not([hidden])")?.textContent)
    .toBe(privateDetailsSecretGone());

  // Its session can come back: after an Esc the bar asks again, and the answer shows.
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => bar()?.dataset.infSecret).toBe("hidden");
  await press(5);
  answers[4]?.({ ref: "q8Yt", value: VALUE, places: [] });
  await expect.poll(() => bar()?.dataset.infSecret).toBe("shown");

  // A first mate that started again names its secrets anew: an open result is read again, and asks by the new name.
  let run = "one";
  bridge.answer("inf:tasks:crewmate:result", () => ({
    text: OUTPUT,
    cut: 0,
    hidden: [{ start: OUTPUT.indexOf(MARK), end: OUTPUT.length, kind: "secret", ref: run }],
  }));
  called = true;
  bridge.push("inf:event", { type: "turn_end", taskId: TASK_ID });
  const call = () => document.querySelector<HTMLElement>('[data-crew-tool="Bash"]')?.parentElement;
  const output = () => call()?.querySelector<HTMLElement>("[data-crew-output] [data-inf-secret]");
  await expect.poll(() => call()?.querySelector("[data-crew-fold]")).toBeTruthy();
  await userEvent.click(call()?.querySelector("[data-crew-fold]") as HTMLElement);
  await expect.poll(() => output()?.dataset.infSecret).toBe("hidden");
  run = "two";
  bridge.push("inf:devices:this-mac", { role: "home", left: null, caughtUp: 1 });
  await expect.poll(() => bridge.requests("inf:tasks:crewmate:result").length).toBe(2);
  await userEvent.click(output() as HTMLElement);
  await expect.poll(() => bridge.requests("inf:tasks:secret").length).toBe(6);
  expect(bridge.requests("inf:tasks:secret")[5]).toEqual([TASK_ID, { ref: "two", result: "r1" }]);
});

// docs/private-details.md, "Showing a secret": the first mate's computer answers a paired browser as it does a phone.
test("a paired browser, which is never told a secret, draws the words with no bar to press", async () => {
  const root = document.documentElement;
  onTestFinished(() => root.removeAttribute(IN_BROWSER_ATTRIBUTE));
  const start = WORDS.indexOf(MARK);
  const hidden = [{ start, end: start + MARK.length, kind: "secret" as const, ref: "a7Lm" }];
  const drawn = async () => {
    const place = document.createElement("p");
    document.body.append(place);
    createRoot(place).render(
      <SecretText text={WORDS} hidden={hidden} from={{ taskId: TASK_ID, id: "u1" }} />,
    );
    await expect.poll(() => place.textContent).toBe(WORDS);
    return place.querySelectorAll("[data-inf-secret]").length;
  };
  expect(await drawn()).toBe(1);
  root.setAttribute(IN_BROWSER_ATTRIBUTE, "");
  expect(await drawn()).toBe(0);
});

/** A record whose saved reports are `reports`, newest last, with the marks a newer home lists for them. */
async function recordOf(
  reports: readonly { id: number; text: string; summary: string }[],
): Promise<TaskDetail> {
  const detailOf = (await seededHome())["inf:tasks:detail"];
  if (typeof detailOf !== "function") throw new Error("the seeded home answers its tasks' records");
  const seeded = (await detailOf(TASK_ID)) as TaskDetail;
  const [event, row] = [seeded.events[0], seeded.activityLog[0]];
  if (!event || !row) throw new Error("the seeded record has a first event and its line");
  const marksOf = (id: number, field: "text" | "summary", words: string) =>
    [...words.matchAll(/\[redacted credential\]/g)].map(({ index }) => ({
      event: id,
      field,
      start: index,
      end: index + MARK.length,
      kind: "secret" as const,
    }));
  return {
    ...seeded,
    events: reports.map(({ id, text, summary }) => ({
      ...event,
      id,
      kind: "report",
      text,
      data: { summary },
    })),
    activityLog: reports.map(({ id, summary }) => ({
      ...row,
      id,
      kind: "report" as const,
      text: summary,
      folded: undefined,
      actions: undefined,
      said: undefined,
      change: undefined,
    })),
    timeline: undefined,
    hiddenInReports: reports.flatMap(({ id, text, summary }) => [
      ...marksOf(id, "text", text),
      ...marksOf(id, "summary", summary),
    ]),
  };
}

const LABELS = { secret: "Hidden secret.", key: "Hidden key." };
const showing = (shown: Record<string, string>) => ({
  shown,
  gone: [],
  words: { point: LABELS, focus: LABELS, gone: "No longer kept." },
});

/** The record drawn on Activity, and each ask its page sends the window. */
async function activityOf(detail: TaskDetail, shown: Record<string, string> = {}) {
  const holder = document.createElement("div");
  document.body.append(holder);
  const page = await drawRecord("en", detail, "activity", holder, showing(shown));
  const asks: unknown[] = [];
  const { inf } = page.defaultView as unknown as { inf: { action: unknown } };
  inf.action = (id: string, value: unknown) => {
    if (id === "show-secret") asks.push(value);
    return Promise.resolve();
  };
  const lines = [...page.querySelectorAll<HTMLDetailsElement>('[data-record-event="report"]')];
  return { asks, lines };
}

// docs/private-details.md, "Showing a secret": a press asks for the one value its own bar hides.
test("two reports that read the same once hidden each ask for their own secret", async () => {
  const summary = `Signed in with ${MARK}.`;
  const { asks, lines } = await activityOf(
    await recordOf([
      { id: 7, summary, text: `${summary} The first try printed a page.` },
      { id: 9, summary, text: `${summary} The second try printed two.` },
    ]),
  );
  expect(lines.length).toBe(2);
  for (const line of lines) line.querySelector<HTMLElement>("summary [data-inf-secret]")?.click();
  expect(asks).toEqual([
    { event: 7, field: "summary", start: summary.indexOf(MARK) },
    { event: 9, field: "summary", start: summary.indexOf(MARK) },
  ]);
});

// docs/private-details.md, "Showing a secret": each secret waits for its own press, a line's too.
test("Enter on a report's line shows one secret at a time, then opens the line", async () => {
  const summary = `Moved from ${MARK} to ${MARK}.`;
  const detail = await recordOf([{ id: 7, summary, text: `${summary} Both printers answer.` }]);
  const [first, second] = [summary.indexOf(MARK), summary.lastIndexOf(MARK)];
  const enter = async (shown: Record<string, string>) => {
    const { asks, lines } = await activityOf(detail, shown);
    const line = lines[0];
    line?.querySelector("summary")?.focus();
    await userEvent.keyboard("{Enter}");
    return { asks, open: line?.open };
  };
  const [one, two] = [{ [`7:summary:${first}`]: VALUE }, { [`7:summary:${second}`]: VALUE }];
  expect(await enter({})).toEqual({
    asks: [{ event: 7, field: "summary", start: first }],
    open: false,
  });
  expect(await enter(one)).toEqual({
    asks: [{ event: 7, field: "summary", start: second }],
    open: false,
  });
  expect(await enter({ ...one, ...two })).toEqual({ asks: [], open: true });
});

test("a record an older home reads draws its report's words as they are, and a newer one's draws the bar", async () => {
  const newer = await recordOf([{ id: 7, text: WORDS, summary: WORDS }]);
  const drawn = async (detail: TaskDetail) => {
    const line = (await activityOf(detail)).lines[0];
    return {
      words: line?.querySelector(".text")?.textContent === WORDS,
      bars: line?.querySelectorAll('[data-inf-secret="hidden"]').length,
    };
  };
  expect(await drawn({ ...newer, hiddenInReports: undefined })).toEqual({ words: true, bars: 0 });
  expect(await drawn(newer)).toEqual({ words: true, bars: 1 });
});
