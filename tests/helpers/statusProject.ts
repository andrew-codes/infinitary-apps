import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { root } from "./releaseWorkflows";
import { scratchDir } from "./scratchDirs";

/**
 * A scratch project that runs one of the branch check's kept-proof scripts
 * (scripts/journey-status.ts, scripts/linux-package-status.ts,
 * scripts/job-order-status.ts) with real git, against a GitHub on this
 * computer.
 */

type Posted = {
  sha: string;
  state: string;
  description: string;
  context: string;
  target_url?: string;
};

/** Which run the GitHub holds: a passing request at `proved` whose status `context` reads success. */
export type Proof = { context: string; proved?: string; workflow: string };
/** A GitHub that answers each read by its address alone; undefined is GitHub's 404. */
export type Answers = { answer: (url: string) => unknown };

function github(proof: Proof | Answers) {
  const posted: Posted[] = [];
  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const url = request.url ?? "";
      if ("answer" in proof) {
        const answer = proof.answer(url);
        response.statusCode = answer === undefined ? 404 : 200;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(answer ?? { message: "Not Found" }));
        return;
      }
      const { context, proved, workflow } = proof;
      let answer: unknown = {};
      if (request.method === "POST")
        posted.push({ sha: url.split("/").pop() ?? "", ...JSON.parse(body) });
      else if (url.includes(`/actions/workflows/${workflow}/runs`))
        answer = {
          workflow_runs: proved
            ? [
                {
                  id: 7,
                  head_sha: proved,
                  conclusion: "success",
                  html_url: "https://github.test/runs/7",
                },
              ]
            : [],
        };
      else if (url.startsWith(`/repos/meter/app/commits/${proved}/status`))
        answer = {
          statuses: [{ context, state: "success", target_url: "https://github.test/runs/7" }],
        };
      else answer = { statuses: [] };
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(answer));
    });
  });
  return { server, posted };
}

/** A git repository on main holding `scripts` from this project and `files`. */
export function statusProject(scripts: readonly string[], files: Record<string, string>) {
  const dir = scratchDir("branch-status-");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@test",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@test",
      },
    }).trim();
  const write = (changed: Record<string, string>) => {
    for (const [file, text] of Object.entries(changed)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    git("add", "-A");
    git("commit", "-q", "-m", Object.keys(changed).join(" "));
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  for (const script of scripts) {
    mkdirSync(join(dir, "scripts"), { recursive: true });
    copyFileSync(join(root, "scripts", script), join(dir, "scripts", script));
  }
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  write({ ".gitignore": "node_modules\n", ...files });
  return { dir, git, write };
}

/** Run `scripts/<script>` at the project's checked-out version, as a workflow step does. */
export async function statusStep(
  at: ReturnType<typeof statusProject>,
  script: string,
  args: string[],
  proof: Proof | Answers,
  env: Record<string, string> = {},
) {
  const { server, posted } = github(proof);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as AddressInfo).port;
  const outputs = join(scratchDir("branch-status-outputs-"), "outputs");
  writeFileSync(outputs, "");
  const code = await new Promise<number | null>((done) => {
    const child = spawn(process.execPath, [`scripts/${script}`, ...args], {
      cwd: at.dir,
      stdio: "ignore",
      env: {
        ...process.env,
        GITHUB_TOKEN: "token",
        GITHUB_REPOSITORY: "meter/app",
        GITHUB_API_URL: `http://127.0.0.1:${port}`,
        GITHUB_REF_NAME: at.git("rev-parse", "--abbrev-ref", "HEAD"),
        GITHUB_OUTPUT: outputs,
        ...env,
      },
    });
    child.on("exit", done);
  });
  server.close();
  return { code, posted, outputs: readFileSync(outputs, "utf8") };
}
