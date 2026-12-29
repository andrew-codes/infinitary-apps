import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { scratchDir } from "./helpers/scratchDirs";

// Five times the slowest case's fastest run on the Linux check machine
// (1.1 s), rounded up (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });

// What a joined WSL computer keeps names the home, and this project's run
// artifacts are public: wsl.yml seals the evidence inside the distribution
// for a key whose private half stays where the run was requested.
const HOME_NAME = "home-name-that-must-not-show";

function run(script: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync("bash", [`scripts/${script}`, ...args], {
    encoding: "utf8",
    env: { ...hostEnv(), ...env },
  });
}

function makeKey(root: string) {
  const made = run("wsl-evidence.sh", ["key", join(root, "key")]);
  expect(made.status, made.stderr).toBe(0);
  return { line: made.stdout.trim(), private: join(root, "key", "evidence-key.pem") };
}

// The computer's evidence folder as `seal` meets it, sealed for `key`.
function seal(root: string, key: string) {
  const evidence = join(root, "infinitary-wsl");
  mkdirSync(join(evidence, "end"), { recursive: true });
  writeFileSync(join(evidence, "join.txt"), `Joined ${HOME_NAME} at 192.168.1.20\n`);
  writeFileSync(join(evidence, "end", "facts.txt"), "user namespaces: passes\n");
  const sealed = join(root, "sealed");
  const result = run("wsl-computer.sh", ["seal"], {
    INF_WSL_EVIDENCE: evidence,
    INF_WSL_SEALED: sealed,
    INF_WSL_KEY: key,
  });
  return { ...result, sealed };
}

it("opens what the computer sealed only with the key the request named", () => {
  const root = scratchDir("inf-wsl-evidence-");
  const key = makeKey(root);
  // One line of base64, so the request's input holds it whole.
  expect(key.line).toMatch(/^[A-Za-z0-9+/]+=*$/);

  const sealed = seal(root, key.line);
  expect(sealed.status, sealed.stdout + sealed.stderr).toBe(0);
  expect(sealed.stdout).not.toContain(HOME_NAME);
  expect(readdirSync(sealed.sealed).sort()).toEqual(["evidence.key", "evidence.tar.gz.enc"]);
  for (const file of readdirSync(sealed.sealed)) {
    expect(readFileSync(join(sealed.sealed, file)).includes(HOME_NAME)).toBe(false);
  }

  const out = join(root, "opened");
  const opened = run("wsl-evidence.sh", ["open", key.private, sealed.sealed, out]);
  expect(opened.status, opened.stderr).toBe(0);
  expect(readFileSync(join(out, "infinitary-wsl", "join.txt"), "utf8")).toContain(HOME_NAME);
  expect(readFileSync(join(out, "infinitary-wsl", "end", "facts.txt"), "utf8")).toBe(
    "user namespaces: passes\n",
  );

  const other = makeKey(scratchDir("inf-wsl-evidence-other-"));
  const refused = run("wsl-evidence.sh", [
    "open",
    other.private,
    sealed.sealed,
    join(root, "not-opened"),
  ]);
  expect(refused.status).not.toBe(0);
});

it("seals nothing for a key that is not a public key", () => {
  const root = scratchDir("inf-wsl-evidence-");
  const sealed = seal(root, Buffer.from("not a key").toString("base64"));
  expect(sealed.status).not.toBe(0);
  expect(sealed.stdout).toContain(
    "::error title=WSL computer::evidence_key is not an RSA public key",
  );
  expect(() => readdirSync(sealed.sealed)).toThrow();
});

it("keeps a key it already made", () => {
  const root = scratchDir("inf-wsl-evidence-");
  const first = makeKey(root);
  const before = readFileSync(first.private, "utf8");
  const again = run("wsl-evidence.sh", ["key", join(root, "key")]);
  expect(again.status).toBe(1);
  expect(again.stdout).toBe("");
  expect(readFileSync(first.private, "utf8")).toBe(before);
});
