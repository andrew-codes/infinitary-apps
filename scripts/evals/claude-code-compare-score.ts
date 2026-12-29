import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { outsideRepository, recordRound, scoreChange, type SeatName, selectTrial, trialSeats, withRecordedPlain } from "./claudeCodeCompareChange.ts";
import { readComparisonTrialFiles } from "./claudeCodeCompareRecords.ts";
import { type ComparisonTrial, scoreComparison } from "./claudeCodeCompareScore.ts";

const { values } = parseArgs({
  options: {
    trials: { type: "string", multiple: true },
    run: { type: "string", multiple: true },
    after: { type: "string", multiple: true },
    before: { type: "string", multiple: true },
    seats: { type: "string" },
    tasks: { type: "string" },
    repeats: { type: "string" },
    record: { type: "string" },
    threshold: { type: "string", default: "1.25" },
  },
});
if ([values.trials, values.run, values.after].filter((given) => given?.length).length !== 1 || (values.before && !values.after))
  throw new Error("Use --run DIR for each comparison shard, --after DIR (with --before DIR) to score a change, or --trials FILE for offline scoring");
const listed = (value: string | undefined) => value?.split(",").map((item) => item.trim()).filter(Boolean);
const seats = listed(values.seats) as SeatName[] | undefined;
const tasks = listed(values.tasks);
const repeats = listed(values.repeats)?.map(Number);
const only = { ...(seats ? { seats } : {}), ...(tasks ? { tasks } : {}), ...(repeats ? { repeats } : {}) };
const kept = (trials: ComparisonTrial[]) => trials.flatMap((trial) => selectTrial(trial, only) ?? []);

/** One version's shards, read whole: they share the design, version, client, model and account. */
function readShards(folders: string[]) {
  const shards = folders.map(readComparisonTrialFiles);
  const first = shards[0]!;
  if (shards.some((shard) => shard.version !== first.version || shard.clientVersion !== first.clientVersion || shard.model !== first.model ||
    shard.design !== first.design || shard.account !== first.account)) throw new Error("Comparison shards must share the same design, version, client and account");
  return { shards, first };
}

if (values.after) {
  const after = readShards(values.after);
  const before = values.before ? readShards(values.before) : undefined;
  if (before && (before.first.clientVersion !== after.first.clientVersion || before.first.model !== after.first.model || before.first.design !== after.first.design))
    throw new Error("Both versions must run the same tasks on the same client and model");
  const trials = (read: typeof after | undefined) => kept(read?.shards.flatMap((shard) => shard.trials) ?? []);
  console.log(JSON.stringify({ version: after.first.version, ...(before ? { before: before.first.version } : {}),
    ...scoreChange(trials(after), after.first, trials(before)) }, null, 2));
} else {
  const read = values.run ? readShards(values.run) : undefined;
  const pairs = (read?.shards ?? []).flatMap(({ trials }) => {
    const abandoned = new Set(trials.filter(({ notStarted }) => notStarted).map(({ task, repeat }) => `${task}/${repeat}`));
    return kept(trials).map((trial) => ({ trial, abandoned: abandoned.has(`${trial.task}/${trial.repeat}`) }));
  });
  const interrupted = pairs.flatMap(({ trial, abandoned }) => abandoned ? [trial] : []);
  let trials = read ? pairs.flatMap(({ trial, abandoned }) => abandoned ? [] : [trial]) : (values.trials ?? []).flatMap((file) => {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("Each trials file must be an array");
    return kept(parsed as ComparisonTrial[]);
  });
  // A round of Infinitary seats alone takes the recorded plain runs of the same pairs.
  const recordedPlain = !!read && trials.length > 0 && trials.every(({ side }) => side === "infinitary");
  if (read && recordedPlain) {
    if (trials.some((trial) => trialSeats(trial).length !== 2)) throw new Error("A verdict needs both Infinitary seats; score one seat's change with --after");
    trials = withRecordedPlain(trials, read.first);
  }
  if (read && values.record) {
    if (interrupted.length || recordedPlain || trials.length !== read.first.expectedPairs * 2) throw new Error("Only a whole round can be recorded");
    const { version, clientVersion, model } = read.first;
    const { trials: rows, ...round } = recordRound(trials, { version, clientVersion, model });
    writeFileSync(outsideRepository(values.record), `${JSON.stringify(round, null, 2).slice(0, -2)},\n  "trials": [\n${rows.map((row) => `    ${JSON.stringify(row)}`).join(",\n")}\n  ]\n}\n`);
  }
  const score = trials.length ? scoreComparison(trials, Number(values.threshold)) : { verdict: "inconclusive", reasons: ["No completed pairs"] };
  const first = read?.first;
  const incomplete = first && trials.length !== first.expectedPairs * 2;
  const unmerged = read?.shards.some(({ mergedVersion }) => !mergedVersion);
  console.log(JSON.stringify({ ...score, ...(recordedPlain ? { plainRuns: "recorded" } : {}),
    ...(incomplete ? { verdict: "inconclusive", scheduledPairs: first.expectedPairs } : {}),
    ...(unmerged ? { verdict: "inconclusive", unmerged: "The verdict needs a version in main's history" } : {}),
    ...(read ? { interrupted, countedInput: read.shards.reduce((sum, shard) => sum + shard.countedInput, 0) } : {}),
  }, null, 2));
}
