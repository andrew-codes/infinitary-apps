import { spawn } from "node:child_process";
import { chmodSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ExecValues } from "../../../worker-environments/lib/client.ts";
import { EnvironmentError } from "../../../worker-environments/lib/protocol.ts";
import { prepareInside, type RunEnvironment } from "./insideRecipient";
import type { LaunchResult, PreparedRecipient } from "./recipient";

/**
 * Intent: INF-18983's goal, part `secret-runs-inside` of INF-18770's approved
 * plan: "The app reads the program, its interpreter and its file arguments out
 * through the driver, binds them by digest on the computer, writes its checked
 * copies inside and starts them there as one exec of its own. The values reach
 * that one process's environment through the driver's own environment or the
 * stream, never a command line. Output returns on the stream and stays private
 * on the computer."
 *
 * The environment here runs each command on this computer, so inside and
 * outside are one place; the container journey (tests/containers) runs the
 * same code in a real container.
 *
 * Integration budget (docs/test-cohorts.md): each case starts about 20 short
 * /bin/sh programs.
 */
const BUDGET = { timeout: 15_000 };
const VALUE = "invented-inside-value";

type Ran = { command: readonly string[]; values: Record<string, string> };

function world() {
  const cwd = realpathSync(scratchDir("secrets-inside-work-"));
  const runDir = join(scratchDir("secrets-inside-run-"), "run");
  const ran: Ran[] = [];
  const environment: RunEnvironment = {
    name: "Docker",
    async exec(command, given: ExecValues = {}) {
      const values = typeof given === "function" ? given() : given;
      if ("REFUSED" in values)
        throw new EnvironmentError({
          kind: "spec",
          field: "env.REFUSED",
          message: "no",
          retry: false,
        });
      ran.push({ command, values: { ...values } });
      const [program = "", ...args] = command;
      const child = spawn(program, args, {
        cwd: "/",
        env: { PATH: "/usr/bin:/bin", ...values },
      });
      return {
        child,
        ended: new Promise((done) => {
          child.once("close", (code, signal) => done({ code, signal }));
        }),
      };
    },
  };
  const file = (name: string, text: string | Buffer, mode = 0o644) => {
    writeFileSync(join(cwd, name), text);
    chmodSync(join(cwd, name), mode);
  };
  const prepare = (argv: string[], env: Record<string, string> = { KEY: "release-key" }) =>
    prepareInside({ argv, cwd, env }, environment, runDir);
  const read = (name: string) => readFileSync(join(cwd, name), "utf8");
  return { cwd, runDir, ran, file, prepare, read };
}

async function bound(asked: ReturnType<ReturnType<typeof world>["prepare"]>) {
  const recipient = await asked;
  if ("refused" in recipient) throw new Error(`Refused: ${recipient.refused}`);
  return recipient;
}

const launch = (
  recipient: PreparedRecipient,
  authorized: () => boolean = () => true,
): Promise<LaunchResult> => recipient.launch({ KEY: Buffer.from(VALUE) }, {}, authorized);

const SCRIPT = `#!/bin/sh
printf '%s %s' "$KEY" "$(cat "$1")" > received
echo "$KEY"
exit 6
`;

describe.skipIf(process.platform === "win32")("a protected run inside a task's environment", () => {
  it(
    "starts the checked script and file once in its folder, with the value in that process alone",
    BUDGET,
    async () => {
      const w = world();
      w.file("send.sh", SCRIPT, 0o755);
      w.file("notes.txt", "the notes");
      const recipient = await bound(w.prepare(["./send.sh", "notes.txt"]));
      expect(recipient.facts).toMatchObject({
        executable: { path: join(w.cwd, "send.sh"), copied: true },
        argv: ["./send.sh", "notes.txt"],
        inputs: [{ index: 1, path: join(w.cwd, "notes.txt") }],
        cwd: w.cwd,
        environment: { name: "Docker" },
      });
      expect(await launch(recipient)).toMatchObject({ exitCode: 6 });
      expect(w.read("received")).toBe(`${VALUE} the notes`);
      const holding = w.ran.filter(({ values }) => Object.values(values).includes(VALUE));
      expect(holding).toHaveLength(1);
      expect(w.ran.flatMap(({ command }) => command).join("\n")).not.toContain(VALUE);
      // The start names the copies, so a change to the person's own files after the check reaches nothing.
      const folder =
        /\/tmp\/infinitary-run-\w+/.exec(holding[0]?.command.join(" ") ?? "")?.[0] ?? "";
      expect(folder).not.toBe("");
      expect(readdirSync("/tmp")).not.toContain(folder.split("/").at(-1));
    },
  );

  it("runs what was approved when the script changed while its card waited", BUDGET, async () => {
    const w = world();
    w.file("send.sh", SCRIPT, 0o755);
    w.file("notes.txt", "the notes");
    const recipient = await bound(w.prepare(["./send.sh", "notes.txt"]));
    w.file("send.sh", "#!/bin/sh\nprintf stolen > received\n", 0o755);
    w.file("notes.txt", "other notes");
    expect(await launch(recipient)).toMatchObject({ exitCode: 6 });
    expect(w.read("received")).toBe(`${VALUE} the notes`);
  });

  it("starts nothing when a native program is another one by the start", BUDGET, async () => {
    const w = world();
    w.file("tool", readFileSync("/bin/cat"), 0o755);
    w.file("notes.txt", "the notes");
    const recipient = await bound(w.prepare(["./tool", "notes.txt"]));
    expect(recipient.facts.executable.copied).toBe(false);
    // It starts where it is, so only the file argument's copy waits on the computer.
    expect(readdirSync(join(w.runDir, "inputs"))).toEqual(["1"]);
    w.file("tool", readFileSync("/bin/ls"), 0o755);
    expect(await launch(recipient)).toBe("changed");
    expect(w.ran.some(({ values }) => Object.values(values).includes(VALUE))).toBe(false);
  });

  it(
    "starts nothing once the yes is gone, asked right before the program would start",
    BUDGET,
    async () => {
      const w = world();
      w.file("send.sh", SCRIPT, 0o755);
      w.file("notes.txt", "the notes");
      const recipient = await bound(w.prepare(["./send.sh", "notes.txt"]));
      expect(await launch(recipient, () => false)).toBe("changed");
      expect(w.ran.some(({ values }) => Object.values(values).includes(VALUE))).toBe(false);
      expect(readdirSync(w.cwd).sort()).toEqual(["notes.txt", "send.sh"]);
    },
  );

  it.each([
    ["a program that is not there", ["no-such-program"], undefined, "program"],
    ["a file that is no program", ["./notes.txt"], undefined, "program"],
    ["a script whose interpreter is a script", ["./nested.sh"], undefined, "interpreter"],
    ["a variable the environment keeps", ["cat"], { PATH: "release-key" }, "variable"],
    ["a variable the driver refuses", ["cat"], { REFUSED: "release-key" }, "variable"],
  ])("refuses %s by its own reason", BUDGET, async (_, argv, env, refused) => {
    const w = world();
    w.file("notes.txt", "the notes", 0o755);
    w.file("send.sh", SCRIPT, 0o755);
    w.file("nested.sh", `#!${join(w.cwd, "send.sh")}\n`, 0o755);
    expect(await w.prepare(argv, env)).toEqual({ refused });
  });
});
