import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { PROTOCOL_VERSION, requireShape } from "../lib/protocol.ts";
import { Bench, expect } from "./bench.ts";
import { ALL, APART, type Check, FIRST, LAST, type Level, SHARED } from "./checks.ts";

const USAGE = "node kit/run.ts [--image REFERENCE] [--report PATH] -- DRIVER COMMAND...";
/** Has git, a shell and BusyBox's nc, which the checks run inside. Pinned, so a run tests the driver alone. */
const IMAGE =
  "docker.io/alpine/git@sha256:9715cfe170c5ace9f686bf65e325bca30296b8ad7ba20a910e4db2df17a224d5";
const CHECK_SECONDS = 180;

type Outcome = {
  id: string;
  level: Level;
  title: string;
  outcome: "passed" | "failed" | "not-claimed" | "not-run";
  milliseconds?: number;
  detail?: string;
};

const split = process.argv.indexOf("--");
const [command, ...args] = split < 0 ? [] : process.argv.slice(split + 1);
if (command === undefined) {
  console.error(USAGE);
  process.exit(64);
}
const { values } = parseArgs({
  args: process.argv.slice(2, split),
  options: { image: { type: "string", default: IMAGE }, report: { type: "string" } },
});

const bench = new Bench({ command, args, env: process.env }, values.image);
const outcomes = new Map<string, Outcome>();

async function perform(check: Check): Promise<void> {
  const { id, level, title } = check;
  const tell = (outcome: Omit<Outcome, "id" | "level" | "title">) => {
    outcomes.set(id, { id, level, title, ...outcome });
    const time = outcome.milliseconds === undefined ? "" : ` (${outcome.milliseconds} ms)`;
    const detail = outcome.detail ? `: ${outcome.detail}` : "";
    console.error(`${outcome.outcome.padEnd(11)} ${id}. ${title}${time}${detail}`);
  };
  if (check.claimed && !check.claimed(bench.facts)) return tell({ outcome: "not-claimed" });
  const from = performance.now();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no end after ${CHECK_SECONDS} s`)),
      CHECK_SECONDS * 1000,
    );
  });
  try {
    const detail = await Promise.race([check.run(bench), late]);
    const milliseconds = Math.round(performance.now() - from);
    tell({ outcome: "passed", milliseconds, ...(detail && { detail }) });
  } catch (error) {
    const milliseconds = Math.round(performance.now() - from);
    tell({ outcome: "failed", milliseconds, detail: (error as Error).message });
  } finally {
    clearTimeout(timer);
  }
}

bench.facts = await bench.connection.request("initialize", { protocolVersion: PROTOCOL_VERSION });
expect(
  bench.facts.protocolVersion === PROTOCOL_VERSION,
  `the driver speaks version ${bench.facts.protocolVersion}, and this kit ${PROTOCOL_VERSION}`,
);
try {
  // Alone, so that its time is the driver's and not its neighbours'.
  await perform(FIRST);
  if (outcomes.get(FIRST.id)?.outcome === "passed") {
    for (const check of SHARED) await perform(check);
    await Promise.all(APART.map(perform));
    await perform(LAST);
  }
} finally {
  await bench.cleanUp();
  await bench.connection.close();
}

const checks = ALL.map(
  ({ id, level, title }): Outcome => outcomes.get(id) ?? { id, level, title, outcome: "not-run" },
);

/** An optional check nobody claimed leaves its level standing. A level all of whose checks are optional needs one that ran. */
function levelOf(level: Level): "passed" | "failed" | "not-run" {
  const mine = checks.filter((one) => one.level === level);
  if (mine.some(({ outcome }) => outcome === "failed")) return "failed";
  if (mine.some(({ outcome }) => outcome === "not-run")) return "not-run";
  return mine.some(({ outcome }) => outcome === "passed") ? "passed" : "not-run";
}

const report = {
  protocolVersion: PROTOCOL_VERSION,
  driver: bench.facts.driver,
  levels: { core: levelOf("core"), inside: levelOf("inside"), services: levelOf("services") },
  checks,
};
requireShape(report, "conformance.schema.json", "report");
const text = `${JSON.stringify(report, null, 2)}\n`;
if (values.report) await writeFile(values.report, text);
else process.stdout.write(text);
const failed = checks.filter(({ outcome }) => outcome === "failed" || outcome === "not-run");
console.error(
  `${report.driver.name}: core ${report.levels.core}, inside ${report.levels.inside}, services ${report.levels.services}`,
);
process.exitCode = failed.length > 0 ? 1 : 0;
