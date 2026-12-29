import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  envOf,
  loadYamlFile,
  outputsOf,
  root,
  signedChannel,
  signingOutputs,
  type ChannelWorkflow as Workflow,
} from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

/** The signing job's steps from the app's notarization to its ticket (release.yml). */
describe("the signed app's notarization beside its checks", () => {
  const release = loadYamlFile(".github/workflows/release.yml") as Workflow;
  const verify = loadYamlFile(".github/workflows/verify.yml") as Workflow;
  const { jobOf, signingSteps } = signedChannel(release, verify);

  // INF-17887's plan: "the signed app's verify, launch, data-folder and
  // run-work checks run beside the app's notarization, before stapling; any
  // failure fails the job". The checks' scripts and Apple's tools are
  // stand-ins, behind the workflow's own scripts/notarize.ts; Apple's
  // stand-in accepts nothing until the last check has run, so steps that
  // waited for each other would never end.
  // Formal verification, a bounded check: each of the four checks and the
  // submission passing or failing, all 32 ways, and the submission killed.
  it("attaches the app's ticket only once its four checks passed beside Apple's acceptance", () => {
    const resolve = { version: "0.6.1-alpha.30", ...signingOutputs("9T2J7MNUP9") };
    const env = envOf(jobOf(release, "release"), { needs: { resolve: { outputs: resolve } } });
    const checks = {
      "signed-app": "verify-app.sh",
      launch: "check-app-launch.sh",
      "data-folder": "check-user-data-dir.sh",
      "work-mode": "check-helper.sh",
    };
    const submission = "7cb8517c-e1ac-435c-a45c-f3c87fa03fa2";
    const ids = signingSteps.map(({ id }) => id);
    const stage = signingSteps.slice(ids.indexOf("notary-start"), ids.indexOf("zip-build"));
    expect(stage.map(({ id }) => id)).toEqual([
      "notary-start",
      ...Object.keys(checks),
      "notary-wait",
      "notarize",
    ]);
    // A failed step ends the job there: none of them runs after a failure, or excuses its own.
    for (const each of stage)
      expect([each.if, (each as Record<string, unknown>)["continue-on-error"]]).toEqual([
        undefined,
        undefined,
      ]);
    const sign = (failing: string[], killed = false) => {
      const temp = scratchDir("infinitary-notary-");
      const work = join(temp, "source");
      const bin = join(temp, "bin");
      const log = join(temp, "log");
      const checked = join(temp, "last-check-ran");
      for (const folder of [bin, join(work, "scripts"), join(work, ".release-tooling/scripts")])
        mkdirSync(folder, { recursive: true });
      cpSync(join(root, "scripts/notarize.ts"), join(work, ".release-tooling/scripts/notarize.ts"));
      writeFileSync(log, "");
      const status = (id: string) => (failing.includes(id) ? 1 : 0);
      const tools: Record<string, string> = {
        [join(bin, "ditto")]: 'for last; do :; done; echo archive > "$last"',
        [join(bin, "xcrun")]: [
          'case "$1 $2" in',
          `  "notarytool submit") while [[ ! -e "${checked}" ]]; do sleep 0.05; done`,
          `    printf 'Submission ID received\\n  id: ${submission}\\n' ;;`,
          `  "notarytool info") printf '{"id":"${submission}","status":"${
            failing.includes("apple") ? "Invalid" : "Accepted"
          }"}\\n' ;;`,
          `  stapler*) echo "$2" >> "${log}" ;;`,
          "esac",
        ].join("\n"),
      };
      for (const [id, script] of Object.entries(checks))
        tools[join(work, "scripts", script)] = [
          `echo ${id} >> "${log}"`,
          ...(id === "work-mode" ? [`touch "${checked}"`] : []),
          `exit ${status(id)}`,
        ].join("\n");
      for (const [path, body] of Object.entries(tools))
        writeFileSync(path, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
      const outputs: Record<string, { outputs: Record<string, string> }> = {
        "asc-key": { outputs: { key_path: join(temp, "AuthKey.p8") } },
      };
      let ended = { status: 0 as number | null, stderr: "" };
      for (const each of stage) {
        const output = join(temp, `${each.id}-output`);
        writeFileSync(output, "");
        ended = spawnSync("bash", ["--noprofile", "--norc", "-e", "-c", each.run ?? ""], {
          cwd: work,
          encoding: "utf8",
          timeout: 8_000,
          env: {
            PATH: `${bin}:${process.env.PATH}`,
            ...release.env,
            ...env,
            ...envOf(each, {
              steps: outputs,
              secrets: { APP_STORE_CONNECT_KEY_ID: "KEY", APP_STORE_CONNECT_ISSUER_ID: "ISSUER" },
              needs: { resolve: { outputs: resolve } },
            }),
            RUNNER_TEMP: temp,
            GITHUB_OUTPUT: output,
          },
        });
        if (ended.status !== 0) break;
        outputs[each.id ?? ""] = { outputs: outputsOf(output) };
        const pid = Number(outputs["notary-start"]?.outputs.pid);
        // The start returns before its background process has opened the log
        // the wait step prints: killed earlier, the job would stop on the missing log.
        if (killed && each.id === "notary-start") {
          const kill = 'until [[ -e "$1" ]]; do sleep 0.02; done; kill -KILL "$2"';
          const opened = join(temp, "notary/log");
          const sent = spawnSync("bash", ["-c", kill, "kill", opened, `${pid}`], {
            timeout: 8_000,
          });
          expect(sent.status, "the background submission opened its log").toBe(0);
        }
      }
      // Lets a submission still waiting end, as the runner ends it with the job,
      // and waits for it: a program that outlives its test fails the run. Killing
      // the background shell leaves its submission running, so its programs are
      // found by the folder their commands name.
      writeFileSync(checked, "");
      const running = 'kill -0 "$PID" 2>/dev/null || pgrep -f "$UNDER" >/dev/null';
      const over = spawnSync("bash", ["-c", `while ${running}; do sleep 0.02; done`], {
        timeout: 8_000,
        env: {
          PATH: process.env.PATH,
          PID: outputs["notary-start"]?.outputs.pid,
          UNDER: temp,
        },
      });
      expect(over.status, "the background submission ended").toBe(0);
      return { ...ended, ran: readFileSync(log, "utf8").trim().split("\n") };
    };
    const all = [...Object.keys(checks), "apple"];
    for (let set = 0; set < 2 ** all.length; set++) {
      const failing = all.filter((_, at) => set & (1 << at));
      const { status, stderr, ran } = sign(failing);
      const label = `failing: ${failing.join(", ") || "none"}\n${stderr}`;
      const first = Object.keys(checks).findIndex((id) => failing.includes(id));
      const reached = first < 0 ? Object.keys(checks) : Object.keys(checks).slice(0, first + 1);
      expect(ran, label).toEqual([...reached, ...(failing.length ? [] : ["staple", "validate"])]);
      expect(status === 0, label).toBe(failing.length === 0);
    }
    const killed = sign([], true);
    expect(killed.status).toBe(1);
    expect(killed.stderr).toContain("The app's notarization ended with status unknown");
    expect(killed.ran).toEqual(Object.keys(checks));
  }, 120_000);
});
