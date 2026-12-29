/**
 * @journey-area src/core/claude/
 *
 * The SDK's own Claude client behind a wire that holds one line: the `idle`
 * the client says after a turn's last words. A message pushed in that gap,
 * which lasts well under a millisecond on the real wire, reaches the client
 * once its turn is over, and the client answers it in a turn it starts by
 * itself. Every line still comes from the real client, in the order it said
 * it; only the held line and what follows it wait for the next message.
 */
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchDir } from "../helpers/scratchDirs";
import { sdkBundledClaudeClient } from "./mockClaudeClient";

export type TailClient = {
  /** The program to launch the seat on (`launchClaudeSeat`'s `client`). */
  path: string;
  /**
   * Hold the next `idle` until a message is pushed. `then: "exit"` ends the
   * client as that message arrives, before it can read it.
   */
  hold: (then?: "exit") => void;
  /** Whether a turn is over with its `idle` held. */
  holding: () => boolean;
  /** Every user message the app handed a client, as it was written to the wire. */
  handed: () => string[];
};

export function tailClient(): TailClient {
  const dir = scratchDir("infinitary-tail-client-");
  const armed = join(dir, "armed");
  const holding = join(dir, "holding");
  const handed = join(dir, "handed.jsonl");
  const path = join(dir, "client.mjs");
  writeFileSync(
    path,
    `#!/usr/bin/env node
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const [armed, holding, handed, client] = ${JSON.stringify([armed, holding, handed, sdkBundledClaudeClient()])};
const child = spawn(client, process.argv.slice(2), { stdio: ["pipe", "pipe", "inherit"] });
let held = null;
const release = () => {
  if (!held) return;
  const lines = held;
  held = null;
  rmSync(holding, { force: true });
  process.stdout.write(lines.join(""));
};
createInterface({ input: child.stdout }).on("line", (line) => {
  const idle = line.includes('"session_state_changed"') && line.includes('"idle"');
  if (!held && idle && existsSync(armed)) {
    held = [];
    writeFileSync(holding, "");
  }
  if (held) held.push(line + "\\n");
  else process.stdout.write(line + "\\n");
});
createInterface({ input: process.stdin })
  .on("line", (line) => {
    if (JSON.parse(line).type === "user") {
      appendFileSync(handed, line + "\\n");
      if (held) {
        const exits = readFileSync(armed, "utf8") === "exit";
        rmSync(armed, { force: true });
        release();
        if (exits) {
          child.kill("SIGKILL");
          return;
        }
      }
    }
    child.stdin.write(line + "\\n");
  })
  .on("close", () => child.stdin.end());
child.stdin.on("error", () => {});
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => {
  release();
  process.stdout.write("", () => process.exit(code ?? (signal ? 1 : 0)));
});
`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    hold: (then) => {
      rmSync(holding, { force: true });
      writeFileSync(armed, then ?? "");
    },
    holding: () => existsSync(holding),
    handed: () =>
      existsSync(handed) ? readFileSync(handed, "utf8").split("\n").filter(Boolean) : [],
  };
}
