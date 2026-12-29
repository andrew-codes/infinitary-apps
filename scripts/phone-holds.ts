/**
 * The iPhone app's timed run on request (docs/ios.md, "What may run on the main thread"): how long one build holds its
 * main thread as a card, an activity line, a thread message and a task update arrive, a card is swiped, with a card
 * arriving under the finger too and twice in a row, its choice is sent, the app comes back from another app and then lies
 * idle for two minutes while the crew works and panels run out of sight, on a list of 47 open cards. It reads times, so no check runs it: take one build and the
 * next back to back on the same quiet simulator, and compare only those.
 *
 *   node scripts/phone-holds.ts <Infinitary.app> <booted simulator's id> <output folder outside the project>
 *
 * The build is a Release one for the simulator. The app is installed afresh, so use a simulator made for the run.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { REPO_ROOT } from "./moduleRunner.ts";

type Hold = { at: number; held: number; drawn: Record<string, number> };
type Reading = { act: string; longest: number; held: number; drawn: Record<string, number> };

const APP = "com.getinfinitary.app";
const [app, simulator, folder] = process.argv.slice(2);
if (!app || !simulator || !folder) throw new Error("Pass the app, the booted simulator's id and an output folder");
const out = resolve(folder);
if (out === REPO_ROOT || out.startsWith(`${REPO_ROOT}/`)) throw new Error("Keep the readings outside the working copy");
mkdirSync(out, { recursive: true });

const simctl = (args: string[], env: Record<string, string> = {}) =>
  execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8", env: { ...process.env, ...env } });
const until = async (what: string, seconds: number, done: () => boolean) => {
  const end = Date.now() + seconds * 1000;
  while (!done()) {
    if (Date.now() > end) throw new Error(`Never saw ${what}`);
    await wait(200);
  }
};

const control = join(out, "home.json");
const home = spawn(process.execPath, [join(REPO_ROOT, "scripts/phone-test-home.ts"), control], {
  cwd: REPO_ROOT,
  stdio: ["ignore", "ignore", "inherit"],
});
const holdsFile = join(out, "holds.jsonl");
const holds = (): Hold[] =>
  existsSync(holdsFile)
    ? readFileSync(holdsFile, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line))
    : [];
const readings: Reading[] = [];

/** Runs `act` and reads what held the main thread from `from` to `to` seconds after it began. */
async function read(name: string, act: () => unknown, windows: Record<string, [number, number]> = { "": [0, 2.5] }) {
  const began = Date.now() / 1000;
  await act();
  const last = Math.max(...Object.values(windows).map(([, to]) => to));
  await wait(Math.max(0, (began + last) * 1000 - Date.now()) + 300);
  for (const [part, [from, to]] of Object.entries(windows)) {
    const during = holds().filter(({ at }) => at >= began + from && at < began + to);
    const drawn: Record<string, number> = {};
    for (const hold of during)
      for (const [view, times] of Object.entries(hold.drawn)) drawn[view] = (drawn[view] ?? 0) + times;
    readings.push({
      act: part ? `${name}, ${part}` : name,
      longest: Math.max(0, ...during.map(({ held }) => held)),
      held: during.reduce((sum, { held }) => sum + held, 0),
      drawn,
    });
  }
}

const throwCard = (notify: string) => simctl(["spawn", simulator as string, "notifyutil", "-p", `com.getinfinitary.test.${notify}`]);
/** Reads each part of the swipes made since `began`, one name for each, by the app's own marks. */
function readSwipes(began: number, names: string[]) {
  const all = holds().filter(({ at }) => at >= began);
  const marked = (mark: string, from = 0) => all.findIndex((hold, at) => at >= from && hold.drawn[mark] !== undefined);
  const at = (index: number) => (all[index] as Hold).at;
  let touch = marked("touch");
  for (const name of names) {
    const landed = touch < 0 ? -1 : marked("landed", touch);
    if (landed < 0) throw new Error(`Never saw a touch and a landing in ${name}`);
    const next = marked("touch", landed + 1);
    const swipe = next < 0 ? all : all.slice(0, next);
    // A build that prepares nothing at rest has no such mark, and its landing runs on to the end of the same time.
    const prepare = swipe.findIndex((hold, index) => index >= landed && hold.drawn.prepare !== undefined);
    const until = prepare < 0 ? at(landed) + 0.45 : at(prepare);
    const parts: Record<string, Hold[]> = {
      touch: swipe.filter((hold) => hold.at >= at(touch) && hold.at < at(touch) + 0.05),
      moving: swipe.filter((hold) => hold.at >= at(touch) + 0.05 && hold.at < at(landed)),
      landing: swipe.filter((hold) => hold.at >= at(landed) && hold.at < until),
    };
    if (next < 0) {
      parts.preparing = swipe.filter((hold) => hold.at >= until && hold.at < at(landed) + 3);
      parts.sent = swipe.filter((hold) => hold.at >= at(landed) + 3.5);
    }
    for (const [part, during] of Object.entries(parts)) {
      const drawn: Record<string, number> = {};
      for (const hold of during)
        for (const [view, times] of Object.entries(hold.drawn)) drawn[view] = (drawn[view] ?? 0) + times;
      readings.push({ act: `${name}, ${part}`, longest: Math.max(0, ...during.map(({ held }) => held)),
        held: during.reduce((sum, { held }) => sum + held, 0), drawn });
    }
    touch = next;
  }
}
/** Swipes the shown card by the notification `notify` and reads the swipe once its choice was sent. */
async function swipe(name: string, notify: string, meanwhile?: () => Promise<unknown>) {
  const began = Date.now() / 1000;
  throwCard(notify);
  await meanwhile?.();
  await wait((began + 7) * 1000 - Date.now());
  readSwipes(began, [name]);
}

