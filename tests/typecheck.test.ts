import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { hostEnv } from "@core/hostEnv";
import { describe, expect, it } from "vitest";
import { checkerPackage } from "../scripts/typecheck.ts";
import { scratchDir } from "./helpers/scratchDirs";

const root = resolve(__dirname, "..");
const script = join(root, "scripts/typecheck.ts");

// INF-641's accepted replacement: build references, platform-only selection,
// failures remain failures, and incremental additions/import changes are checked.
describe("the required tsrs check", () => {
  it("selects published native platforms and portable Intel Mac/Windows without probing execution", () => {
    expect(checkerPackage("darwin", "arm64")).toBe("tsrs");
    expect(checkerPackage("linux", "x64")).toBe("tsrs");
    expect(checkerPackage("linux", "arm64")).toBe("tsrs");
    expect(checkerPackage("darwin", "x64")).toBe("@tsrs/wasm");
    expect(checkerPackage("win32", "x64")).toBe("@tsrs/wasm");
  });

  it("checks a referenced real module through fresh, broken, repaired and changed-import builds", () => {
    const cwd = scratchDir("infinitary-typecheck-");
    const source = join(cwd, "runbookWords.ts");
    const original = readFileSync(join(root, "src/core/runbooks/words.ts"), "utf8");
    copyFileSync(join(root, "src/core/runbooks/words.ts"), source);
    writeFileSync(
      join(cwd, "tsconfig.json"),
      JSON.stringify({ files: [], references: [{ path: "./tsconfig.words.json" }] }),
    );
    writeFileSync(
      join(cwd, "tsconfig.words.json"),
      JSON.stringify({
        compilerOptions: { composite: true, strict: true, noEmit: true, types: [] },
        include: ["*.ts"],
      }),
    );
    // Build mode skips a project whose sources are not newer than its build record, and
    // a clock with coarse ticks gives a file written just after a check the record's own
    // time: each write is dated a second past the record the last check wrote.
    const record = join(cwd, "tsconfig.words.tsbuildinfo");
    const write = (file: string, text: string) => {
      writeFileSync(file, text);
      const after = statSync(record).mtimeMs / 1000 + 1;
      utimesSync(file, after, after);
    };
    const run = () =>
      spawnSync(process.execPath, [script, "--pretty", "false"], {
        cwd,
        env: hostEnv({ TSRS_BINARY: undefined }),
        encoding: "utf8",
      });
    const clean = () => {
      const result = run();
      expect(result.stdout + result.stderr).toBe("");
      expect(result.status).toBe(0);
    };
    const broken = (file: string, code: string) => {
      const result = run();
      expect(result.status).not.toBe(0);
      expect(result.stdout + result.stderr).toContain(`${file}(`);
      expect(result.stdout + result.stderr).toContain(code);
    };
    clean();
    clean();
    write(source, original.replace("`Add ${name}?`", "name.length"));
    broken("runbookWords.ts", "TS2322");
    broken("runbookWords.ts", "TS2322");
    write(source, original);
    clean();
    const consumer = join(cwd, "consumer.ts");
    write(
      consumer,
      'import { runbookConsentTitle } from "./runbookWords";\nexport const text: string = runbookConsentTitle("a runbook");\n',
    );
    clean();
    write(
      source,
      original.replace(
        "runbookConsentTitle(name: string)",
        "runbookConsentTitle(name: string | number)",
      ),
    );
    clean();
    // A changed imported return type must invalidate the already-checked consumer.
    write(
      source,
      original.replace(
        "runbookConsentTitle(name: string): string",
        "runbookConsentTitle(name: string): string | undefined",
      ),
    );
    broken("consumer.ts", "TS2322");
    rmSync(source);
    broken("consumer.ts", "TS2307");
    write(source, original);
    clean();
    rmSync(consumer);
    clean();
    // Eleven compiler processes; budget measured on the hosted Linux runner.
  }, 250_000);

  it.skipIf(checkerPackage() !== "tsrs")(
    "does not retry a failed native launch through portable tsrs",
    () => {
      const cwd = scratchDir("infinitary-typecheck-missing-");
      writeFileSync(join(cwd, "tsconfig.json"), JSON.stringify({ files: ["generalWords.ts"] }));
      copyFileSync(
        join(root, "src/renderer/src/settings/generalWords.ts"),
        join(cwd, "generalWords.ts"),
      );
      const result = spawnSync(process.execPath, [script], {
        cwd,
        env: hostEnv({ TSRS_BINARY: join(cwd, "missing-native-binary") }),
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("does not exist");
    },
    20_000,
  );

  it.skipIf(checkerPackage() !== "tsrs")(
    "propagates a native failure exit and termination signal",
    () => {
      const cwd = scratchDir("infinitary-typecheck-failure-");
      const binary = join(cwd, "native-checker");
      const run = () =>
        spawnSync(process.execPath, [script], {
          cwd,
          env: hostEnv({ TSRS_BINARY: binary }),
          encoding: "utf8",
        });
      writeFileSync(binary, "#!/bin/sh\nexit 23\n", { mode: 0o755 });
      expect(run().status).toBe(23);
      writeFileSync(binary, "#!/bin/sh\nkill -TERM $$\n", { mode: 0o755 });
      expect(run().signal).toBe("SIGTERM");
    },
    30_000,
  );
});
