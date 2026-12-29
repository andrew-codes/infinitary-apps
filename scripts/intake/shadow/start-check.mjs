/**
 * Checks, before any batch starts, that Claude Code starts on this machine with each role's own
 * settings (docs/outside-intake.md, "On GitHub"). It holds no sign-in, so it spends no
 * plan allowance: a Claude Code that starts answers that it has no credential.
 */

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { claudeEnv, noResultReason, prepareRun, ROLES, runClaude } from "./agent.mjs";

/** Null when Claude Code started and stopped only for want of a sign-in, else a fixed reason. */
export function startProblem({ stdout, stderr }) {
  let result;
  try {
    result = JSON.parse(stdout);
  } catch {
    return noResultReason(stderr);
  }
  return result?.api_error === "no_credential" ? null : "Claude Code started but did not stop for want of a sign-in";
}

async function main() {
  const { values } = parseArgs({ options: { claude: { type: "string" }, cwd: { type: "string" }, home: { type: "string" } } });
  if (!values.claude || !values.cwd || !values.home) {
    console.error("Usage: start-check.mjs --claude PATH --cwd DIR --home DIR");
    process.exit(2);
  }
  const cwd = resolve(values.cwd);
  mkdirSync(cwd, { recursive: true });
  const roles = Object.keys(ROLES);
  const problems = await Promise.all(
    roles.map(async (role) => {
      const home = resolve(values.home, role);
      const { CLAUDE_CODE_OAUTH_TOKEN: _none, ...env } = claudeEnv({ token: "none", home });
      return startProblem(await runClaude({ claude: values.claude, args: prepareRun(role, { cwd, home }), env, cwd, input: "Start check." }));
    }),
  );
  roles.forEach((role, i) => console.log(`${role}: ${problems[i] ?? "Claude Code starts"}.`));
  if (problems.some(Boolean)) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
