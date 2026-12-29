import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { staleGeneratedFile } from "./github-errors.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";

/**
 * Writes the list of every seat's served call templates
 * (`tests/helpers/seatTemplates.ts`), so a change to what a seat is shown shows in review, and
 * `src/core/axi/seatCommands.test.ts` fails when the built templates differ from it. With
 * `--check` it writes nothing and fails when the file is out of step.
 */
const runner = await openModuleRunner();
try {
  const { seatTemplates, SEAT_TEMPLATES_FILE } = await runner.import<
    typeof import("../tests/helpers/seatTemplates.ts")
  >(join(REPO_ROOT, "tests", "helpers", "seatTemplates.ts"));
  const { text } = await seatTemplates();
  const path = join(REPO_ROOT, SEAT_TEMPLATES_FILE);
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== text)
      throw staleGeneratedFile(SEAT_TEMPLATES_FILE, "node scripts/generate-seat-templates.ts");
  } else {
    writeFileSync(path, text);
    console.log(`wrote ${SEAT_TEMPLATES_FILE}`);
  }
} finally {
  await runner.close();
}
