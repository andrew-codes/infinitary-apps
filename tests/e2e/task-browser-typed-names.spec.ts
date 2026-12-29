import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { TaskBrowsers } from "../../src/core/browser/taskBrowsers";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { closeSite } from "./taskBrowser";
import { pageOfPairs, typedIn, typedNamePairs } from "./typedNamePairs";

/**
 * Once the captain has held a page, text typed into a field never reads back
 * through the name of what holds or is labelled by that field
 * (docs/task-browser.md, "A signed-in page"), for every pairing of a control,
 * a way the browser names it and a kind of field (`typedNamePairs`).
 * INF-17734: a radio labelled `Other: [box]` read to the crewmate as what was
 * typed in the box. The engine builds each name by rules of its own, a new
 * version's included, so the engine draws every pairing here; what each line
 * then reads is `taskBrowsers.typedNames.test.ts`'s, over a recorded page.
 */

/** Pages the pairs are split over, so no one read of them is long. */
const PAGES = 7;

/** Ways the engine is known to put a field's text into a name: a page that stopped would prove nothing. */
const REPEATED = [
  "radio, label around it",
  "checkbox, label for it",
  "button, holding it",
  "heading, holding a button named elsewhere",
  "link, named by a part not drawn",
  "group, legend",
  "radio, named by a part with a title of its own",
  "button, named by a part of no role",
  "checkbox, named by a part in a shadow tree",
  "heading, holding a named list",
];

test("no name reads back what was typed on a page the captain handed back, however a control is named", async ({
  browserName,
}, info) => {
  void browserName;
  test.setTimeout(180_000);
  const dir = scratchDir("infinitary-typed-names-");
  const require = createRequire(import.meta.url);
  const fromVite = createRequire(require.resolve("vite"));
  const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
  const bundle = join(dir, "probe.cjs");
  await build({
    stdin: {
      contents: `export { TaskBrowsers } from './src/core/browser/taskBrowsers'; export { createTaskBrowserHost } from './src/main/host/taskBrowser';`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron"],
    tsconfig: "tsconfig.node.json",
    outfile: bundle,
  });
  const pairs = typedNamePairs();
  const pageOf = (at: number) => pairs.filter((pair) => pair.at % PAGES === at);
  const site = createServer((request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(pageOfPairs(pageOf(Number(request.url?.slice(1)))));
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  const siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const launched = await launchApp();
  /** What the crewmate and Point at read of one page before the captain holds it, and once they hand it back. */
  const readPage = (at: number) =>
    launched.app.evaluate(
      async ({ app }, input) => {
        const { createRequire } = process.getBuiltinModule("node:module");
        const require = createRequire(`${app.getAppPath()}/package.json`);
        const { TaskBrowsers, createTaskBrowserHost } = require(input.bundle);
        const browsers: TaskBrowsers = new TaskBrowsers({
          host: createTaskBrowserHost(),
          evidenceDir: () => input.dir,
        });
        try {
          const crewmate = browsers.forTask("pairs");
          await crewmate.navigate({ url: input.url });
          const before = (await crewmate.inspect({ full: true })).text;
          const handle = { session: browsers.session, generation: 1 };
          const held = await browsers.takeControl("pairs", handle);
          const returned = await browsers.returnControl("pairs", handle);
          const after = (await crewmate.inspect({ full: true })).text;
          const places = await browsers.places("pairs");
          const pointed = places.ok ? places.places.map((place) => place.name) : [];
          return { before, after, pointed, handedBack: held.ok && returned.ok };
        } finally {
          browsers.closeAll();
        }
      },
      { bundle, dir, url: `${siteUrl}${at}` },
    );
  const repeated = new Set<string>();
  const leaked: string[] = [];
  const unnamed: string[] = [];
  try {
    for (let at = 0; at < PAGES; at += 1) {
      const { before, after, pointed, handedBack } = await readPage(at);
      expect(handedBack).toBe(true);
      expect(pointed.length).toBeGreaterThan(0);
      writeFileSync(info.outputPath(`handed-back-${at}.txt`), after);
      // A field's own line shows its value after a colon; its name, and every other line's, comes before.
      const names = before
        .split("\n")
        .filter((line) => !/^\s*(text|editable text) /.test(line))
        .map((line) => line.replace(/\]: ".*$/, "]"))
        .join("\n");
      const [named, read] = [typedIn(names), typedIn([after, ...pointed].join("\n"))];
      // A label's words read on a line of their own too, so only a name that hides the text counts.
      const leads = new Set(
        [...after.matchAll(/Lead(\d+)\b[^"\n]*\(value hidden\)/g)].map((match) => Number(match[1])),
      );
      for (const { way, field, typed, at: place } of pageOf(at)) {
        if (named.has(typed)) repeated.add(way);
        if (read.has(typed)) leaked.push(`${way}: ${field}`);
        const drawn = REPEATED.includes(way) && !way.endsWith("not drawn");
        if (drawn && named.has(typed) && !leads.has(place)) unnamed.push(`${way}: ${field}`);
      }
    }
  } finally {
    await launched.close();
    await closeSite(site);
  }
  expect(REPEATED.filter((way) => !repeated.has(way))).toEqual([]);
  expect(leaked).toEqual([]);
  // Hiding a whole name would pass the line above: the site's own words still read.
  expect(unnamed).toEqual([]);
});
