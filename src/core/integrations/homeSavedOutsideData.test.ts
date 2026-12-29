import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import type { IntegrationAsk } from "@shared/writeAsk";
import { expect, it, onTestFinished } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { handOverWork } from "../homeMove/handOver";
import { HandOverJournal } from "../homeMove/handOverJournal";
import { type AppPaths, appPathsFor } from "../paths";
import { openDatabase, openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { ScheduleStore } from "../storage/scheduleStore";
import { SettingsStore } from "../storage/settingsStore";
import { KeptFilesStore } from "../tasks/keptFilesStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { OutsideReads } from ".";
import { startHomeSavedOutsideData } from "./homeSavedOutsideData";

const DAY = 24 * 60 * 60 * 1000;
const COMPUTER = "mac-studio";

type Composed = Parameters<typeof startHomeSavedOutsideData>[0];

/** The pass the app composes over these, whose sweep it answers, with nothing due but what a test puts there. */
function passOver({
  now,
  ...given
}: { now: () => number } & Pick<Composed, "paths" | "tasks" | "settings"> & {
    [Part in keyof Composed]?: unknown;
  }) {
  let tick: () => unknown = () => {};
  startHomeSavedOutsideData({
    outsideReads: new OutsideReads((given.paths as AppPaths).integrationsDir),
    integrations: {
      kept: () => [{ label: GOOGLE_DATA_FENCE, ...GOOGLE_DATA_KEPT }],
      legacyCalls: () => [],
    },
    claudeLoginFolders: () => [],
    firstmate: { conversationBusy: () => false },
    supervisor: {
      sessions: {
        conversationBusy: () => false,
        conversationHeld: () => false,
        releaseConversation: async () => true,
      },
      cards: { scheduleBroadcast: () => {} },
    },
    placed: { cleaningOutputs: () => [], deleteOutside: async () => "unchanged" },
    scheduleStore: { rewriteRuns: () => 0 },
    inbox: { rewritePending: () => new Set() },
    panelOutside: { sweep: async () => {} },
    jobs: { runningOutputs: () => [] },
    ...given,
    ticker: {
      now,
      register: (_name: string, _every: number, run: () => unknown) => {
        tick = run;
      },
    },
  } as unknown as Composed);
  return () => tick();
}

// INF-17915: "Google or X content past its days ... also goes from the long
// command output ... saved in live places ... also in working files kept
// longer than a week". What was saved before the pass read such files is
// named by no ledger, so the pass the app composes finds it by its tasks.
it("reads once the outputs of each task that can still hold some, those in kept working files here and on another computer included", async () => {
  const paths = appPathsFor(join(scratchDir("infinitary-outputs-owed-"), "userData"));
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true });
  const settings = new SettingsStore(db);
  const closedAt = Date.now();
  const readAt = closedAt - DAY;
  seedTask(tasks, { id: "t-live", title: "Answer Lena", status: "idle", deviceId: COMPUTER });
  for (const id of ["t-kept-there", "t-gone"])
    seedTask(tasks, { id, title: "File the invoice", status: "cancelled", deviceId: COMPUTER });
  seedTask(tasks, { id: "t-kept-here", title: "Send the invoice", status: "cancelled" });
  settings.setKeptFilesThere({
    [COMPUTER]: [{ task: "t-kept-there", key: "INV-3", closedAt, bytes: 4_096 }],
  });
  const temp = join(paths.crewmatesDir, "t-kept-here", "temp");
  const output = join("claude-501", "-work", "b0cd136b", "tasks", "b7k2x9qpd.output");
  mkdirSync(dirname(join(temp, output)), { recursive: true });
  const words = fencedAnswer("Payment is due by Nov 4.", {
    label: GOOGLE_DATA_FENCE,
    value: "8c70499a67b71008",
    at: readAt,
  });
  writeFileSync(join(temp, output), `Building the invoices.\n${words}\n42 invoices built.\n`);
  await new KeptFilesStore(paths.keptFilesDir, paths.worktreeTrashDir, async () => []).keepTemp(
    "t-kept-here",
    temp,
    { key: "INV-2", title: "Send the invoice", closedAt, at: closedAt, until: null },
  );

  const asked: string[] = [];
  const tick = passOver({
    paths,
    tasks,
    settings,
    now: () => closedAt + 40 * DAY,
    placed: {
      cleaningOutputs: () => [COMPUTER],
      deleteOutside: async ({ id }: { id: string }) => {
        asked.push(id);
        return "changed";
      },
    },
  });

  await tick();
  expect(asked.sort()).toEqual(["t-kept-there", "t-live"]);
  expect(readFileSync(join(paths.keptFilesDir, "INV-2", "temp", output), "utf8")).toBe(
    `Building the invoices.\n${outsideDataDeletedNote(GOOGLE_DATA_KEPT.what)}\n42 invoices built.\n`,
  );

  await tick();
  expect(asked).toHaveLength(2);
});

