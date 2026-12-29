import type { Computer } from "@core/computers/computers";
import type { AccountView } from "@shared/accounts";
import type { ComputerSignIns } from "@shared/signIns";
import { expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { playsClip } from "../../../tests/helpers/grokVideoWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { signInsNowOf } from "../computers/deviceComputer";
import { LOCAL_MACHINE_ID, type SessionBinding } from "../session/session";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { crewImages } from "./crewImages";
import type { CrewmateSpec } from "./crewSession";
import { crewVideos } from "./crewVideos";
import { openHomeCrewTools } from "./homeCrewTools";

/**
 * Use on for the crew's pictures and videos (docs/subscriptions-tab.md, "Use on"), through the
 * home's own wiring: an account that leaves a task's project out is neither offered to that
 * task's crewmate nor sent its prompt, here and on a computer that runs work, while its own
 * projects keep it.
 */

const MINI = "device-mini";
const PROJECTS: Record<string, string> = { "task-acme": "acme", "task-site": "site" };

function signedIn(providerId: "openai-codex" | "xai", useOn?: string[]): ComputerSignIns {
  const account: AccountView = {
    id: "acct",
    providerId,
    kind: "subscription_oauth",
    label: "personal",
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    ...(useOn ? { useOn } : {}),
  };
  return { providers: [], accounts: [account], quota: null };
}

function home(signIns: ComputerSignIns) {
  const bound: string[] = [];
  const selectors = computerSelectors(() => signIns, {
    home: () => ({ accounts: signIns.accounts, quota: null, served: [] }),
    projectOf: (taskId) => PROJECTS[taskId] ?? null,
  });
  const paths = { userData: scratchDir("home-crew-tools-") };
  const tools = openHomeCrewTools({
    host: { app: { packaged: true }, mediaProbe: playsClip } as never,
    paths,
    standIns: { joinsFromAnotherMac: false },
    integrationKeys: { registerBroker: () => {} } as never,
    settings: new SettingsStore(openInMemoryDatabase()),
    vault: { list: () => [] },
    sessionFactories: {} as never,
    crewBinder: {
      // A request that reaches an account stops here, before anything leaves.
      bindAccount: async (accountId: string) => {
        bound.push(accountId);
        throw new Error("the stand-in binds no account");
      },
    } as never,
    homeRouting: { selectors, routableModels: () => [] } as never,
    quota: { latestModels: () => undefined },
    placed: {} as never,
    deviceSignIns: { deviceIds: () => [MINI] },
    recordUsage: () => {},
  });
  tools.attachComputers((machineId) => ({
    id: machineId === MINI ? MINI : null,
    signIns: { now: () => signInsNowOf(signIns, Date.now()) } as Computer["signIns"],
  }));
  const options = { ...tools, machines: { listsChange: () => true } as never };
  const spec = (taskId: string, machineId: string) =>
    ({
      taskId,
      machineId,
      cwd: paths.userData,
      model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    }) as CrewmateSpec;
  const binding = { backend: "claude" } as unknown as SessionBinding;
  return {
    bound,
    images: (taskId: string, machineId: string) =>
      crewImages(options, taskId, spec(taskId, machineId), binding),
    videos: (taskId: string, machineId: string) =>
      crewVideos(options, taskId, spec(taskId, machineId), binding),
    tools,
    cwd: paths.userData,
  };
}

it.each([
  ["here", LOCAL_MACHINE_ID],
  ["on a computer that runs work", MINI],
])(
  "offers pictures and videos %s only to the projects an account's Use on takes",
  (_where, machine) => {
    const codex = home(signedIn("openai-codex", ["acme"]));
    expect(codex.images("task-acme", machine)).toMatchObject({ images: true });
    expect(codex.images("task-site", machine)).toEqual({});
    const grok = home(signedIn("xai", ["acme"]));
    expect(grok.images("task-acme", machine)).toMatchObject({ images: true });
    expect(grok.images("task-site", machine)).toEqual({});
    expect(grok.videos("task-acme", machine)).toMatchObject({ videos: true });
    expect(grok.videos("task-site", machine)).toEqual({});
    // The default, All projects, serves every project.
    const open = home(signedIn("xai"));
    expect(open.images("task-site", machine)).toMatchObject({ images: true });
    expect(open.videos("task-site", machine)).toMatchObject({ videos: true });
  },
);

// A conversation opened before Use on changed still holds the tool.
it("sends no request from a project left out after its crewmate got the tool", async () => {
  const codex = home(signedIn("openai-codex", ["acme"]));
  const picture = (taskId: string) =>
    codex.tools.images.generate(
      { taskId, cwd: codex.cwd, roots: [codex.cwd] },
      { prompt: "A fox", path: "fox.png" },
    );
  expect((await picture("task-site")).text).toBe(
    "generate_image made nothing: Use on in Settings > Intelligence leaves this project out of every Codex account here.",
  );
  expect(codex.bound).toEqual([]);

  const grok = home(signedIn("xai", ["acme"]));
  const video = (taskId: string) =>
    grok.tools.videos.generate(
      { taskId, cwd: grok.cwd, roots: [grok.cwd] },
      { prompt: "Waves on a dark beach", path: "waves.mp4" },
    );
  expect((await video("task-site")).text).toBe(
    "generate_video made nothing: Use on in Settings > Intelligence leaves this project out of every Grok subscription here.",
  );
  expect(grok.bound).toEqual([]);
  await video("task-acme");
  expect(grok.bound).toEqual(["acct"]);
});
