import { decode } from "@toon-format/toon";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { firstmateTools as typedTools } from "../../../tests/helpers/firstmateTools";
import { createProjectReadTools } from "../pi/projectReadTools";
import { createFirstmateSqlTool } from "../pi/sqlTool";
import { seatCommandTool } from "./seatCommands";
import { SEAT_COMMANDS } from "./seatRegistry";

// Intent: INF-19696's approved plan, part `short-help`: "help for one option answers with that
// option", "every option, action and figure reachable and named in the answer", and "whole pages
// when asked for". The expected words are the whole help's, which its own tests hold to the tools.

vi.setConfig({ testTimeout: 60_000 });

type Option = { flag: string; required?: boolean; type: string; description: string };
type Field = { path: string; description: string };
type Whole = { required?: Option[]; optional?: Option[]; fields?: Field[] };
type One = { options: Option[]; fields?: Field[]; other_options?: string; not_options?: string };

let run: (line: string) => Promise<string>;
beforeAll(async () => {
  const sql = createFirstmateSqlTool({
    query: async () => ({ columns: ["n"], rows: [{ n: 1 }], truncated: false, elapsedMs: 1 }),
  });
  const command = seatCommandTool([
    ...(await typedTools()),
    ...createProjectReadTools(() => undefined),
    sql,
  ]);
  run = async (line) => (await command.run({ command: line })).text;
});

const VERBS = SEAT_COMMANDS.flatMap((def) => def.verbs.map(({ verb }) => `${def.command} ${verb}`));
const optionsOf = (page: Whole) => [...(page.required ?? []), ...(page.optional ?? [])];

describe("help for one of the first mate's options", () => {
  // Bounded: every option of every verb, asked for in each of six spellings.
  it("answers that option's every word, and names every other option of its command", async () => {
    let asked = 0;
    for (const words of VERBS) {
      const whole = decode(await run(`${words} --help --full`)) as Whole;
      const options = optionsOf(whole);
      for (const { flag, type, description } of options) {
        const field = flag.slice(2).replaceAll("-", "_");
        const answers = await Promise.all(
          [
            `--help ${flag}`,
            `--help --full ${flag}`,
            `--help ${field}`,
            `${field} --help`,
            `--help --full --field ${field}`,
            `--help ${flag}=1`,
          ].map((spelling) => run(`${words} ${spelling}`)),
        );
        asked += answers.length;
        expect(new Set(answers).size, `${words} ${flag}`).toBe(1);
        const one = decode(answers[0] ?? "") as One;
        expect(one.options, `${words} ${flag}`).toMatchObject([{ flag, type, description }]);
        expect((one.other_options ?? "").split(" ").filter(Boolean).sort()).toEqual(
          options
            .map((option) => option.flag)
            .filter((other) => other !== flag)
            .sort(),
        );
        expect(one.not_options).toBeUndefined();
        const inside = (whole.fields ?? []).filter(({ path }) =>
          new RegExp(`^${field}[.[|]`).test(path),
        );
        expect(one.fields ?? [], `${words} ${flag}`).toEqual(inside);
      }
    }
    expect(asked).toBeGreaterThan(6 * VERBS.length);
  });

  // Each line is one a first mate wrote between Dec 24 and Dec 27, 2026, its task key changed.
  it("reads the ways first mates ask", async () => {
    const update = "infinitary-task-axi update";
    const flagsOf = async (line: string) =>
      (decode(await run(line)) as One).options.map(({ flag }) => flag);
    expect(await flagsOf(`${update} --help --full --hold`)).toEqual(["--hold"]);
    expect(await flagsOf(`${update} --help start_plan --full`)).toEqual(["--start-plan"]);
    expect(await flagsOf("infinitary-crew-axi spawn --help leave_merging_to_project")).toEqual([
      "--leave-merging-to-project",
    ]);
    const several = decode(await run(`${update} --help --full --hold --no-such-option`)) as One;
    expect(several.not_options).toBe("--no-such-option");
  });

  it("answers the whole help where a call names no option, or had begun a call of its own", async () => {
    for (const words of VERBS) {
      const whole = await run(`${words} --help --full`);
      expect(await run(`${words} --help --full nothing-by-this-name`)).toBe(whole);
    }
    const update = "infinitary-task-axi update";
    expect(await run(`${update} --task INF-1 --help --full`)).toBe(
      await run(`${update} --help --full`),
    );
  });
});
