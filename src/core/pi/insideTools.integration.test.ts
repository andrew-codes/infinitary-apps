import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apartExec } from "../../../tests/helpers/apartExec";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { insidePiTools } from "./insideTools";

/**
 * Pi's file tools on a working copy inside an environment. INF-18977's goal:
 * "Pi-run crewmates' file tools read and write through the driver." What is
 * inside is a folder of its own here (`apartExec`), where the same path on
 * this computer holds something else, so a tool that reads the wrong side
 * says so.
 */

// Integration budget (docs/test-cohorts.md): a few short real processes for each call.
vi.setConfig({ testTimeout: 30_000 });

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

let cwd: string;
let skill: string;
let given: number;
let inside: (path: string) => string;
let call: (tool: string, input: Record<string, unknown>) => Promise<string>;

beforeEach(async () => {
  const root = realpathSync(scratchDir("inside tools-"));
  cwd = join(root, "tasks/copy");
  skill = join(root, "tasks/skills/press");
  const script = join(root, "exec.sh");
  const insideOf = apartExec(script, join(root, "tasks"));
  inside = (path) => insideOf("e1", path);
  const files: Record<string, string | Buffer> = {
    [join(cwd, "src/page.ts")]: "on this computer\n",
    [join(skill, "SKILL.md")]: "How to press\n",
    [inside(join(cwd, "src/page.ts"))]: "one\nneedle two\nthree\nfour\nNeedle (five)\n",
    [inside(join(cwd, "src/deep/Part.tsx"))]: "a needle\n",
    [inside(join(cwd, "shot.png"))]: PNG,
    [inside(join(cwd, ".hidden"))]: "1:needle\n",
    [inside(join(cwd, "build/out.ts"))]: "needle built\n",
    [inside(join(cwd, ".gitignore"))]: "build/\n",
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  const start = async (command: readonly string[]) => {
    const child = spawn("/bin/sh", [script, "exec", "e1", "--", ...command]);
    const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) =>
      child.once("close", (code, signal) => done({ code, signal })),
    );
    return { child, ended };
  };
  await (await start(["git", "init", "--quiet", cwd])).ended;
  given = 0;
  const give = async () => {
    given++;
  };
  const tools = insidePiTools(cwd, { start, give }, () => [skill]);
  call = async (name, input) => {
    const tool = tools.find((one) => one.name === name);
    const answer = await tool?.execute("c1", input as never, undefined, undefined, {} as never);
    return (answer?.content ?? [])
      .map((part) => (part.type === "text" ? part.text : `[${part.type}]`))
      .join("\n");
  };
});

describe.skipIf(process.platform === "win32")("file tools inside an environment", () => {
  it("read, write and change the files there, and none on the computer", async () => {
    expect(await call("read", { path: "src/page.ts", limit: 2 })).toMatch(/^one\nneedle two\n/);
    expect(await call("read", { path: "shot.png" })).toContain("[image]");
    await expect(call("read", { path: "none.ts" })).rejects.toThrow("File not found");

    await call("write", { path: "new folder/it's.txt", content: "naïve $HOME `x`\n" });
    await call("edit", {
      path: join(cwd, "src/page.ts"),
      edits: [{ oldText: "three", newText: "3" }],
    });
    expect(readFileSync(inside(join(cwd, "new folder/it's.txt")), "utf8")).toBe(
      "naïve $HOME `x`\n",
    );
    expect(readFileSync(inside(join(cwd, "src/page.ts")), "utf8")).toContain("two\n3\nfour");
    expect(existsSync(join(cwd, "new folder"))).toBe(false);
    expect(readFileSync(join(cwd, "src/page.ts"), "utf8")).toBe("on this computer\n");
    // What the app wrote in the task's folders is there before each call.
    expect(given).toBe(5);
  });

  it("list and find what is there", async () => {
    const listed = (await call("ls", {})).split("\n");
    expect(listed).toEqual([".git/", ".gitignore", ".hidden", "build/", "shot.png", "src/"]);
    await expect(call("ls", { path: "gone" })).rejects.toThrow("not found");
    expect(await call("find", { pattern: "*.ts" })).toBe("src/page.ts");
    // As Pi's own: small letters match any, and a pattern with a folder starts at the search's.
    expect(await call("find", { pattern: "src/**/*.tsx" })).toBe("src/deep/Part.tsx");
    expect(await call("find", { pattern: "part.*" })).toBe("src/deep/Part.tsx");
    expect(await call("find", { pattern: "gone.*" })).toContain("No files found");
  });

  it("search what is there", async () => {
    const lines = async (input: Record<string, unknown>) =>
      (await call("grep", input)).split("\n").sort();
    expect(await lines({ pattern: "needle" })).toEqual([
      ".hidden:1: 1:needle",
      "src/deep/Part.tsx:1: a needle",
      "src/page.ts:2: needle two",
    ]);
    expect(await call("grep", { pattern: "needle", path: "src/page.ts", context: 1 })).toBe(
      "page.ts-1- one\npage.ts:2: needle two\npage.ts-3- three",
    );
    expect(await lines({ pattern: "NEEDLE \\(\\w+\\)", ignoreCase: true })).toEqual([
      "src/page.ts:5: Needle (five)",
    ]);
    expect(await lines({ pattern: "e (f", literal: true, glob: "*.ts" })).toEqual([
      "src/page.ts:5: Needle (five)",
    ]);
    expect(await lines({ pattern: "needle", glob: "!*.ts*" })).toEqual([".hidden:1: 1:needle"]);
    expect(await call("grep", { pattern: "needle", path: "src", limit: 1 })).toMatch(
      /^\S+:\d: .*\n\n\[1 matches limit reached/,
    );
    expect(await call("grep", { pattern: "absent" })).toBe("No matches found");
    await expect(call("grep", { pattern: "x", path: "gone" })).rejects.toThrow("Path not found");
  });

  it("read the skills the session was served on the computer, and no other file of it", async () => {
    expect(await call("read", { path: join(skill, "SKILL.md") })).toBe("How to press\n");
    expect(await call("ls", { path: skill })).toBe("SKILL.md");
    await expect(
      call("edit", {
        path: join(skill, "SKILL.md"),
        edits: [{ oldText: "press", newText: "pull" }],
      }),
    ).rejects.toThrow();
    expect(readFileSync(join(skill, "SKILL.md"), "utf8")).toBe("How to press\n");
    const beside = join(dirname(skill), "secret.txt");
    writeFileSync(beside, "not served");
    await expect(call("read", { path: beside })).rejects.toThrow("File not found");
    await expect(call("read", { path: `${skill}/../secret.txt` })).rejects.toThrow("not found");
  });
});
