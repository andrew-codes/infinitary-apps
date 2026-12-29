import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openModuleRunner } from "../moduleRunner.ts";

/**
 * Keeps the beat and guide the `today` arm serves. A new case adds only its own beat, since a kept
 * beat is the baseline later rows are measured against. `--all` replaces the baseline whole, which
 * belongs with the change that makes the `next` arm the one people get.
 */
const all = process.argv.includes("--all");
const runner = await openModuleRunner();
const load = <T>(file: string): Promise<T> => runner.import(join(process.cwd(), "scripts/evals", file));
const { beatOf, frozenToday, servedGuide, stallHost, TODAY_FILE } =
  await load<typeof import("./heartbeatStalls.ts")>("heartbeatStalls.ts");
const { stallScenario } = await load<typeof import("./heartbeatStallCases.ts")>("heartbeatStallCases.ts");
const { stallCases } = await load<typeof import("./heartbeatStallRecord.ts")>("heartbeatStallRecord.ts");
const kept = all ? { guide: servedGuide(), beats: {} } : frozenToday();
const beats: Record<string, string> = {};
for (const stall of stallCases) {
  const before = (kept.beats as Record<string, string>)[stall.id];
  if (before) {
    beats[stall.id] = before;
    continue;
  }
  const dir = mkdtempSync(join(tmpdir(), "stall-freeze-"));
  const host = await stallHost(
    stallScenario(stall, "next"),
    dir,
    { provider: "anthropic-claude", id: "fixture" },
    [],
  );
  beats[stall.id] = beatOf(host.prompt);
  await host.close();
  rmSync(dir, { recursive: true, force: true });
}
writeFileSync(TODAY_FILE, `${JSON.stringify({ guide: kept.guide, beats }, null, 2)}\n`);
console.log(`${Object.keys(beats).length} beats kept in ${TODAY_FILE}`);
process.exit(0);
