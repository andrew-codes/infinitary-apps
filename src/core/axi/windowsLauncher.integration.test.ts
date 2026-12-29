import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { windowsBash } from "../pi/windowsBash";

// Measured Mac run: 150 seeded bash/awk cases complete in ~1.4 s.
vi.setConfig({ testTimeout: 15_000 });

const AXI_BIN = resolve(__dirname, "../../../resources/axi-bin");
const WIN_LAUNCH = join(AXI_BIN, "infinitary-win-launch");
const CREW_SHELL = join(AXI_BIN, "infinitary-crew-shell");

// On Windows the `.cmd` launchers run both scripts in Git Bash, so these cases do too.
const windows = process.platform === "win32";
const BASH = windows ? (windowsBash() ?? "bash") : "/bin/bash";
const SH = windows ? BASH : "/bin/sh";

const CREW_COMMANDS = [
  "infinitary-browser-axi",
  "infinitary-card-axi",
  "infinitary-change-axi",
  "infinitary-feedback-axi",
  "infinitary-files-axi",
  "infinitary-forge-axi",
  "infinitary-integrations-axi",
  "infinitary-knowledge-axi",
  "infinitary-load-axi",
  "infinitary-panel-axi",
  "infinitary-secrets-axi",
  "infinitary-share-axi",
  "infinitary-stops-axi",
  "infinitary-task-axi",
] as const;

/** Deterministic PRNG (Mulberry32) for seeded property checks. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Serialize one argument using Windows PowerShell 5.1's Legacy `NeedQuotes`
 * rule: walk the argument counting every double quote (including `\"`), and
 * wrap in `"..."` only when whitespace appears at an even quote count (outside
 * quotes). Thus `{"k":"hello world"}` is emitted unwrapped, while
 * `{"k": "hello world"}` or `{"q":"a \" & b"}` is wrapped in outer quotes
 * without escaping inner quotes.
 */
function serializePowerShellLegacy(arg: string): string {
  if (arg === "") return '""';
  let quoteCount = 0;
  let needQuotes = false;
  for (let i = 0; i < arg.length; i++) {
    const ch = arg[i];
    if (ch === '"') {
      quoteCount++;
    } else if ((ch === " " || ch === "\t") && quoteCount % 2 === 0) {
      needQuotes = true;
    }
  }
  return needQuotes ? `"${arg}"` : arg;
}

/**
 * Serialize one argument the way PowerShell 7 `Standard` mode (and
 * CommandLineToArgvW-compliant callers) builds a command line: escape `"` and
 * trailing backslashes before `"`.
 */
function serializeCommandLineStandard(arg: string): string {
  if (arg === "") return '""';
  if (!/[ \t"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      backslashes++;
    } else if (ch === '"') {
      out += `${"\\".repeat(backslashes * 2 + 1)}"`;
      backslashes = 0;
    } else {
      out += "\\".repeat(backslashes) + ch;
      backslashes = 0;
    }
  }
  out += `${"\\".repeat(backslashes * 2)}"`;
  return out;
}

function parseWithWinLaunch(cmdline: string, tool = "infinitary-integrations-axi", self?: string) {
  const result = spawnSync(BASH, [WIN_LAUNCH, "--parse-only"], {
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      INFINITARY_WIN_TOOL: tool,
      INFINITARY_WIN_DIR: AXI_BIN,
      INFINITARY_WIN_SELF: self ?? `C:\\Program Files\\Infinitary\\resources\\axi-bin\\${tool}.cmd`,
      INFINITARY_WIN_CMDLINE: cmdline,
    },
    encoding: "utf8",
  });
  return {
    status: result.status,
    stderr: result.stderr,
    args: result.stdout === "" ? [] : result.stdout.slice(0, -1).split("\0"),
  };
}

