import { openModuleRunner } from "./moduleRunner.ts";
const runner = await openModuleRunner();
try {
  const { main } = await runner.import<typeof import("./merge-study/run.ts")>(
    "/scripts/merge-study/run.ts",
  );
  await main(process.argv.slice(2));
} finally {
  await runner.close();
}