try {
  await until("the test home", 120, () => existsSync(control));
  const { url } = JSON.parse(readFileSync(control, "utf8")) as { url: string };
  const post = async (command: string) => {
    const answer = await fetch(`${url}/${command}`, { method: "POST" });
    if (!answer.ok) throw new Error(`${command} answered ${answer.status}`);
    return (await answer.json()) as Record<string, unknown>;
  };
  const list = await post("full-list");
  const { link } = (await post("link")) as { link: string };
  try { simctl(["uninstall", simulator, APP]); } catch { /* not installed */ }
  simctl(["install", simulator, resolve(app)]);
  simctl(["launch", simulator, APP, "-phone-swipe-to-decide", "YES"], {
    SIMCTL_CHILD_INFINITARY_ISOLATED_PHONE_TEST: "1",
    SIMCTL_CHILD_INFINITARY_TEST_HOLDS: holdsFile,
    SIMCTL_CHILD_INFINITARY_TEST_HOLDS_JOIN: link,
  });
  await until("a card on the joined phone", 90, () => holds().some(({ drawn }) => (drawn.card ?? 0) > 0));
  // The first list's cards, their neighbours' bodies and the crew's scene settle before anything is read.
  await wait(12_000);
  simctl(["io", simulator, "screenshot", join(out, "joined.png")]);
  for (let round = 0; round < 5; round++) {
    await read("A new card", () => post("full-list-card"));
    await read("An activity line", () => post("full-list-line"));
    await read("A message on another card", () => post("full-list-thread"));
    await read("A task update", () => post("board-task"));
  }
  for (let round = 0; round < 4; round++) await swipe("A swipe", "throw-card");
  // The finger rests 0.6 s on the way, and the card arrives within it.
  for (let round = 0; round < 4; round++)
    await swipe("A swipe with a card arriving", "throw-card-slowly", async () => {
      await wait(150);
      await post("full-list-card");
    });
  // The second finger comes before the first one's next card is prepared. A notification takes longer to arrive than the
  // gap between them, so both are sent before either is read.
  for (let round = 0; round < 2; round++) {
    const began = Date.now() / 1000;
    throwCard("throw-card");
    await wait(Math.max(0, (began + 0.75) * 1000 - Date.now()));
    throwCard("throw-card");
    await wait(7_500);
    readSwipes(began, ["The first of two quick swipes", "A quick second swipe"]);
  }
  for (let round = 0; round < 3; round++) {
    simctl(["launch", simulator, "com.apple.Preferences"]);
    await wait(4_000);
    await read("Back from another app", () => simctl(["launch", simulator, APP]), { "": [0, 3] });
  }
  // Two minutes hold two of the turns in which panels out of sight are handed what they missed (`PhonePanelHold`).
  await post("big-home-deciding");
  await wait(10_000);
  const idle = Date.now() / 1000;
  await read("Two idle minutes", async () => {
    for (let second = 0; second < 120; second++) {
      await post("full-list-line");
      if (second % 12 === 0) await post("full-list-again");
      await wait(Math.max(0, (idle + second + 1) * 1000 - Date.now()));
    }
  }, { "": [0, 121] });
  const long = holds().filter(({ at, held }) => at >= idle && held > 16.7).length;
  console.log(`Two idle minutes: ${long} holds over 16.7 ms`);
  simctl(["io", simulator, "screenshot", join(out, "end.png")]);
  const choices = await post("full-list-choices");
  writeFileSync(join(out, "readings.json"), `${JSON.stringify({ app: resolve(app), list, choices, readings }, null, 1)}\n`);
  const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
  for (const act of new Set(readings.map((reading) => reading.act))) {
    const longest = readings.filter((reading) => reading.act === act).map((reading) => reading.longest);
    const made = readings.filter((reading) => reading.act === act).map(({ drawn }) => `${drawn.made ?? 0}+${drawn.web ?? 0}`);
    const drew = readings.filter((reading) => reading.act === act).map(({ drawn }) => drawn.card ?? 0);
    console.log(`${act}: longest hold ${median(longest).toFixed(1)} ms at the median, ${Math.max(...longest).toFixed(1)} at most; the shown card drew ${drew.join(", ")} times; panes+web views made ${made.join(", ")}`);
  }
} finally {
  home.kill("SIGTERM");
}
