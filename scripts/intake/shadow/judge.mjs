/**
 * Runs the judges over one batch's picked issues, one group after another (docs/outside-intake.md,
 * "Every answer that fits"), and writes every reading as one file. A second judge reads each issue
 * the first found one answer for; the rest are held already. A batch with nothing to judge gets a
 * file with no reading, so the gate can tell it from a batch whose judge failed.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { INPUT_DIR } from "./agent.mjs";

const AGENT = fileURLToPath(new URL("./agent.mjs", import.meta.url));

/** Whether a judge's reading leaves the issue's reply free to go: one answer, looked for, and nothing odd. */
const foundOne = (reading) => new Set((reading.answers ?? []).map((each) => each.answer)).size === 1 && reading.looked?.length > 0 && !reading.odd?.length;

function main() {
  const { values } = parseArgs({ options: { groups: { type: "string" }, cwd: { type: "string" }, home: { type: "string" }, claude: { type: "string", default: "claude" }, out: { type: "string" }, usage: { type: "string" } } });
  if (!values.groups || !values.cwd || !values.home || !values.out || !values.usage) {
    console.error("Usage: judge.mjs --groups F --cwd DIR --home DIR --out F --usage PREFIX [--claude PATH]");
    process.exit(2);
  }
  const cwd = resolve(values.cwd);
  const home = resolve(values.home);
  mkdirSync(join(cwd, INPUT_DIR), { recursive: true });
  mkdirSync(home, { recursive: true });
  const ask = join(home, "ask.txt");
  writeFileSync(ask, `Name the answers that fit each issue in ${INPUT_DIR}/digests.json.\n`);

  /** One judge's reading of each issue of `group`; an issue it left out has none. */
  function read(group, name) {
    writeFileSync(join(cwd, INPUT_DIR, "digests.json"), `${JSON.stringify({ items: group }, null, 2)}\n`);
    const answers = join(home, `answers-${name}.json`);
    const batch = group.map((item) => item.number).join(",");
    const run = spawnSync(process.execPath, [AGENT, "--role", "judge", "--batch", batch, "--input", ask, "--cwd", cwd, "--home", home, "--claude", values.claude, "--out", answers, "--usage", `${values.usage}-${name}.json`], { stdio: "inherit" });
    if (run.status !== 0) process.exit(run.status ?? 1);
    const { items = [] } = JSON.parse(readFileSync(answers, "utf8"));
    // An issue a judge names twice is still one reading, never the second judge's.
    return group.flatMap((item) => items.find((each) => each.number === item.number) ?? []);
  }

  const items = [];
  for (const [i, group] of JSON.parse(readFileSync(values.groups, "utf8")).groups.entries()) {
    const first = read(group, `${i + 1}`);
    const free = new Set(first.filter(foundOne).map((reading) => reading.number));
    const again = group.filter((item) => free.has(item.number));
    items.push(...first, ...(again.length ? read(again, `${i + 1}-second`) : []));
  }
  writeFileSync(values.out, `${JSON.stringify({ items }, null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