/** A Pi session's lines for one shell command and what it printed. */
const shellCall = (command: string, printed: string, at: number) =>
  [
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "call-1", name: "bash", arguments: { command } }],
    },
    {
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "bash",
      content: [{ type: "text", text: `exit 0\n${printed}` }],
      isError: false,
    },
  ]
    .map((message, n) => {
      const timestamp = new Date(at).toISOString();
      return `${JSON.stringify({ type: "message", id: `m${n}`, timestamp, message })}\n`;
    })
    .join("");

const CONVERSATION = ["sessions", "2026-09-20T16-05-00-000Z_01a09ddd.jsonl"];
const MOVE = "3f0c9a52-6d1e-4b7a-9c58-2e41d7b06f93";

/**
 * A work service's folder on `COMPUTER` with one open task, beside the record
 * of the first mate arriving there and the ledger that came with it.
 */
function arrival(ledger: { outputsRead: string[] }) {
  const homeData = join(scratchDir("infinitary-outside-arrival-"), "userData");
  const workDir = join(homeData, "work");
  const paths = appPathsFor(homeData);
  const put = (file: string, text: string) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  put(
    join(paths.integrationsDir, "outside-reads.json"),
    JSON.stringify({ deleteBefore: null, hours: {}, storesOwed: true, ...ledger }),
  );
  mkdirSync(join(workDir, "tasks", "t-1"), { recursive: true });
  const db = openDatabase(homeData);
  onTestFinished(() => {
    db.close();
  });
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, { id: "t-1", title: "Answer Lena", status: "idle", deviceId: COMPUTER });
  return {
    paths,
    tasks,
    settings: new SettingsStore(db),
    put,
    /** A file of the task's, on the service before the hand-over and in the first mate's folder after it. */
    there: (...file: string[]) => join(workDir, "tasks", "t-1", ...file),
    here: (...file: string[]) => join(paths.crewmatesDir, "t-1", ...file),
    /** The record of the first mate that took over there at `at`, under `MOVE`. */
    tookOver: (at: number) =>
      put(
        join(homeData, "devices", "take-over.json"),
        JSON.stringify({
          version: 1,
          id: MOVE,
          at,
          homeNumber: 2,
          deviceId: COMPUTER,
          name: "Mac Studio",
          stream: "0f6c2f9e-91a4-4e4e-8f0b-5d1c7f3a2b60",
          seq: 41,
        }),
      ),
    handOver: (move: string) =>
      handOverWork({
        workDir,
        homeData,
        deviceId: COMPUTER,
        move,
        journal: new HandOverJournal([], () => {}, join(homeData, "made-since")),
        log: () => {},
      }),
  };
}

// INF-19875: a first mate arrives with its own ledger, whose mark for its own computer spoke of the
// one it left. An answer saved here before any pass read such files is due all the same.
it.each([
  { outputsRead: [""], says: "this computer's were never read", goes: true },
  { outputsRead: ["", COMPUTER], says: "this computer's were read already", goes: false },
])(
  "reads the outputs a hand-over brings once more only when $says",
  async ({ outputsRead, goes }) => {
    const at = arrival({ outputsRead });
    const now = Date.now();
    const answer = ["temp", "answers", "read-message-7f3a.txt"];
    const words = fencedAnswer("Payment is due by Nov 4.", {
      label: GOOGLE_DATA_FENCE,
      value: "8c70499a67b71008",
      at: now - 40 * DAY,
    });
    at.put(at.there(...answer), `Read 1 message.\n${words}\n`);

    await at.handOver("move-1");
    await passOver({ ...at, now: () => now })();

    expect(readFileSync(at.here(...answer), "utf8")).toBe(
      `Read 1 message.\n${goes ? outsideDataDeletedNote(GOOGLE_DATA_KEPT.what) : words}\n`,
    );
  },
);

