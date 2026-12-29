import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect } from "@playwright/test";
import { decode } from "@toon-format/toon";
import { hostEnv } from "../../src/core/hostEnv";
import type { SecretGiveRequest } from "../../src/core/secrets/give";
import { SECRETS_COMMAND } from "../../src/core/secrets/requests";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import type { LaunchedApp } from "./launch";
import { readSavedData } from "./savedData";
import { savedText } from "./savedText";
import type { SecretsJourneyGlobal } from "./secretsHarness";

/**
 * What the journeys of handing a kept secret over share (docs/secrets.md,
 * "Handing a kept secret to a connection"): a home whose crewmate asks by the
 * task command, and the reads of how each give ended and where a value went.
 */

type Asker = { id: string; title: string };

/**
 * A data folder whose asking crewmate rests with a conversation to hear in:
 * the app drops its own notice to a task that has none, as no real asker does.
 */
export function homeWithAsker(task: Asker): string {
  const userDataDir = scratchDir("infinitary-secret-give-home-");
  const worktreeDir = join(userDataDir, "worktrees", task.id);
  mkdirSync(worktreeDir, { recursive: true });
  const db = openDatabase(userDataDir);
  try {
    seedTask(new TaskService({ db }), {
      ...task,
      status: "idle",
      worktreeDir,
      sessionFile: `${task.id}.jsonl`,
    });
  } finally {
    db.close();
  }
  return userDataDir;
}

/** Keeps a secret in the home and grants the asker its command, over the home's real task channel. */
export async function asker(
  { app, userDataDir }: Pick<LaunchedApp, "app" | "userDataDir">,
  task: Asker,
  secret: { label: string; value: string },
) {
  const { shell, ref } = await app.evaluate(
    (_electron, { task, secret }) =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
        if (!services.taskCommands) throw new Error("No task channel in the isolated app.");
        const { entries } = await services.secrets.put({
          label: secret.label,
          environment: "",
          value: secret.value,
          expectedVersion: 0,
          expectedRevision: null,
        });
        const ref = entries[0]?.ref;
        if (!ref) throw new Error("The secret was not kept.");
        if (!services.tasks.get(task.id))
          services.tasks.create({ ...task, prompt: task.title, repoId: null });
        const shell = services.taskCommands.grant("secret-give-proof", {
          secrets: services.secrets.commandFor({ task: task.id }),
        });
        return { shell, ref };
      }),
    { task, secret },
  );
  const [bin] = shell.path;
  if (!bin) throw new Error("The task channel supplied no command folder.");
  const said: string[] = [];
  const run = async (...args: string[]) => {
    // A refusal exits nonzero with its words on stdout, which execFile's own error leaves out.
    const { stdout } = await promisify(execFile)(join(bin, SECRETS_COMMAND), args, {
      env: { ...hostEnv(), ...shell.env, PATH: [...shell.path, hostEnv().PATH].join(":") },
      encoding: "utf8",
    }).catch((error: Error & { stdout?: string }) => {
      throw new Error(`${SECRETS_COMMAND} ${args[0]} refused: ${error.stdout || error.message}`);
    });
    said.push(stdout);
    return decode(stdout);
  };
  return {
    ref,
    run,
    give: (to: SecretGiveRequest["to"], reason: string, id: string) =>
      run("give", ref, "--to", JSON.stringify(to), "--reason", reason, "--id", id),
    ended: (id: string, state: string) =>
      expect
        .poll(async () => ((await run("status", id)) as { give?: { state: string } }).give?.state)
        .toBe(state),
    /** How many sealed values Secrets holds, a connection's hidden copy among them. */
    copies: () => savedText(join(userDataDir, "secrets", "values")).length,
    heard: (id: string) =>
      readSavedData(
        userDataDir,
        (db) =>
          db
            .prepare("SELECT payload FROM inbox WHERE recipient = ? AND payload LIKE ?")
            .all(task.id, `%secrets-give-ended%"give":"${id}"%`).length,
      ),
    /** No command answer and no saved file holds a value, sealed ones aside. */
    leaksNothing: (values: readonly string[]) => {
      const kept = [
        ...savedText(userDataDir),
        { file: "the command's answers", text: said.join("\n") },
      ];
      for (const { file, text } of kept)
        for (const value of values) {
          expect(text, file).not.toContain(value);
          expect(text, file).not.toContain(Buffer.from(value).toString("base64"));
        }
    },
  };
}
