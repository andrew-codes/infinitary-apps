import { join } from "node:path";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";
import { keepGenerated } from "./phone-android.ts";

/**
 * A call's turns as the first mate's computer sends them and as the window draws them, for the phones to draw the same
 * (docs/live-voice/the-words.md; `PhoneCallTurnsTests`, `PhoneCallTurnsTest`). `orders` walks every order of up to three
 * of a call's steps from its beginning and of two after each other start: a node is its parent, its step, the turns sent in it with the newest moment on
 * record then, the record as the page holds it, and what the window draws. Turns, records and drawings recur, so each is
 * kept once and named by its place. `heard` is how much of a reply the window writes at moments of its sound.
 */
const OUT = "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/PhoneCallTurns.generated.json";

const runner = await openModuleRunner();
try {
  const at = (path: string) => join(REPO_ROOT, path);
  const { STEPS, World } = await runner.import<typeof import("../tests/helpers/callTurnWorld.ts")>(at("tests/helpers/callTurnWorld.ts"));
  const { turnLine, turnWords, wordsPlayed } = await runner.import<typeof import("../src/renderer/src/call/callTurns.ts")>(at("src/renderer/src/call/callTurns.ts"));
  const { shownStrip } = await runner.import<typeof import("../src/renderer/src/app/strip.ts")>(at("src/renderer/src/app/strip.ts"));
  type Step = import("../tests/helpers/callTurnWorld.ts").Step;
  type World = import("../tests/helpers/callTurnWorld.ts").World;
  type Message = import("../tests/helpers/callTurnWorld.ts").Message;
  type DrawnTurn = import("../src/shared/callShare.ts").DrawnTurn;

  /** Where a call stands before the steps, by what makes the next ones hard. */
  const STARTS: readonly (readonly Step[])[] = [
    [],
    // A sound no words came of.
    ["speaks", "stops", "quiet"],
    // A request with more words after it.
    ["speaks", "words", "asks", "recorded", "words"],
    // Answered by voice, and the captain speaks again.
    ["words", "voice", "speaks", "words"],
    // A card pressed by voice, its act on the record.
    ["words", "presses", "recorded"],
    // A typed message, not on the record yet, closed the turn before.
    ["words", "asks", "types", "speaks"],
  ];

  /** Values in the order they first came, each once. */
  const table = <T>() => {
    const values: T[] = [];
    const places = new Map<string, number>();
    const place = (value: T): number => {
      const text = JSON.stringify(value);
      const held = places.get(text);
      if (held !== undefined) return held;
      places.set(text, values.length);
      return values.push(value) - 1;
    };
    return { values, place };
  };
  const turns = table<unknown>();
  const records = table<unknown>();
  const drawings = table<unknown>();

  const CARD = { id: "card", title: "Merge the footer fix?", presentation: "decision", taskKey: null, open: true };
  /** The record's round, as the page answers it. */
  const round = (one: Message) =>
    one.text === "pressed"
      ? { id: one.id, at: one.at, kind: "choice", label: "Merge", card: CARD, spoken: true }
      : { id: one.id, at: one.at, kind: "message", you: one.text, reply: null, ...(one.turn ? { callTurn: one.turn, spoken: true } : {}) };
  const page = (world: World) => world.read.map(round).sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));

  const said = (live: DrawnTurn | undefined) => {
    if (!live) return null;
    const words = turnWords(live.turn);
    return { parts: words.parts, arriving: words.arriving, line: turnLine(live) };
  };
  const drawing = (world: World, rounds: ReturnType<typeof page>) => ({
    rounds: world.drawn().map((entry) =>
      "round" in entry ? { id: entry.round.id } : { id: `call:${entry.turn}`, parts: entry.parts.map((part) => part.id), live: said(entry.live) },
    ),
    strip: shownStrip(
      { lastTurn: null, lastTurnSeq: 0, stripPage: { seq: 0, rounds: rounds as never } },
      false,
      world.live,
    ).map((one) => (one.kind === "turn" ? { id: one.key, ...(one.press ? { press: one.press.id } : {}) } : { id: one.id })),
  });

  const orders: [parent: number, step: Step, sent: [turn: number, recorded: number][], record: number, drawn: number][] = [];
  const replay = (steps: readonly Step[]): World | null => {
    const world = new World();
    return steps.every((step) => world.take(step)) ? world : null;
  };
  const node = (parent: number, steps: readonly Step[]): number | null => {
    const world = new World();
    let before = 0;
    for (const step of steps) {
      before = world.sent.length;
      if (!world.take(step)) return null;
    }
    const rounds = page(world);
    return (
      orders.push([
        parent,
        steps.at(-1)!,
        world.sent.slice(before).map((one) => [turns.place(one.turn), one.recorded]),
        records.place(rounds),
        drawings.place(drawing(world, rounds)),
      ]) - 1
    );
  };
  const walk = (parent: number, steps: readonly Step[], left: number) => {
    for (const step of STEPS) {
      const next = [...steps, step];
      const place = node(parent, next);
      if (place !== null && left > 1) walk(place, next, left - 1);
    }
  };
  for (const start of STARTS) {
    if (!replay(start)) throw new Error(`No call goes ${start.join(" > ")}`);
    let parent = -1;
    for (const index of start.keys()) parent = node(parent, start.slice(0, index + 1))!;
    walk(parent, start, start.length === 0 ? 3 : 2);
  }

  const heard = [
    "All calm here. Three tasks are running, and two wait on you.",
    "كل شيء هادئ. ثلاث مهام تعمل الآن.",
    "모두 조용합니다. 작업 세 개가 실행 중입니다.",
    "Aye",
  ].flatMap((text) =>
    ([undefined, "done", "cut"] as const).flatMap((ended) =>
      [0, 0.5, 1.5, 4].flatMap((queued) =>
        [0, 0.25, 0.5, 1, 4].filter((seconds) => seconds <= queued).flatMap((seconds) => {
          const voice = { reply: "v", text, ...(ended ? { ended } : {}) };
          return [{ voice, played: { seconds, queued }, says: wordsPlayed(voice, { seconds, queued }, "") }];
        }),
      ),
    ),
  );

  const lines = (values: readonly unknown[]) => `[\n${values.map((value) => JSON.stringify(value)).join(",\n")}\n]`;
  const text = `{"turns": ${lines(turns.values)},\n"records": ${lines(records.values)},\n"drawings": ${lines(drawings.values)},\n"orders": ${lines(orders)},\n"heard": ${lines(heard)}}\n`;
  keepGenerated(OUT, text);
} finally {
  await runner.close();
}