// INF-18841: "one check fails when such content is left in a live place". A takeover starts from a
// copy, so an hour or a saved file the first mate before it noted after that copy is in no ledger
// here, while the computers that kept working hold both.
it("reads each task open at a takeover once more when everything read before it is due, and removes the file its words name", async () => {
  const at = arrival({ outputsRead: ["", COMPUTER] });
  const tookOver = Date.now();
  const invoice = ["temp", "handover", "0123456789abcdef-invoice-2214.pdf"];
  const brief = ["temp", "handover", "00112233445566aa-brief.pdf"];
  const words = fencedAnswer(
    `Payment is due by Nov 4. See 00112233445566aa-brief.pdf.\n${JSON.stringify({ path: `/work/tasks/t-1/${invoice.join("/")}` })}`,
    { label: GOOGLE_DATA_FENCE, value: "8c70499a67b71008", at: tookOver - DAY },
  );
  at.put(at.there(...CONVERSATION), shellCall("cat notes.txt", words, tookOver - DAY));
  const read = new Date(tookOver - DAY);
  utimesSync(at.there(...CONVERSATION), read, read);
  for (const file of [invoice, brief]) at.put(at.there(...file), "made-up bytes");
  at.tookOver(tookOver);

  await at.handOver(MOVE);
  let now = tookOver;
  const released: string[] = [];
  const tick = passOver({
    ...at,
    now: () => now,
    supervisor: {
      sessions: {
        conversationBusy: () => false,
        conversationHeld: () => false,
        releaseConversation: async (id: string) => released.push(id) > 0,
      },
      cards: { scheduleBroadcast: () => {} },
    },
  });
  const saved = () => readFileSync(at.here(...CONVERSATION), "utf8");

  for (const days of [0, GOOGLE_DATA_KEPT.days - 2]) {
    now = tookOver + days * DAY;
    await tick();
    expect(saved()).toContain("Payment is due by Nov 4.");
    expect(existsSync(at.here(...invoice))).toBe(true);
  }

  now = tookOver + (GOOGLE_DATA_KEPT.days + 1) * DAY;
  await tick();
  expect(saved()).toContain(`exit 0\\n${outsideDataDeletedNote(GOOGLE_DATA_KEPT.what)}`);
  expect(existsSync(at.here(...invoice))).toBe(false);
  // A file someone handed the task, which the message only mentions, is not Google's.
  expect(existsSync(at.here(...brief))).toBe(true);
  await tick();
  expect(released).toEqual(["t-1"]);
});

// The Antigravity program's store goes whole, and the crewmate's conversation with it, so it goes
// only on what is known of it, never because a takeover may have missed something.
it("keeps the Antigravity conversation of a task open at a takeover that holds nothing from outside", async () => {
  const at = arrival({ outputsRead: ["", COMPUTER] });
  const tookOver = Date.now();
  const store = [
    "sessions",
    "antigravity",
    "antigravity-cli",
    "conversations",
    "11111111-2222-4333-8444-555555555555.db",
  ];
  at.put(at.there(...store), "made-up conversation");
  const talked = shellCall("node build-invoices.js", "42 invoices built.", tookOver - DAY);
  at.put(at.there(...CONVERSATION), talked);
  at.tookOver(tookOver);

  await at.handOver(MOVE);
  let now = tookOver;
  const tick = passOver({ ...at, now: () => now });
  await tick();
  now += (GOOGLE_DATA_KEPT.days + 1) * DAY;
  await tick();
  expect(readFileSync(at.here(...CONVERSATION), "utf8")).toBe(talked);
  expect(existsSync(at.here(...store))).toBe(true);
});

