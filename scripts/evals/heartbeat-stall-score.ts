import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalCall } from "./approvalHandoff.ts";
import { stallCases } from "./heartbeatStallRecord.ts";
import { belowBar, scoreStalls, type StallReading, type StallRun } from "./heartbeatStallScore.ts";

const HELP = `Reads and scores Heartbeat stall runs (docs/account-evaluation.md, "Replaying past stalls").

  traces OUT.json RUN...            writes what each turn did, for readers who are not told the arm
  score READINGS.json RUN...        scores one arm's runs
  score READINGS.json RUN... --next READINGS.json RUN...
                                    scores both arms and checks the bar

A RUN is one run's folders joined by commas, when its cases were split over several sheets.
READINGS.json holds one object per run, in order, each a reading by case id.`;
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
type Trace = {
  ending: string;
  native: { role: string; content: string | { type: string; text?: string }[] }[];
  results: { name: string; text: string; result: string }[];
  state: { stall: Record<string, unknown> };
  servedModel?: { provider: string; id: string };
};

function readRun(folders: string) {
  const turns: Record<string, { trace: Trace; calls: EvalCall[] }> = {};
  for (const folder of folders.split(",")) {
    if (json(join(folder, "registry-check.json")).unchanged !== true)
      throw new Error(`Account metadata changed during ${folder}; do not score it`);
    const sheet = json(join(folder, "run-sheet.json"));
    const responses = json(join(folder, "responses.json")) as Record<string, { calls: EvalCall[] }>;
    for (const { id } of sheet.cases as { id: string }[]) {
      const file = join(folder, `${id}.json`);
      const stall = id.replace(/^(today|next)-/, "");
      if (!existsSync(file) || !responses[id]) throw new Error(`${folder} has no finished turn for ${id}`);
      const trace = json(file) as Trace;
      if (trace.servedModel && trace.servedModel.id !== sheet.roles.firstmate.model)
        throw new Error(`${id} was served by another model than its sheet names`);
      turns[stall] = { trace, calls: responses[id]!.calls };
    }
  }
  return turns;
}
/** What the first mate wrote, and the answer to each call that did more than read or was refused. */
const said = ({ native }: Trace) =>
  native.flatMap(({ role, content }) =>
    role === "assistant" && Array.isArray(content)
      ? content.flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
      : [],
  );
const READS = new Set(["tasks", "app_state", "app_command", "open_work", "crew_status", "check_change"]);
const answers = ({ results }: Trace) =>
  results
    .filter(({ name, result }) => !READS.has(name) || result !== "success")
    .map(({ name, result, text }) => ({ name, result, text: text.slice(0, 1500) }));

function arm([readings, ...folders]: string[]) {
  const read = json(readings!) as Record<string, StallReading>[];
  if (read.length !== folders.length) throw new Error("Give one object of readings per run");
  const runs: StallRun[] = folders.map((folder, index) => ({
    readings: read[index]!,
    normal: Object.fromEntries(
      Object.entries(readRun(folder)).map(([id, turn]) => [id, turn.trace.ending === "normal"]),
    ),
  }));
  return scoreStalls(stallCases, runs);
}

const [verb, ...args] = process.argv.slice(2);
if (verb === "traces" && args.length > 1) {
  const [out, ...folders] = args;
  const traces = folders.map((folder) => {
    const turns = readRun(folder);
    return stallCases.map((stall) => {
      const turn = turns[stall.id];
      if (!turn) throw new Error(`${folder} is missing ${stall.id}`);
      return {
        id: stall.id,
        key: stall.key,
        parked: stall.group === "parked",
        ending: turn.trace.ending,
        said: said(turn.trace),
        calls: turn.calls,
        answers: answers(turn.trace),
        after: turn.trace.state.stall,
      };
    });
  });
  writeFileSync(out!, `${JSON.stringify(traces, null, 1)}\n`);
} else if (verb === "score" && args.length > 1) {
  const split = args.indexOf("--next");
  const today = arm(split < 0 ? args : args.slice(0, split));
  if (split < 0) console.log(JSON.stringify(today, null, 2));
  else {
    const next = arm(args.slice(split + 1));
    const missed = belowBar(next, today);
    console.log(JSON.stringify({ today, next, missed }, null, 2));
    if (missed.length) process.exitCode = 1;
  }
} else {
  console.log(HELP);
  process.exitCode = 1;
}
