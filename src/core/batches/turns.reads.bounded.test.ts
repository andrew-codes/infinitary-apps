import { describe, expect, it } from "vitest";
import { BatchTurns, turnEffect, turnGitRead, turnRead } from "./turns";

// Intent: INF-19761's ask, "while a batch pass runs long, a crewmate's batch write (publishing a
// story, showing a merge card, declaring a held batch's repair) still goes through in minutes, or
// the pass gives up its turn, so finished work and a batch's own repair are never held behind it",
// after one pass kept every write of a project waiting for 27 minutes on Dec 26. The rules, in
// plain words, for one project's batch record while passes read git and the host:
// 1. Nothing a write recorded is ever lost to a pass.
// 2. A write waits only for another write, or for something a pass sent and has not recorded
//    yet; it never waits for a pass that only reads.
// 3. A pass goes on after a read only from the record as it is now, and only while no write runs.
// 4. What a pass or a write sent is on the record before any other turn runs, and nothing is
//    sent twice for the same record.
// 5. Two pieces of git work never run at once: they fetch into the same refs.
// 6. A pass that starts over takes each answer it had since the last thing sent, once, before it
//    asks again, and takes none from before that.
// 7. Each ask of a pass is answered only by a pass whose every reading began after that ask.
// 8. Every ask is answered once what is under way ends.
//
// Bounded check: every sequence of up to 6 events below, for each shape of pass below, run on
// the real `BatchTurns`, with the rules checked after every event and once everything ended.

/**
 * What a pass does, one step after another. `git` and `host` are asked by what they read, as a
 * combine by its changes and a pull request by its number, and `both` asks them side by side;
 * `story` can answer anew each time, and `beside` sends while the host is read.
 */
type Step = "git" | "host" | "both" | "story" | "beside" | "send" | "save";
const PASSES: readonly (readonly Step[])[] = [
  // Marking a rebuilt change: its version read, its mark saved.
  ["host", "git", "save"],
  // Forming a batch: combined, pushed, the push read back, saved, then followed.
  ["git", "send", "host", "save", "host"],
  // Following an open batch: read, its stories written, its checks read.
  ["host", "story", "send", "save", "host"],
  // A push the app went down in: its version and its branch read together, then saved.
  ["both", "save", "both"],
  // A batch described again while its checks are read.
  ["beside", "save", "host"],
];

type Event =
  /** A pass is asked for. */
  | "pass"
  /** A write that changes the record is asked, such as an approval. */
  | "write"
  /** A write that finds nothing to change is asked, such as a story confirmed in the same words. */
  | "look"
  /** A write that combines and pushes is asked, such as a change sent back. */
  | "send-back"
  /** What the pass waits for is answered, or fails. */
  | "pass answered"
  | "pass failed"
  /** What the running write waits for is answered. */
  | "write answered";
const EVENTS: readonly Event[] = [
  "pass",
  "write",
  "look",
  "send-back",
  "pass answered",
  "pass failed",
  "write answered",
];
const BOUND = 6;

type Record = { readonly writes: readonly number[]; readonly sent: readonly string[] };
type Reading = { began: number };
type Ask = {
  kind: "pass" | "write" | "look" | "send-back";
  tick: number;
  started: boolean;
  answered: boolean;
};
type Call = { by: "pass" | "write"; kind: "git" | "read" | "send"; end: (fails: boolean) => void };

const flush = async () => {
  for (let hop = 0; hop < 40; hop++) await Promise.resolve();
};

