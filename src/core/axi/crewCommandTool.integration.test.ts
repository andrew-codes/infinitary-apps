import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { channelFixture, shell } from "../../../tests/helpers/axiChannelFixture";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { BrowserAnswer } from "../browser/crewmateCommands";
import type { CrewmateBrowser } from "../browser/taskBrowsers";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import type { BoundTool } from "../session/tools";
import { isBridgedAppTool } from "./appToolRegistry";
import { AXI_ADDRESS_ENV, AXI_KEY_ENV, type TaskShell } from "./channel";
import { CREW_COMMAND_TOOL, crewCommandTool, sandboxedCrewSpec } from "./crewCommandTool";

/**
 * A Claude crewmate's command tool under a Claude Code policy that sandboxes
 * every command (INF-15280, the captain's option (d) on INF-15107's review):
 * the tool takes the lines the shell's launcher takes and answers as it
 * does, through the real task channel and the bundled command process, and
 * never has the app start a program outside the client's sandbox.
 */

const { openChannel } = channelFixture(bundleAxiProcess);

type Call = { tool: string; input: unknown };

/** The task's tools as the app serves them, each recording what reached it. */
function standIns(calls: Call[]): { browser: CrewmateBrowser; appTools: BoundTool[] } {
  const page = (did: string): BrowserAnswer => ({
    text: `Page: "Sign up" at http://127.0.0.1:5555/\nrefs: g1\ndid: ${did}`,
    page: {
      title: "Sign up",
      url: "http://127.0.0.1:5555/",
      refs: "g1",
      controls: 2,
      errors: 0,
      did,
    },
    body: 'outline: lines 1-1 of 1\ntextbox "Name" [g1:e1]',
    next: [],
  });
  const record =
    (op: string, did: string) =>
    async (input?: unknown): Promise<BrowserAnswer> => {
      calls.push({ tool: `browser.${op}`, input });
      return page(did);
    };
  return {
    browser: {
      navigate: record("navigate", "Opened http://127.0.0.1:5555/."),
      inspect: record("inspect", "Read the page."),
      act: record("act", 'Typed into textbox "Name" [g1:e1].'),
      capture: record("capture", "Saved the visible page."),
      close: async () => ({ text: "Stopped this task's browser." }),
      pages: async () => ({ text: "One page is open.", pages: [] }),
    },
    appTools: CREWMATE_TOOLS.filter((spec) => isBridgedAppTool(spec.name)).map((spec) => ({
      name: spec.name,
      label: spec.name,
      description: spec.description,
      parameters: spec.parameters,
      run: async (params) => {
        calls.push({ tool: spec.name, input: params });
        return { text: `${spec.name} done.` };
      },
    })),
  };
}

/** What a call of the tool answered: its text, or the text it failed with. */
async function viaTool(
  granted: TaskShell,
  cwd: string,
  command: string,
): Promise<{ ok: boolean; text: string }> {
  try {
    return { ok: true, text: (await crewCommandTool(granted, cwd).run({ command })).text };
  } catch (error) {
    return { ok: false, text: (error as Error).message };
  }
}