// INF-19921: "Refusals that earlier versions saved in a conversation also outlast the 30 days". Those
// versions noted no hour for one. This version notes each, so a ledger it began owes no such read.
it.each([
  { ledger: { deleteBefore: null, hours: {}, storesOwed: true, outputsRead: [""] }, goes: true },
  { ledger: undefined, goes: false },
])(
  "reads each open conversation once for refusals an earlier version saved, 30 days after the update: $goes",
  async ({ ledger, goes }) => {
    const paths = appPathsFor(join(scratchDir("infinitary-refusals-owed-"), "userData"));
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
    seedTask(tasks, { id: "t-1", title: "Answer Lena", status: "idle" });
    const updated = Date.now();
    if (ledger) {
      mkdirSync(paths.integrationsDir, { recursive: true });
      writeFileSync(join(paths.integrationsDir, "outside-reads.json"), JSON.stringify(ledger));
    }
    const saved = join(paths.crewmatesDir, "t-1", ...CONVERSATION);
    mkdirSync(dirname(saved), { recursive: true });
    writeFileSync(
      saved,
      shellCall(
        "infinitary-integrations-axi call Google read_message '{}'",
        "Gmail refused: the message from Lena Ortiz is gone.",
        updated - DAY,
      ),
    );
    let now = updated;
    const tick = passOver({
      paths,
      tasks,
      settings: new SettingsStore(freshDatabase()),
      now: () => now,
      integrations: {
        kept: () => [{ label: GOOGLE_DATA_FENCE, ...GOOGLE_DATA_KEPT }],
        legacyCalls: () => [{ label: GOOGLE_DATA_FENCE, names: ["Google"] }],
      },
    });
    for (const days of [0, GOOGLE_DATA_KEPT.days - 2]) {
      now = updated + days * DAY;
      await tick();
      expect(readFileSync(saved, "utf8")).toContain("Lena Ortiz");
    }
    now = updated + (GOOGLE_DATA_KEPT.days + 1) * DAY;
    await tick();
    expect(readFileSync(saved, "utf8").includes("Lena Ortiz")).toBe(!goes);
  },
);

// INF-18075: "Google or X content past its days also goes from every message still waiting for a
// crewmate on the first mate's computer, at the first pass after its days, whether or not the first
// mate itself read anything due in that hour." So the ledger here names nothing.
it("cleans waiting messages, timelines and kept asks at the first pass after their days, though no conversation read anything due", async () => {
  const paths = appPathsFor(join(scratchDir("infinitary-rows-owed-"), "userData"));
  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true });
  const inbox = new InboxStore(db);
  let now = Date.now();
  const words = (said: string, at: number) =>
    fencedAnswer(said, { label: GOOGLE_DATA_FENCE, value: "8c70499a67b71008", at });
  const old = words("Lena says the invoice is paid.", now - DAY);
  const fresh = words("Lena says the shoot moved.", now + 20 * DAY);
  const ask = (id: string, message: string): IntegrationAsk => ({
    id,
    kind: "integration",
    integration: "google",
    place: "Google",
    action: "send_message",
    input: "{}",
    at: now,
    confirm: { message, options: [], state: "{}" },
  });
  seedTask(tasks, { id: "t-waits", title: "Answer Lena", status: "queued" });
  seedTask(tasks, { id: "t-asks", title: "Send the invoice", status: "idle" });
  for (const said of [old, fresh]) {
    inbox.enqueue("t-waits", `While you waited:\n${said}`);
    tasks.note("t-waits", `Nothing was sent: ${said}`, { news: false });
  }
  seedDelivery(tasks, "t-asks", { writeAsks: [ask("ia-old", old), ask("ia-fresh", fresh)] });
  let redrawn = 0;
  const tick = passOver({
    paths,
    tasks,
    settings: new SettingsStore(db),
    inbox,
    scheduleStore: new ScheduleStore(db),
    now: () => now,
    supervisor: {
      sessions: { conversationBusy: () => false, conversationHeld: () => false },
      cards: {
        scheduleBroadcast: () => {
          redrawn += 1;
        },
      },
    },
  });
  const saved = () => ({
    messages: inbox.allFor("t-waits").map((row) => JSON.stringify(row)),
    timeline: tasks.timeline("t-waits").map((event) => event.text),
    asks: (tasks.get("t-asks")?.delivery?.writeAsks ?? []).map((one) => JSON.stringify(one)),
  });
  const before = saved();

  await tick();
  expect(saved()).toEqual(before);
  expect(redrawn).toBe(0);

  now += (GOOGLE_DATA_KEPT.days + 1) * DAY;
  await tick();
  const after = saved();
  for (const place of ["messages", "timeline", "asks"] as const) {
    const text = after[place].join("\n");
    expect(text, place).not.toContain("the invoice is paid");
    expect(text, place).toContain(outsideDataDeletedNote(GOOGLE_DATA_KEPT.what));
    expect(text, place).toContain("the shoot moved");
    expect(after[place], place).toHaveLength(before[place].length);
  }
  // An open card draws its question from the ask, so the captain's screens hear that it went.
  expect(redrawn).toBe(1);
});