async function play(steps: readonly Step[], sequence: readonly Event[]): Promise<string[]> {
  const broken: string[] = [];
  const breaks = (rule: string) =>
    broken.push(`${rule} (${steps.join(" ")}: ${sequence.join(", ")})`);
  const turns = new BatchTurns({ now: () => 0, name: () => "meter" });
  let tick = 0;
  let record: Record = { writes: [], sent: [] };
  const asks: Ask[] = [];
  const calls: Call[] = [];
  /** Sent, and not on the record yet. */
  let unsaved: string | undefined;
  let sent = 0;
  let sentAt = 0;
  const everSent = new Set<string>();
  let writing: Ask | undefined;
  /** The pass at work: its newest run, and what its runs read by what they asked. */
  let passing: { ask: Ask; run: number; answered: Map<string, number> } | undefined;

  const call = (by: Call["by"], kind: Call["kind"]) => {
    if (kind === "git" && calls.some((other) => other.kind === "git"))
      breaks("rule 5: two pieces of git work ran at once");
    tick += 1;
    const reading: Reading = { began: tick };
    return new Promise<Reading>((resolve, reject) => {
      const entry: Call = {
        by,
        kind,
        end: (fails) => {
          calls.splice(calls.indexOf(entry), 1);
          if (fails) reject(new Error("the host did not answer"));
          else resolve(reading);
        },
      };
      calls.push(entry);
    });
  };
  const send = (by: Call["by"], what: string) => {
    if (everSent.has(what)) breaks("rule 4: the same thing was sent twice");
    everSent.add(what);
    unsaved = what;
    sent += 1;
    const answered = call(by, "send");
    sentAt = tick;
    return answered;
  };
  const save = (next: Record) => {
    record = unsaved === undefined ? next : { ...next, sent: [...next.sent, unsaved] };
    unsaved = undefined;
    turns.changed("repo");
  };

  const pass = (ask: Ask) => async () => {
    if (passing && passing.ask !== ask) breaks("rule 3: a pass started while another was at work");
    passing ??= { ask, run: 0, answered: new Map() };
    const at = passing;
    at.run += 1;
    const run = at.run;
    ask.started = true;
    if (writing) breaks("rule 3: a pass started while a write ran");
    if (unsaved !== undefined) breaks("rule 4: a pass started before what was sent was saved");
    let carried = record;
    const readings: Reading[] = [];
    const asked = new Map<string, number>();
    const read = async (kind: "git" | "read", key?: string) => {
      const nth = asked.get(key ?? "") ?? 0;
      asked.set(key ?? "", nth + 1);
      const lastSent = sentAt;
      const work = async () => {
        const since = `${sent} ${key}`;
        const had = at.answered.get(since) ?? 0;
        if (key !== undefined && nth < had) breaks("rule 6: a pass asked again for what it had");
        const answer = await call("pass", kind);
        at.answered.set(since, had + 1);
        return answer;
      };
      const by = key === undefined ? undefined : () => key;
      const answer = await (kind === "git" ? turnGitRead(work, by) : turnRead(work, by)).catch(
        () => undefined,
      );
      if (!answer) return;
      if (answer.began < lastSent) breaks("rule 6: a pass took what it read before the last send");
      if (readings.includes(answer)) breaks("rule 6: a pass took one answer twice");
      readings.push(answer);
    };
    const host = () => read("read", "pull request");
    const combine = () => read("git", `combine ${carried.writes.join()}`);
    const sends = async () => {
      const what = `batch of ${carried.writes.join()}`;
      // As a pass finds its batch already pushed and described.
      if (!carried.sent.includes(what))
        await turnEffect(() => send("pass", what)).catch(() => undefined);
    };
    for (const step of steps) {
      if (step === "git") await combine();
      else if (step === "host") await host();
      else if (step === "both") await Promise.all([host(), combine()]);
      else if (step === "story") await read("read");
      else if (step === "beside") await Promise.all([host(), sends()]);
      else if (step === "send") await sends();
      else {
        save(carried);
        carried = record;
      }
      if (at.run !== run) breaks("rule 3: a pass that started over went on");
      if (writing) breaks("rule 3: a pass went on while a write ran");
      if (record !== carried) breaks("rule 3: a pass went on from an old record");
    }
    passing = undefined;
    tick += 1;
    for (const each of asks)
      if (each.kind === "pass" && !each.answered && each.tick < tick)
        answeredBy.set(each, Math.min(...readings.map(({ began }) => began)));
  };
  /** The earliest reading of the newest pass that ended after each ask. */
  const answeredBy = new Map<Ask, number>();

  const write = (ask: Ask) => async () => {
    if (writing) breaks("rule 3: two writes ran at once");
    if (unsaved !== undefined) breaks("rule 4: a write started before what was sent was saved");
    writing = ask;
    ask.started = true;
    if (ask.kind === "write") save({ ...record, writes: [...record.writes, ask.tick] });
    if (ask.kind === "send-back") {
      const next = { ...record, writes: [...record.writes, ask.tick] };
      await turnGitRead(
        () => call("write", "git"),
        () => "sent back",
      );
      await turnEffect(() => send("write", `batch of ${next.writes.join()}`));
      save(next);
    }
    writing = undefined;
  };

  const check = () => {
    for (const ask of asks)
      if ((ask.kind === "write" || ask.kind === "send-back") && ask.answered)
        if (!record.writes.includes(ask.tick)) breaks("rule 1: a recorded write was lost");
    const waits = asks.some((ask) => ask.kind !== "pass" && !ask.started);
    if (waits && !writing && unsaved === undefined)
      breaks("rule 2: a write waited for a pass that only read");
  };

  const happens = (event: Event) => {
    if (event === "pass failed" || event === "pass answered")
      return calls.find(({ by }) => by === "pass")?.end(event === "pass failed");
    if (event === "write answered") return calls.find(({ by }) => by === "write")?.end(false);
    tick += 1;
    const ask: Ask = { kind: event, tick, started: false, answered: false };
    asks.push(ask);
    const asked =
      event === "pass"
        ? turns.pass("repo", pass(ask))
        : turns.take("repo", event === "look" ? "crew" : "write", write(ask));
    void asked.then(() => {
      ask.answered = true;
      if (event === "pass" && (answeredBy.get(ask) ?? 0) <= ask.tick)
        breaks("rule 7: a pass answered an ask from an earlier reading");
    });
  };

  for (const event of sequence) {
    happens(event);
    await flush();
    check();
  }
  for (let left = 0; left < 12 * BOUND && calls.length; left++) {
    calls[0]?.end(false);
    await flush();
    check();
  }
  if (asks.some((ask) => !ask.answered)) breaks("rule 8: an ask was never answered");
  if (turns.busy("repo")) breaks("rule 8: the line was never done");
  return broken;
}

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const event of EVENTS) yield [...head, event];
}

describe("one project's writes while its passes read (bounded check)", () => {
  it.each(PASSES.map((steps) => [steps.join(", "), steps] as const))(
    `keeps every rule over every sequence of up to ${BOUND} events, for a pass that does: %s`,
    async (_name, steps) => {
      const broken = new Set<string>();
      let cases = 0;
      for (let length = 1; length <= BOUND; length++)
        for (const sequence of sequences(length)) {
          cases += 1;
          for (const each of await play(steps, sequence)) broken.add(each);
        }
      expect([...broken].slice(0, 20)).toEqual([]);
      // 7 + 7² + 7³ + 7⁴ + 7⁵ + 7⁶ sequences.
      expect(cases).toBe(137_256);
    },
    120_000,
  );
});