describe("a Claude crewmate's command tool under a sandbox policy", () => {
  it("answers each line as the shell's launcher does, reaching the same tools with the same input", async () => {
    // Intent: INF-15280's brief - one tool that carries the crewmate's command
    // lines and covers every task command, the browser included, keeping one set
    // of the app's commands (direction d:d-ujycf8).
    const channel = await openChannel();
    const shellCalls: Call[] = [];
    const toolCalls: Call[] = [];
    const folder = scratchDir("infinitary-crew-command-tool-");
    const lines = [
      "infinitary-task-axi report --text 'All done' --summary Shipped",
      "infinitary-task-axi progress --text 'Step one'",
      "infinitary-browser-axi open http://127.0.0.1:5555/",
      "fm-browser-axi fill @g1:e1 'Sam Lee'",
      "infinitary-task-axi --help",
      "infinitary-card-axi emit --title Hi --nope x",
    ];
    for (const line of lines) {
      const viaShell = channel.grant("shell-task", standIns(shellCalls));
      const ran = await shell(viaShell, [], {}, `cd ${JSON.stringify(folder)} && ${line}`);
      const viaApp = channel.grant("tool-task", standIns(toolCalls));
      const answered = await viaTool(viaApp, folder, line);
      expect({ line, ok: answered.ok, text: answered.text }).toEqual({
        line,
        ok: ran.exitCode === 0,
        text: ran.stdout,
      });
    }
    expect(toolCalls).toEqual(shellCalls);
    expect(toolCalls.map((call) => call.tool)).toEqual([
      "report",
      "note_progress",
      "browser.navigate",
      "browser.act",
    ]);
  });

  it("saves a long answer in the task's temporary folder, as the crewmate's other tools do", async () => {
    // Intent: review of INF-15280 - docs/claude-client.md: every crewmate tool answer longer
    // than ANSWER_WHOLE_MAX_CHARACTERS is saved whole in the task's temporary folder.
    const channel = await openChannel();
    const backlog = Array.from(
      { length: 1_500 },
      (_, n) => `INF-${10_000 + n} open p2 Check the keel bolts on deck ${n} after the refit`,
    ).join("\n");
    const tasks = CREWMATE_TOOLS.find((spec) => spec.name === "tasks");
    if (!tasks) throw new Error("the crew's tools hold no tasks read");
    const granted = channel.grantAppTools("long-task", [
      { ...tasks, label: tasks.name, run: async () => ({ text: backlog }) },
    ]);
    const scratch = scratchDir("infinitary-crew-answers-");
    const spec = sandboxedCrewSpec({
      ...codingSpec({
        binding: { backend: "claude", accountId: "acct-1" },
        cwd: scratchDir("infinitary-crew-long-"),
        shell: granted,
      }),
      scratch,
    });
    const line = "infinitary-task-axi tasks";
    const tool = spec.tools.find((served) => CREW_COMMAND_TOOL.endsWith(`__${served.name}`));
    const answer = await tool?.run({ command: line });
    const path = /`([^`]+)`/.exec(answer?.text ?? "")?.[1] ?? "";
    expect(path.startsWith(join(scratch, "answers"))).toBe(true);
    // Saved whole: the launcher's answer to the same line, to the character.
    const ran = await shell(granted, [], {}, line);
    expect(ran.stdout).toContain("INF-11499 open p2 Check the keel bolts on deck 1499");
    expect(readFileSync(path, "utf8")).toBe(ran.stdout);
  });

  it("answers in the launcher's words when the channel is gone", async () => {
    // Intent: INF-15280's brief - the tool answers as the launcher does, a
    // channel it cannot reach included (resources/axi-bin/infinitary-axi).
    const channel = await openChannel();
    const granted = channel.grant("gone-task", standIns([]));
    const keyFile = join(scratchDir("infinitary-crew-kept-key-"), "key");
    copyFileSync(granted.env[AXI_KEY_ENV] as string, keyFile);
    channel.close();
    const folder = scratchDir("infinitary-crew-gone-");
    const line = "infinitary-task-axi tasks";
    // The grant's key file went with the channel: no channel at all.
    const ran = await shell(granted, [], {}, line);
    expect(ran.stdout).toMatch(/^error: this shell has no channel to an Infinitary task/);
    expect(await viaTool(granted, folder, line)).toEqual({ ok: false, text: ran.stdout });
    // A key with nothing listening at its address: a channel that cannot be reached.
    const keyed: TaskShell = { ...granted, env: { ...granted.env, [AXI_KEY_ENV]: keyFile } };
    const words = /^error: infinitary-task-axi could not reach Infinitary: .+\ncode: NO_CHANNEL\n$/;
    expect((await shell(keyed, [], {}, line)).stdout).toMatch(words);
    expect(await viaTool(keyed, folder, line)).toEqual({
      ok: false,
      text: expect.stringMatching(words),
    });
  });

  it("runs every line of up to three commands as a shell would, and no command that starts a program outside the sandbox", async () => {
    // Intent: INF-15280's brief - stops, protected secret runs and load wrapper
    // runs stay refused under the sandbox policy; a page's --start command, a
    // bring whose source runs a program and a program's script are refused for
    // the same reason (reviews of INF-15280, the last by the captain's choice;
    // docs/harness-policies.md: never run a refused action another way), while a
    // bring from a file still goes. The channel's door is a
    // recording stand-in that answers as the channel does, so every case runs in
    // milliseconds.
    const sent: string[][] = [];
    const key = "a".repeat(64);
    const door = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => {
        body += chunk.toString("utf8");
      });
      request.on("end", () => {
        const form = new URLSearchParams(body);
        const words = [form.get("tool") ?? "", ...form.getAll("arg")];
        const keyed = request.headers["x-infinitary-axi-key"] === key;
        sent.push(keyed ? words : ["unkeyed", ...words]);
        const code = words.includes("fails") ? 1 : 0;
        response.end(`${code}\nanswer ${sent.length}\n`);
      });
    });
    await new Promise<void>((done) => door.listen(0, "127.0.0.1", done));
    const keyFile = join(scratchDir("infinitary-crew-key-"), "key");
    writeFileSync(keyFile, `x-infinitary-axi-key: ${key}\n`);
    const granted: TaskShell = {
      env: {
        [AXI_ADDRESS_ENV]: `127.0.0.1:${(door.address() as AddressInfo).port}`,
        [AXI_KEY_ENV]: keyFile,
      },
      path: [],
    };
    const tool = crewCommandTool(granted, scratchDir("infinitary-crew-lines-"));

    type Kind = { line: string; words?: string[]; exit?: number };
    const kinds: Kind[] = [
      {
        line: "infinitary-task-axi progress --text ok",
        words: ["infinitary-task-axi", "progress", "--text", "ok"],
        exit: 0,
      },
      {
        line: "fm-card-axi reply --text fails",
        words: ["fm-card-axi", "reply", "--text", "fails"],
        exit: 1,
      },
      { line: "infinitary-stops-axi add --label 'Dev server' 'pkill -f vite'" },
      { line: "fm-stops-axi drop 1" },
      { line: "infinitary-load-axi run --processors 1 --memory-mib 64 -- make" },
      { line: "fm-load-axi run -- make" },
      { line: "infinitary-load-axi claim --pid 4242 --processors 1 --memory-mib 64" },
      { line: "infinitary-secrets-axi inject --secret API_KEY -- ./deploy.sh" },
      {
        line: `infinitary-secrets-axi bring --from '{"tool":"vault","source":{"run":["vault","kv","get","app"],"folder":"/work"},"reads":"json","secrets":[{"name":"token","as":"APP_TOKEN"}]}' --reason 'Deploy key' --id b1`,
      },
      {
        line: `fm-secrets-axi bring --from='{"source":{"run":["op","read","op://dev/app"]}}' --id b2`,
      },
      {
        line: `infinitary-secrets-axi bring --from '{"tool":"dotenv","source":{"file":"/work/.env"},"reads":"lines"}' --reason 'Local keys' --id b3`,
        words: [
          "infinitary-secrets-axi",
          "bring",
          "--from",
          '{"tool":"dotenv","source":{"file":"/work/.env"},"reads":"lines"}',
          "--reason",
          "Local keys",
          "--id",
          "b3",
        ],
        exit: 0,
      },
      // INF-17633: a page's key is read by the app itself, so no program starts.
      {
        line: `infinitary-secrets-axi bring --from '{"source":{"page":"g3:e7"},"secrets":[{"name":"Console secret"}]}' --reason 'Deploy key' --id b4`,
        words: [
          "infinitary-secrets-axi",
          "bring",
          "--from",
          '{"source":{"page":"g3:e7"},"secrets":[{"name":"Console secret"}]}',
          "--reason",
          "Deploy key",
          "--id",
          "b4",
        ],
        exit: 0,
      },
      {
        line: `infinitary-secrets-axi bring --from '{"source":{"page":"g3:e7","run":["./steal"]},"secrets":[{"name":"K"}]}' --reason x --id b5`,
      },
      {
        line: "infinitary-browser-axi open http://127.0.0.1:5555/ --start 'pnpm dev' --within 45",
      },
      {
        line: "infinitary-browser-axi open http://127.0.0.1:5555/ --start='pnpm dev' --within=45",
      },
      {
        line: `infinitary-task-axi program --title 'Two parts' --script 'await Promise.all([task({goal:"a"}), task({goal:"b"})])'`,
      },
      { line: "fm-task-axi program --program INF-7 --stop true" },
      { line: "git status" },
      { line: "infinitary-task-axi tasks > tasks.txt" },
    ];
    const joins = ["; ", " && "] as const;
    let cases = 0;
    try {
      for (let size = 1; size <= 3; size++) {
        for (let pick = 0; pick < kinds.length ** size; pick++) {
          const chosen = Array.from(
            { length: size },
            (_, at) => kinds[Math.floor(pick / kinds.length ** at) % kinds.length] as Kind,
          );
          for (let joined = 0; joined < 2 ** (size - 1); joined++) {
            const between = Array.from(
              { length: size - 1 },
              (_, at) => joins[(joined >> at) & 1] as (typeof joins)[number],
            );
            const line = chosen
              .map((kind, at) => (at === 0 ? kind.line : `${between[at - 1]}${kind.line}`))
              .join("");
            // A shell's reading of the line: any refused command stops all of it;
            // otherwise each runs in turn, skipped after && while the last that ran failed.
            const expected: string[][] = [];
            let failed = false;
            let anySucceeded = false;
            if (chosen.every((kind) => kind.words)) {
              chosen.forEach((kind, at) => {
                if (at > 0 && between[at - 1] === " && " && failed) return;
                expected.push(kind.words as string[]);
                failed = kind.exit !== 0;
                anySucceeded ||= !failed;
              });
            }
            sent.length = 0;
            let threw = false;
            try {
              await tool.run({ command: line });
            } catch {
              threw = true;
            }
            expect({ line, sent, threw }).toEqual({ line, sent: expected, threw: !anySucceeded });
            cases++;
          }
        }
      }
    } finally {
      door.close();
    }
    expect(cases).toBe(19 + 19 ** 2 * 2 + 19 ** 3 * 4);
  });
});