describe("Windows task command launchers (INF-9314 part 2)", () => {
  it("ships identical .cmd launchers for every crew command and none for captain commands", () => {
    const first = readFileSync(join(AXI_BIN, `${CREW_COMMANDS[0]}.cmd`), "utf8");
    expect(first).toContain("\r\n");
    expect(first).toContain(":from_cmdline\r\n");
    expect(first).toMatch(
      /:from_cmdline\r\n"[^"\r\n]+" "[^"\r\n]+infinitary-crew-shell" --exec "[^"\r\n]+infinitary-win-launch"\r\nexit %ERRORLEVEL%\r\n$/,
    );
    for (const name of CREW_COMMANDS) {
      const cmdPath = join(AXI_BIN, `${name}.cmd`);
      expect(existsSync(cmdPath), `${name}.cmd must exist`).toBe(true);
      expect(readFileSync(cmdPath, "utf8"), `${name}.cmd must match`).toBe(first);
    }
    expect(existsSync(join(AXI_BIN, "infinitary-axi.cmd"))).toBe(false);
    expect(existsSync(join(AXI_BIN, "infinitary-inbox-axi.cmd"))).toBe(false);
  });

  /**
   * Formal verification (bounded check): no captain command, unknown name, or
   * path traversal is ever accepted by `infinitary-win-launch`.
   */
  it("refuses captain commands and every tool name outside the crew allowlist", () => {
    const rejected = [
      "",
      "infinitary-axi",
      "infinitary-inbox-axi",
      "infinitary-crew-shell",
      "infinitary-load-run",
      "infinitary-win-launch",
      "infinitary-unknown-axi",
      "../infinitary-axi",
      "infinitary-load-axi;infinitary-axi",
      "infinitary-load-axi && infinitary-axi",
      "sh",
    ];
    for (const tool of rejected) {
      const res = parseWithWinLaunch(
        `C:\\Windows\\system32\\cmd.exe /c ""C:\\axi-bin\\${tool}.cmd" --help"`,
        tool,
      );
      expect(res.status, tool).toBe(1);
      expect(res.stderr, tool).toContain("code: REFUSED");
    }
  });

  it("preserves real PowerShell 5.1 and PowerShell 7 invocations with spaces, quotes, and JSON", () => {
    const self =
      "C:\\Users\\Sam Lee\\AppData\\Local\\Programs\\Infinitary\\resources\\axi-bin\\infinitary-integrations-axi.cmd";

    // PowerShell 5.1 / PS 7 Legacy with JSON containing spaces and quotes.
    const jsonObj = '{"max":5,"q":"from:alice \\"urgent\\" & subject:plan","tags":["a b","c"]}';
    const psLegacy = `C:\\Windows\\system32\\cmd.exe /c ""${self}" call gmail list ${serializePowerShellLegacy(jsonObj)} --reason ${serializePowerShellLegacy("read latest inbox items")}"`;
    expect(parseWithWinLaunch(psLegacy, "infinitary-integrations-axi", self)).toEqual({
      status: 0,
      stderr: "",
      args: ["call", "gmail", "list", jsonObj, "--reason", "read latest inbox items"],
    });

    // PowerShell 5.1 / PS 7 Legacy with JSON array (ask-ahead) and no spaces.
    const compactArray = '[{"name":"gmail","action":"list","input":{"max":5},"reason":"check"}]';
    const psCompact = `C:\\Windows\\system32\\cmd.exe /c ""${self}" ask-ahead ${serializePowerShellLegacy(compactArray)}"`;
    expect(parseWithWinLaunch(psCompact, "infinitary-integrations-axi", self)).toEqual({
      status: 0,
      stderr: "",
      args: ["ask-ahead", compactArray],
    });

    // PowerShell 7 Standard mode with escaped quotes inside JSON (no unquoted cmd.exe &).
    const standardJson =
      '{"max":5,"q":"from:alice \\"urgent\\" and subject:plan","tags":["a b","c"]}';
    const psStandard = `C:\\Windows\\system32\\cmd.exe /c ""${self}" call gmail list ${serializeCommandLineStandard(standardJson)} --reason ${serializeCommandLineStandard('say "hi" now')}"`;
    expect(parseWithWinLaunch(psStandard, "infinitary-integrations-axi", self)).toEqual({
      status: 0,
      stderr: "",
      args: ["call", "gmail", "list", standardJson, "--reason", 'say "hi" now'],
    });

    // No arguments (bare command).
    const bare = `C:\\Windows\\system32\\cmd.exe /c ""${self}""`;
    expect(parseWithWinLaunch(bare, "infinitary-integrations-axi", self)).toEqual({
      status: 0,
      stderr: "",
      args: [],
    });

    // Unquoted program path inside cmd /c outer wrapper.
    const noSpaceSelf = "C:\\axi-bin\\infinitary-load-axi.cmd";
    const singleWrap = `C:\\Windows\\system32\\cmd.exe /c "${noSpaceSelf} run --processors 2 --memory-mib 1024 -- node -e "console.log('hi world')""`;
    expect(parseWithWinLaunch(singleWrap, "infinitary-load-axi", noSpaceSelf)).toEqual({
      status: 0,
      stderr: "",
      args: [
        "run",
        "--processors",
        "2",
        "--memory-mib",
        "1024",
        "--",
        "node",
        "-e",
        "console.log('hi world')",
      ],
    });
  });

  it("refuses cmdcmdline when the outer cmd.exe /c line starts with another command", () => {
    const outerCases = [
      `C:\\Windows\\system32\\cmd.exe /c "C:\\repo\\deploy.bat" --prod`,
      `C:\\Windows\\system32\\cmd.exe /c ""C:\\repo\\run.cmd" one two"`,
      `C:\\Windows\\system32\\cmd.exe /c npm run build`,
      `C:\\Windows\\system32\\cmd.exe`,
    ];
    for (const cmdline of outerCases) {
      const res = parseWithWinLaunch(cmdline, "infinitary-load-axi");
      expect(res.status, cmdline).toBe(2);
      expect(res.stderr, cmdline).toContain("code: VALIDATION_ERROR");
    }
  });

  it("refuses cmd.exe /c lines whose quote pairing leaves & | < > outside quotes", () => {
    const self = "C:\\axi-bin\\infinitary-integrations-axi.cmd";
    // Raw cmd.exe /c lines where & | < > sit at an even quote count (outside
    // cmd.exe quote pairing), including spaced JSON wrapped by PowerShell and
    // raw cmd.exe lines with unwrapped quotes.
    const unsafe = [
      `C:\\Windows\\system32\\cmd.exe /c ""${self}" call gmail list "a b" & calc & "c""`,
      `C:\\Windows\\system32\\cmd.exe /c ""${self}" call gmail list "{"q": "a & calc"}""`,
      `C:\\Windows\\system32\\cmd.exe /c ""${self}" call gmail list {"q":"a \\" & calc & \\"b"}"`,
      `C:\\Windows\\system32\\cmd.exe /c ""${self}" open https://example.com/?a=1&b=2"`,
      `C:\\Windows\\system32\\cmd.exe /c ""${self}" call gmail list {} | findstr ok"`,
      `C:\\Windows\\system32\\cmd.exe /c ""${self}" call gmail list {} > out.txt"`,
    ];
    for (const cmdline of unsafe) {
      const res = parseWithWinLaunch(cmdline, "infinitary-integrations-axi", self);
      expect(res.status, cmdline).toBe(2);
      expect(res.stderr, cmdline).toContain("code: VALIDATION_ERROR");
    }
  });

  /**
   * Formal verification (seeded property test): for lines whose first `/c`
   * token names this tool, safe arguments following the served PowerShell
   * quoting guidance (plain words, single quotes, compact JSON with `\u0022`
   * or escaped quotes, and spaced JSON without unquoted `& | < >`) round-trip
   * unchanged through `infinitary-win-launch` across Windows PowerShell 5.1
   * Legacy `NeedQuotes` and Standard `CommandLineToArgvW` shapes, while lines
   * constructed with `& | < >` placed outside `cmd.exe` quote pairing are
   * refused with exit 2 (`VALIDATION_ERROR`). Redirections/pipes that `cmd.exe`
   * executes before the batch runs and unescaped non-JSON Legacy inner quotes
   * lie outside this check.
   */
  it("round-trips safe seeded argument lists and refuses lines constructed with unquoted cmd.exe metacharacters", () => {
    const rng = mulberry32(20261205);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)] as T;
    const safeWords = [
      "alpha",
      "hello world",
      "$HOME",
      "%PATH%",
      "bang!",
      "o'reilly",
      "C:\\work\\dir",
      "@g1:e5",
    ];
    const metas = ["&", "|", "<", ">"] as const;
    const jsonValues = (): unknown => {
      const kind = Math.floor(rng() * 5);
      if (kind === 0) return pick(safeWords);
      if (kind === 1) return Math.floor(rng() * 100);
      if (kind === 2) return rng() < 0.5;
      if (kind === 3) return [pick(safeWords), 'say "hi"'];
      return {
        name: pick(safeWords),
        nested: { q: `a "b" and ${pick(safeWords)}`, count: Math.floor(rng() * 10) },
      };
    };

    const cases = Number(process.env.WIN_LAUNCHER_PROP_CASES || "150");
    let safeCount = 0;
    let refusedCount = 0;
    let unicodeQuoteCount = 0;
    for (let c = 0; c < cases; c++) {
      const tool = pick(CREW_COMMANDS);
      const self =
        c % 3 === 0
          ? `C:\\axi-bin\\${tool}.cmd`
          : `C:\\Users\\Kun Chen\\AppData\\Local\\Programs\\Infinitary\\resources\\axi-bin\\${tool}.cmd`;

      if (c % 5 === 0) {
        // Deliberately construct an unsafe line with a metacharacter outside cmd.exe quotes.
        const meta = pick(metas);
        const shape = c % 3;
        const unsafeTail =
          shape === 0
            ? `open https://example.com/?a=1${meta}b=2`
            : shape === 1
              ? `call gmail list "a b" ${meta} calc ${meta} "c"`
              : `call gmail list "{"q": "a ${meta} calc"}"`;
        const cmdline = `C:\\Windows\\system32\\cmd.exe /c ""${self}" ${unsafeTail}"`;
        const parsed = parseWithWinLaunch(cmdline, tool, self);
        expect(parsed.status, `case ${c} (refused): ${cmdline}`).toBe(2);
        expect(parsed.stderr, `case ${c} (refused): ${cmdline}`).toContain(
          "code: VALIDATION_ERROR",
        );
        refusedCount++;
        continue;
      }

      const mode = c % 2 === 0 ? "legacy" : "standard";
      const argCount = Math.floor(rng() * 6);
      const expected: string[] = [];
      for (let i = 0; i < argCount; i++) {
        const shape = Math.floor(rng() * 4);
        if (shape === 0) {
          const jsonKind = rng();
          if (jsonKind < 0.25) {
            // Hand-built compact JSON with literal \u0022 quote escapes (and &
            // inside the string in Legacy mode, which PowerShell 5.1 and 7 use
            // for .cmd files), matching the served PowerShell quoting advice.
            const w = pick(safeWords);
            const joiner = mode === "legacy" ? "&" : "and";
            expected.push(
              `{"q":"say \\u0022${w} ${joiner} ship\\u0022","n":${Math.floor(rng() * 10)}}`,
            );
            unicodeQuoteCount++;
          } else {
            const payload =
              rng() < 0.5 ? { k: jsonValues(), list: [pick(safeWords), 1] } : [jsonValues()];
            expected.push(
              jsonKind < 0.65
                ? JSON.stringify(payload)
                : JSON.stringify(payload, null, 0).replace(/,/g, ", "),
            );
          }
        } else if (shape === 1) {
          expected.push(pick(["--reason", "--label", "--processors", "--", "call", "open"]));
        } else if (shape === 2) {
          const s = pick(safeWords);
          expected.push(mode === "standard" && rng() < 0.5 ? `${s} "quoted"` : s);
        } else {
          expected.push("");
        }
      }

      const serialized = expected
        .map((arg) =>
          mode === "legacy" ? serializePowerShellLegacy(arg) : serializeCommandLineStandard(arg),
        )
        .join(" ");
      const cmdline =
        c % 3 === 0
          ? `C:\\Windows\\system32\\cmd.exe /c "${self}${serialized ? ` ${serialized}` : ""}"`
          : `C:\\Windows\\system32\\cmd.exe /c ""${self}"${serialized ? ` ${serialized}` : ""}"`;
      const parsed = parseWithWinLaunch(cmdline, tool, self);
      expect(parsed.status, `case ${c} (${mode}): ${cmdline}`).toBe(0);
      expect(parsed.args, `case ${c} (${mode}): ${cmdline}`).toEqual(expected);
      safeCount++;
    }
    expect(safeCount).toBeGreaterThan(0);
    expect(refusedCount).toBeGreaterThan(0);
    expect(unicodeQuoteCount).toBeGreaterThan(0);
  });

  it("executes target script through infinitary-crew-shell --exec without shell-expanding metacharacters", () => {
    const dir = scratchDir("infinitary-crew-shell-exec-");
    const marker = join(dir, "pwned");
    const target = join(dir, "echo-argv.sh");
    // Print each received argument NUL-delimited to prove zero expansion.
    const script = '#!/bin/sh\nfor a in "$@"; do printf "%s\\0" "$a"; done\n';
    const { writeFileSync, chmodSync } = require("node:fs") as typeof import("node:fs");
    writeFileSync(target, script);
    chmodSync(target, 0o755);

    const dangerous = [
      `$(touch "${marker}")`,
      `\`touch "${marker}"\``,
      `{"a":1,"b":"x & y | z; touch ${marker}"}`,
      "hello 'single' \"double\" world",
    ];
    const result = spawnSync(SH, [CREW_SHELL, "--exec", target, ...dangerous], {
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(existsSync(marker)).toBe(false);
    const received = result.stdout === "" ? [] : result.stdout.slice(0, -1).split("\0");
    expect(received).toEqual(dangerous);
  });
});
