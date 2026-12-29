import { relative, resolve } from "node:path";
import { expect, test } from "vitest";
import vitestConfig from "../vitest.config";
import { staticImports } from "./helpers/browserLibraries.ts";

/**
 * SCR-2931: Vitest imports a project's global setups together, in one Vite
 * module runner. Vite 7 hands a module that sits in an import cycle to every
 * later importer unfinished once the cycle closes, so a second setup that
 * reaches the same cycle can read an export before it exists. The browser
 * project's setups both reached src/shared/devices.ts, which re-exported
 * deviceJoinedLine from deviceJoined.ts while deviceJoined.ts imported
 * devices.ts back, and connection.ts:100 then read deviceSystemSchema as
 * undefined on some runs.
 */

const root = resolve(__dirname, "..");

/** The modules in an import cycle: Tarjan's strongly connected components of two or more. */
function inCycles(graph: Map<string, string[]>): Set<string> {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cyclic = new Set<string>();
  const visit = (file: string): void => {
    index.set(file, index.size);
    low.set(file, index.get(file) as number);
    stack.push(file);
    onStack.add(file);
    for (const next of graph.get(file) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(file, Math.min(low.get(file) as number, low.get(next) as number));
      } else if (onStack.has(next))
        low.set(file, Math.min(low.get(file) as number, index.get(next) as number));
    }
    if (low.get(file) !== index.get(file)) return;
    const component: string[] = [];
    let top: string;
    do {
      top = stack.pop() as string;
      onStack.delete(top);
      component.push(top);
    } while (top !== file);
    if (component.length > 1) for (const member of component) cyclic.add(member);
  };
  for (const file of graph.keys()) if (!index.has(file)) visit(file);
  return cyclic;
}

/** Each project whose global setups Vitest imports together, with those setups. */
function setupGroups(): [string, string[]][] {
  return (vitestConfig.test?.projects ?? []).flatMap((project) => {
    if (typeof project !== "object" || !("test" in project)) return [];
    const setups = project.test?.globalSetup;
    if (!Array.isArray(setups) || setups.length < 2) return [];
    return [[String(project.test?.name), setups]];
  });
}

test("the browser project imports its global setups together", () => {
  expect(setupGroups().map(([name]) => name)).toContain("browser");
});

test.each(setupGroups())(
  "the %s project's global setups reach no import cycle in common",
  async (_name, setups) => {
    const reached = await Promise.all(
      setups.map(async (setup) => {
        const graph = await staticImports({
          entries: [setup],
          alias: vitestConfig.resolve?.alias,
          root,
        });
        return { setup, graph };
      }),
    );
    const whole = new Map(reached.flatMap(({ graph }) => [...graph]));
    const shared = [...inCycles(whole)]
      .filter((file) => reached.filter(({ graph }) => graph.has(file)).length > 1)
      .map((file) => relative(root, file))
      .sort();
    expect(shared).toEqual([]);
  },
);

// With no module both setups reach, the check above passes having compared nothing.
test("the browser project's setups both reach src/shared/loadCommand.ts", async () => {
  const [, setups] = setupGroups().find(([name]) => name === "browser") as [string, string[]];
  const loadCommand = resolve(root, "src/shared/loadCommand.ts");
  const reaching = [];
  for (const setup of setups) {
    const graph = await staticImports({
      entries: [setup],
      alias: vitestConfig.resolve?.alias,
      root,
    });
    if (graph.has(loadCommand)) reaching.push(setup);
  }
  expect(reaching.length).toBeGreaterThan(1);
});
