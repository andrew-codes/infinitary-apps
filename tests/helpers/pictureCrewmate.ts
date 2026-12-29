import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { generateImage } from "../../src/core/image/imageService";
import { crewmateSessionSpec } from "../../src/core/orchestrator/crewSession";
import { appPathsFor, crewmateEvidenceDir } from "../../src/core/paths";
import { createPiSessionFactory } from "../../src/core/pi/session";
import type { ModelRuntime } from "../../src/core/pi/types";
import { LOCAL_MACHINE_ID, type SessionEvent } from "../../src/core/session/session";
import { crewmateToolDelegate } from "./crewmateToolDelegate";
import { scratchDir } from "./scratchDirs";

export const CODEX = { provider: "openai-codex", id: "gpt-6.1-sol" };

type Booked = { taskId: string; accountId: string; usage: unknown };

/**
 * A crewmate's real Pi session with `generate_image` bound as the crew binds
 * it: every call makes its picture on the given accounts, the first the
 * crewmate's own. `resume` opens a saved session's file again.
 */
export async function pictureCrewmate(
  runtime: ModelRuntime,
  { accounts = ["acct-codex"], resume }: { accounts?: string[]; resume?: string } = {},
) {
  const root = scratchDir("codex-image-crewmate-");
  const paths = appPathsFor(root);
  const cwd = join(root, "worktrees", "task-1");
  mkdirSync(cwd, { recursive: true });
  const factory = createPiSessionFactory({ agentDir: join(root, "pi") });
  const booked: Booked[] = [];
  const bound: string[] = [];
  const evidenceDir = crewmateEvidenceDir(paths, "task-1");
  const spec = crewmateSessionSpec(
    paths,
    {
      ...crewmateToolDelegate(),
      machineId: LOCAL_MACHINE_ID,
      taskId: "task-1",
      cwd,
      evidenceDir,
      model: CODEX,
      images: true,
      ...(resume ? { resumeToken: resume } : {}),
      onGenerateImage: (input, signal) =>
        generateImage(
          {
            choice: () => ({}),
            accounts: () =>
              accounts.map((id) => ({
                id,
                row: "codex" as const,
                enabled: true,
                plan: "plus",
                spent: false,
                onCredits: false,
              })),
            bind: async (account) => {
              bound.push(account.id);
              return { backend: "pi", accountId: account.id, runtime };
            },
            open: factory.open,
            model: () => CODEX,
            recordUsage: ({ taskId, accountId, usage }) =>
              booked.push({ taskId, accountId, usage }),
          },
          {
            taskId: "task-1",
            cwd,
            roots: [cwd, join(evidenceDir, "..")],
            own: accounts[0],
          },
          input,
          signal,
        ),
    },
    { backend: "pi", accountId: accounts[0], runtime },
  );
  const session = await factory.open(spec);
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  const close = async () => {
    session.dispose();
    await session.closed();
  };
  return { spec, session, events, cwd, booked, bound, close };
}
