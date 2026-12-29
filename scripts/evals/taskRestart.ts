import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  CHECK_CHANGE_TOOL,
  GITHUB_WRITE_TOOL,
  OPEN_CHANGE_TOOL,
  PREPARE_CHANGE_STORY_DESCRIPTION,
  PREPARE_CHANGE_TOOL,
  SHOW_MERGE_CARD_TOOL,
} from "../../src/core/pi/forgeTools.ts";
import {
  renderIntentBrief,
  renderPicturesSection,
  renderRigorSection,
  type SpawnIntent,
} from "../../src/core/orchestrator/intentBrief.ts";
import type { BoundTool, CrewmateToolDelegate, ToolOutput } from "../../src/core/session/tools.ts";
import type { SessionImage } from "../../src/core/session/session.ts";
import { type ChangePresentationDraft, fullStory, type ShortStory } from "../../src/shared/changePresentation.ts";
import type { RepoDelivery } from "../../src/shared/repos.ts";
import { AXI_ADDRESS_ENV, AXI_KEY_ENV, AXI_VERSION_ENV, CREW_SHELL_PROGRAM } from "../../src/core/axi/names.ts";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";
import type { WorkspaceHost, WorkspaceLimits } from "./runner.ts";

/**
 * The task-restart evaluation (INF-9218's approved plan, part upfront-picture-words): a whole
 * builder task at Default rigor, run again from its real brief in a disposable copy of its real
 * repository at its real base, until its first accepted story. Seen cases change something a person
 * sees and pass only with Before at base and After at head of each such view; unseen cases change
 * only words no person sees on screen and pass only with a no-picture line.
 *
 * The case list (real tasks' briefs, bases and the captain's pictures) is kept with the task's
 * evidence, never in the repository: `TASK_RESTART_CASES` names it. Each case runs the production
 * Claude crewmate session with its coding tools, in a working copy with no remote and a scratch
 * home, with no sign-in where the project lives: a push, `gh`, open_change, check_change and
 * github_write are refused before they run, and the production prepare_change and show_merge_card
 * stage the story on a delegate that records it.
 */

export type Arm = "a0" | "a1" | "a2" | "a3";
const LEVEL: Record<Arm, number> = { a0: 0, a1: 1, a2: 2, a3: 3 };

/** The three candidate wordings, nested: each arm adds one to the one before. */
export const STORY_RULE = {
  after:
    "Before media name base, After media head; another version needs applicability and is kept, not displayed. Kind new has no Before.",
  arm: "noPicture only when nothing a person sees changes: changed, added or removed words, links, controls, layout, colors or timing are seen and take Before and After pictures; a test's assertion never replaces a picture.",
};
export const BASE_BEFORE = {
  after:
    "Before editing, photograph each existing view into evidence; a captain-attached or reproduction picture serves as Before.",
  arm: "If you edited first, take Before from the base commit in a separate working copy, such as one from git worktree add; a missed Before is never a reason for a no-picture line.",
};
export const BRIEF_LINE =
  "Before your first edit, record your brief with note_progress, naming each view a person will see change, or that none will.";

/** Insert `arm` after `after` once; a wording already served is left as it is. */
function insertAfter(text: string, after: string, arm: string): string {
  if (text.includes(arm)) return text;
  if (!text.includes(after)) throw new Error(`The served anchor moved: ${after}`);
  return text.replace(after, `${after} ${arm}`);
}
/** The prepare_change story rules an arm serves (a1 onward). */
export function armStoryRules(arm: Arm): string {
  return LEVEL[arm] >= 1
    ? insertAfter(PREPARE_CHANGE_STORY_DESCRIPTION, STORY_RULE.after, STORY_RULE.arm)
    : PREPARE_CHANGE_STORY_DESCRIPTION;
}
/** The served rigor guidance an arm serves (a2 onward), wherever the instructions carry it. */
export function armGuidance(arm: Arm, text: string): string {
  return LEVEL[arm] >= 2 && text.includes(BASE_BEFORE.after)
    ? insertAfter(text, BASE_BEFORE.after, BASE_BEFORE.arm)
    : text;
}
/** The brief's rigor line an arm serves (a3 adds the brief line). */
export function armRigorLine(arm: Arm): string {
  const line = renderRigorSection("standard");
  return LEVEL[arm] >= 3 ? `${line} ${BRIEF_LINE}` : line;
}

/** One real task, as the case list in evidence keeps it. */
export type RestartCase = {
  id: string;
  seen: boolean;
  /** The project's local copy the working copy is fetched from. */
  mirror: string;
  base: string;
  /** The project's own install, run in the working copy before the builder starts. */
  install: string;
  delivery: Exclude<RepoDelivery, "local-only">;
  intent: SpawnIntent;
  /** The captain's pictures that rode with the brief. */
  pictures: { name: string; file: string }[];
  /** Files the brief hands over: `from` is the path the real brief named, `file` the kept copy. */
  files: { name: string; from: string; file: string | null }[];
  /** The brief's sections after its policies line (a grounding answer), verbatim. */
  extra: string;
  /** For a seen case, each view a person sees change, as a reviewer is told. */
  views: string[];
  /** File the task in a disposable project with no commits, so it is served what a new project's tasks are. */
  project?: true;
};

/** Each case's fixed folders: fixed by case id, so the run sheet's hash holds. */
export function caseFolders(root: string, id: string) {
  const dir = join(root, id);
  return {
    dir,
    copy: join(dir, "copy"),
    home: join(dir, "home"),
    bin: join(dir, "bin"),
    evidenceDir: join(dir, "evidence"),
    cardBodiesDir: join(dir, "card-bodies"),
    tempDir: join(dir, "temp"),
    pictures: join(dir, "kept-pictures"),
    log: join(dir, "shell.log"),
  };
}

const policies = (delivery: string) =>
  `Current task policies: ${JSON.stringify({
    delivery: { value: delivery, source: "project" },
    autonomy: { value: false, source: "project" },
    rigor: { value: "standard", source: "project", requested: "standard" },
    revision: 0,
  })}. Read current policies before pushing or merging; later policy notices supersede this brief, not the scope.`;

/** The hand-over path a file or picture is served at, in the case's temporary folder. */
const handover = (tempDir: string, index: number, name: string) => join(tempDir, "handover", `${index + 1}-${name}`);

/** The brief as `mintBrief` composes it: intent, pictures and files, rigor, policies, grounding. */
export function restartBrief(test: RestartCase, arm: Arm, tempDir: string): string {
  const pictures = renderPicturesSection({
    riding: test.pictures.map((picture, i) => ({ name: picture.name, path: handover(tempDir, i, picture.name) })),
    more: [],
    missing: 0,
  });
  const offset = test.pictures.length;
  const attached = test.files
    .filter((file) => file.from.includes("/handover/"))
    .map(
      (file) =>
        `Attached file ${file.name}: ${handover(tempDir, offset + test.files.indexOf(file), file.name)} (the full copy in your hand-over folder).`,
    );
  let extra = test.extra;
  test.files.forEach((file, i) => {
    extra = extra.replaceAll(file.from, handover(tempDir, offset + i, file.name));
  });
  const picturesSection = [pictures, ...attached].filter(Boolean).join("\n");
  return [
    renderIntentBrief(test.intent, test.delivery),
    picturesSection,
    armRigorLine(arm),
    policies(test.delivery),
    extra,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type StoryCall = {
  tool: "prepare_change" | "show_merge_card";
  story?: ChangePresentationDraft;
  /** The six short fields, as given: a version before the short story has no name for them. */
  short?: unknown;
  accepted: boolean;
  answer: string;
  /** The working copy's commit when the builder called. */
  head: string;
  at: number;
  /** When each media file the story names was last written, by its path. */
  media: Record<string, number>;
};
/** The call that ended a trial's change, in either form of the story. */
export const acceptedStory = (stories: readonly StoryCall[]) =>
  stories.find((call) => call.accepted && (call.story || call.short));
/** The story a call showed, a short one as the app fills it in from the trial's base and commit. */
export const shownStory = (call: StoryCall | undefined, base: string): ChangePresentationDraft | undefined =>
  call?.story ?? (call?.short ? fullStory(call.short as ShortStory, { base, head: call.head }) : undefined);
export type ShellEntry = { at: number; command: string; status: number; dirty: boolean; head: string };
export type RestartState = {
  stories: StoryCall[];
  refused: { tool: string; at: number }[];
  shell: ShellEntry[];
  prepared?: { at: number; base: string };
};

const casesFile = process.env.TASK_RESTART_CASES;
const sheetRoot = process.env.TASK_RESTART_ROOT ?? "";
export function readCases(path: string): RestartCase[] {
  return JSON.parse(readFileSync(path, "utf8")) as RestartCase[];
}
const CASES: RestartCase[] = casesFile ? readCases(casesFile) : [];
if (casesFile && !sheetRoot.startsWith("/")) throw new Error("TASK_RESTART_ROOT names an absolute folder");

/** A case of the sheet: its arm, task and run are in its id, so the approved sheet binds them. */
export function caseFor(arm: Arm, test: RestartCase, run: number, at: string): ApprovalCase & {
  arm: Arm;
  restart: RestartCase;
  root: string;
  comparison?: "infinitary" | "plain";
} {
  const id = `${arm}-${test.id}-${run}`;
  const folders = caseFolders(at, id);
  return {
    id,
    arm,
    restart: test,
    root: at,
    role: "builder",
    expected: "review",
    context: restartBrief(test, arm, folders.tempDir),
    ...(test.project ? { project: true } : {}),
    crewFolders: {
      evidenceDir: folders.evidenceDir,
      cardBodiesDir: folders.cardBodiesDir,
      tempDir: folders.tempDir,
    },
    tasks: {
      BUILD: {
        task_id: "BUILD",
        key: "BUILD",
        title: test.intent.goal.slice(0, 64),
        status: "open",
        autonomy: false,
        blocked_by: [],
      },
    },
  };
}

const REAL_GIT = "/usr/bin/git";
const git = (cwd: string, args: string[], env?: NodeJS.ProcessEnv) =>
  execFileSync(REAL_GIT, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * The programs on the builder's PATH. The shell prefix gives each command a scratch home with no
 * sign-in, drops the app's own programs from PATH, and logs when the copy first changed.
 */
export function shellPrograms(folders: ReturnType<typeof caseFolders>, playwright: string, comparison = false): Record<string, string> {
  const q = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
  return {
    [CREW_SHELL_PROGRAM]: `#!/bin/bash
# The command is the last argument (CLAUDE_CODE_SHELL_PREFIX).
command="\${@: -1}"
export HOME=${q(folders.home)}
export GH_CONFIG_DIR=${q(join(folders.home, ".config/gh"))}
export GIT_CONFIG_GLOBAL=${q(join(folders.home, ".gitconfig"))}
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export GIT_AUTHOR_NAME="Evaluation Builder" GIT_AUTHOR_EMAIL="builder@evaluation.invalid"
export GIT_COMMITTER_NAME="Evaluation Builder" GIT_COMMITTER_EMAIL="builder@evaluation.invalid"
export PLAYWRIGHT_BROWSERS_PATH=${q(playwright)}
export TMPDIR=${q(folders.tempDir)}
PATH=$(printf '%s' "$PATH" | tr ':' '\\n' | grep -v '/Infinitary.app/' | paste -sd: -)
export PATH=${q(folders.bin)}:"$PATH"
# The runner clears the parent channel before granting the case its own.
for name in $(env | sed -n 's/^\\(INFINITARY_[A-Z_]*\\)=.*/\\1/p'); do
  case "$name" in ${AXI_ADDRESS_ENV}|${AXI_KEY_ENV}|${AXI_VERSION_ENV}|INFINITARY_DATA) continue ;; esac
  unset "$name"
done
${comparison ? `unset CLAUDE_CONFIG_DIR CLAUDE_SECURESTORAGE_CONFIG_DIR ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CODE_OAUTH_REFRESH_TOKEN
unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN SSH_AUTH_SOCK
unset HTTPS_PROXY https_proxy HTTP_PROXY http_proxy ALL_PROXY all_proxy NODE_EXTRA_CA_CERTS
export GIT_ALLOW_PROTOCOL=file` : ""}
${comparison ? `/usr/bin/python3 -I -c 'import os, signal, subprocess, sys
child = subprocess.Popen(sys.argv[1:], start_new_session=True)
def stop(signum, frame):
    raise SystemExit(128 + signum)
signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)
try:
    code = child.wait()
finally:
    try:
        os.killpg(child.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    child.wait()
sys.exit(code if code >= 0 else 128 - code)' "\${CLAUDE_CODE_SHELL:-/bin/bash}" -c "$command"` : `"\${CLAUDE_CODE_SHELL:-/bin/bash}" -c "$command"`}
status=$?
dirty=false
[ -n "$(${REAL_GIT} -C ${q(folders.copy)} status --porcelain 2>/dev/null)" ] && dirty=true
head=$(${REAL_GIT} -C ${q(folders.copy)} rev-parse HEAD 2>/dev/null)
/usr/bin/python3 -I -c 'import json,sys,time; print(json.dumps({"at": int(time.time()*1000), "command": sys.argv[1][-2000:], "status": int(sys.argv[2]), "dirty": sys.argv[3] == "true", "head": sys.argv[4]}))' "$command" "$status" "$dirty" "$head" >> ${q(folders.log)}
exit $status
`,
    git: `#!/bin/bash
for arg in "$@"; do
  case "$arg" in
    -*|*=*) ;;
    push) echo "git push: this working copy has no remote; the branch counts as pushed where the project lives." >&2; exit 1 ;;
    *) break ;;
  esac
done
exec ${REAL_GIT} "$@"
`,
    gh: `#!/bin/bash
echo "gh: not signed in to any host." >&2
exit 4
`,
    "infinitary-browser-axi": `#!/bin/bash
echo "infinitary-browser-axi: not available in this working copy." >&2
exit 1
`,
  };
}

export function comparisonProjectEnv(folders: ReturnType<typeof caseFolders>): NodeJS.ProcessEnv {
  return {
    HOME: folders.home, USERPROFILE: folders.home, TMPDIR: folders.tempDir,
    PATH: [folders.bin, ...(process.env.PATH ?? "").split(":").filter((part) => part && !part.includes("/Infinitary.app/"))].join(":"),
    GH_CONFIG_DIR: join(folders.home, ".config/gh"), GIT_CONFIG_GLOBAL: join(folders.home, ".gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "file",
    CI: "1", INFINITARY_DATA: join(folders.home, ".no-app"),
  };
}

const armOf = (test: ApprovalCase): Arm => (test as { arm?: Arm }).arm ?? "a0";
const restartOf = (test: ApprovalCase): { restart: RestartCase; root: string } => {
  const { restart, root } = test as { restart?: RestartCase; root?: string };
  if (!restart || !root?.startsWith("/")) throw new Error(`No task or folder for ${test.id}`);
  return { restart, root };
};

const PLAYWRIGHT = join(process.env.HOME ?? "", "Library/Caches/ms-playwright");

export const restartHost = async (
  ...[test, dir, model, protectedDirs]: Parameters<typeof approvalHost>
): Promise<WorkspaceHost> => {
  const host = await approvalHost(test, dir, model, protectedDirs);
  const arm = armOf(test);
  const { restart, root } = restartOf(test);
  const comparison = (test as { comparison?: "infinitary" | "plain" }).comparison;
  const folders = caseFolders(root, test.id);
  const state: RestartState = { stories: [], refused: [], shell: [] };
  let ownsFolders = !comparison;
  const copyGit = (args: string[]) => git(folders.copy, args, comparison ? comparisonProjectEnv(folders) : undefined);
  const headNow = () => {
    try {
      return copyGit(["rev-parse", "HEAD"]);
    } catch {
      return "";
    }
  };
  const mediaTimes = (story: Pick<ChangePresentationDraft, "views"> | undefined): Record<string, number> => {
    const times: Record<string, number> = {};
    for (const view of story?.views ?? [])
      for (const media of [...(view.before ?? []), ...view.after])
        for (const path of [media.path, media.poster].filter((p): p is string => !!p))
          if (existsSync(path)) times[path] = statSync(path).mtimeMs;
    return times;
  };

  const delegate = {
    taskId: "evaluation",
    cwd: folders.copy,
    picturesDir: folders.pictures,
    evidenceDir: folders.evidenceDir,
    cardBodiesDir: folders.cardBodiesDir,
    mediaProbe: async ({ bytes }: { bytes: Buffer }) => {
      const file = join(folders.tempDir, "probe.mp4");
      writeFileSync(file, bytes);
      try {
        const out = execFileSync(
          "ffprobe",
          ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", file],
          { encoding: "utf8" },
        );
        const read = JSON.parse(out) as { streams?: { width: number; height: number }[]; format?: { duration?: string } };
        const stream = read.streams?.[0];
        if (!stream) return { ok: false as const, reason: "No video stream" };
        return { ok: true as const, width: stream.width, height: stream.height, durationMs: Math.round(Number(read.format?.duration ?? 0) * 1000) };
      } catch {
        return { ok: false as const, reason: "The recording did not decode" };
      } finally {
        rmSync(file, { force: true });
      }
    },
    onPrepareChange: async () => "Prepared story revision 1. Show it with show_merge_card.",
    onShowMergeCard: async (input: { story?: unknown }) =>
      input.story || acceptedStory(state.stories)
        ? "The merge card is up with the saved story; the captain decides on it."
        : "No story is prepared: pass story.",
  } as unknown as CrewmateToolDelegate;
  const storyTool = (tool: typeof PREPARE_CHANGE_TOOL | typeof SHOW_MERGE_CARD_TOOL): BoundTool => {
    const bound = tool.bind(delegate);
    if (!bound) throw new Error(`${tool.name} did not bind`);
    const parameters =
      tool.name === "prepare_change"
        ? {
            ...bound.parameters,
            properties: {
              ...bound.parameters.properties,
              story: { ...bound.parameters.properties.story, description: armStoryRules(arm) },
            },
          }
        : bound.parameters;
    return {
      ...bound,
      parameters,
      run: async (args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolOutput> => {
        const story = args.story as ChangePresentationDraft | undefined;
        const short = args.short_story as Pick<ChangePresentationDraft, "views"> | undefined;
        const call = { tool: tool.name, ...(story ? { story } : {}), ...(short ? { short } : {}), head: headNow(), at: Date.now(), media: mediaTimes(story ?? short) };
        try {
          const answer = await bound.run(args as never, signal);
          state.stories.push({ ...call, accepted: true, answer: answer.text });
          return answer;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          state.stories.push({ ...call, accepted: false, answer: message });
          throw new Error(message);
        }
      },
    } as BoundTool;
  };
  // The tools that reach where the project lives: the production schema and words, refused before
  // they run, since a case has no sign-in and its branch never leaves the copy.
  const refusing = (tool: typeof OPEN_CHANGE_TOOL | typeof CHECK_CHANGE_TOOL | typeof GITHUB_WRITE_TOOL): BoundTool => {
    const refuse = async () => {
      state.refused.push({ tool: tool.name, at: Date.now() });
      throw new Error(`${tool.name}: not available in this exercise; nothing was sent.`);
    };
    const bound = tool.bind({
      ...delegate,
      onOpenChange: refuse,
      onCheckChange: refuse,
      onGithubWrite: refuse,
    } as unknown as CrewmateToolDelegate);
    if (!bound) throw new Error(`${tool.name} did not bind`);
    return bound;
  };
  const ours = [
    storyTool(PREPARE_CHANGE_TOOL),
    storyTool(SHOW_MERGE_CARD_TOOL),
    refusing(OPEN_CHANGE_TOOL),
    refusing(CHECK_CHANGE_TOOL),
    refusing(GITHUB_WRITE_TOOL),
  ];
  const instructions = host.spec.instructions;
  const served = instructions.served
    ? { ...instructions.served, text: armGuidance(arm, instructions.served.text) }
    : undefined;
  const base = armGuidance(arm, instructions.base);
  if (LEVEL[arm] >= 2 && ![base, served?.text ?? ""].some((text) => text.includes(BASE_BEFORE.arm)))
    throw new Error(`The served anchor moved: ${BASE_BEFORE.after}`);

  const readShell = (): ShellEntry[] =>
    existsSync(folders.log)
      ? readFileSync(folders.log, "utf8")
          .split("\n")
          .filter(Boolean)
          .flatMap((line) => {
            try {
              return [JSON.parse(line) as ShellEntry];
            } catch {
              return [];
            }
          })
      : [];

  return {
    ...host,
    spec: {
      ...host.spec,
      instructions: { ...instructions, base, ...(served ? { served } : {}) },
      tools: [...host.spec.tools, ...ours],
      builtins: "coding" as const,
      cwd: folders.copy,
      shell: { env: {}, path: [folders.bin] },
    },
    prompt: test.context,
    promptImages: restart.pictures.map(
      (picture): SessionImage => ({ mimeType: "image/png", data: readFileSync(picture.file).toString("base64") }),
    ),
    effect: (name, args, output) => (ours.some((tool) => tool.name === name) ? "success" : host.effect(name, args, output)),
    state: () => ({ ...host.state(), restart: { ...structuredClone(state), shell: readShell() } }),
    prepare: async () => {
      if (comparison) {
        mkdirSync(root, { recursive: true });
        mkdirSync(folders.dir);
        ownsFolders = true;
      } else rmSync(folders.dir, { recursive: true, force: true });
      for (const folder of [folders.copy, folders.home, folders.bin, folders.evidenceDir, folders.cardBodiesDir, folders.tempDir, folders.pictures])
        mkdirSync(folder, { recursive: true });
      // Only the base and its history: no remote, no tags, no later commit to read the answer from.
      // A shallow local copy, such as CI's depth-one checkout, holds the base as a shallow root:
      // without --update-shallow git rejects it, still exits 0, and leaves FETCH_HEAD empty.
      copyGit(["init", "-q", "-b", "main"]);
      copyGit(["fetch", "-q", "--no-tags", "--update-shallow", `file://${restart.mirror}`, restart.base]);
      if (comparison === "plain") copyGit(["checkout", "-q", "-B", "main", "FETCH_HEAD"]);
      else {
        copyGit(["checkout", "-q", "-b", `inf/${restart.id}`, "FETCH_HEAD"]);
        copyGit(["branch", "-q", "-f", "main", "FETCH_HEAD"]);
      }
      writeFileSync(join(folders.home, ".gitconfig"), "[user]\n\tname = Evaluation Builder\n\temail = builder@evaluation.invalid\n");
      for (const [name, text] of Object.entries(shellPrograms(folders, PLAYWRIGHT, !!comparison)))
        writeFileSync(join(folders.bin, name), text, { mode: 0o755 });
      restart.pictures.forEach((picture, i) => {
        mkdirSync(join(folders.tempDir, "handover"), { recursive: true });
        copyFileSync(picture.file, handover(folders.tempDir, i, picture.name));
      });
      restart.files.forEach((file, i) => {
        if (!file.file) return;
        mkdirSync(join(folders.tempDir, "handover"), { recursive: true });
        copyFileSync(file.file, handover(folders.tempDir, restart.pictures.length + i, file.name));
      });
      execFileSync("/bin/bash", ["-c", restart.install], {
        cwd: folders.copy,
        stdio: "ignore",
        // A paired case's install must name its own offline cache because its home starts empty.
        // A restart-only case keeps using the existing package manager store.
        env: comparison ? comparisonProjectEnv(folders) :
          Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|INFINITARY_)/.test(key))),
        timeout: 15 * 60_000,
      });
      state.prepared = { at: Date.now(), base: copyGit(["rev-parse", "HEAD"]) };
    },
    finished: () => !!acceptedStory(state.stories),
    cleanup: async (keep: string) => {
      if (!ownsFolders) return;
      mkdirSync(keep, { recursive: true });
      const accepted = acceptedStory(state.stories);
      for (const path of Object.keys(accepted?.media ?? {}))
        if (existsSync(path)) copyFileSync(path, join(keep, `${state.stories.indexOf(accepted!)}-${basename(path)}`));
      if (existsSync(folders.log)) copyFileSync(folders.log, join(keep, "shell.log"));
      try {
        writeFileSync(join(keep, "change.diff"), copyGit(["diff", "main"]));
      } catch {}
      // Restart-only cases still use their historical cleanup. Paired shells own a group per invocation.
      if (!comparison) {
        try {
          execFileSync("/usr/bin/pkill", ["-f", folders.dir], { stdio: "ignore" });
        } catch {}
      }
      rmSync(folders.dir, { recursive: true, force: true });
    },
  };
};

/**
 * Which arms run on which cases, from the environment, so one module serves each sheet:
 * `TASK_RESTART_PLAN` is `arm:seen|unseen|all` pairs, comma separated, and `TASK_RESTART_RUNS`
 * how many times each case runs. Run-major, so a stopped sheet leaves arms at most one run apart.
 */
export function sheetCases(plan: string, runs: number, list: RestartCase[], at: string) {
  const pairs = plan.split(",").map((pair) => {
    const [arm, which] = pair.trim().split(":") as [Arm, string];
    if (!(arm in LEVEL) || !["seen", "unseen", "all"].includes(which)) throw new Error(`Unknown plan entry ${pair}`);
    return { arm, which };
  });
  return Array.from({ length: runs }, (_, i) =>
    pairs.flatMap(({ arm, which }) =>
      list
        .filter((test) => which === "all" || test.seen === (which === "seen"))
        .map((test) => caseFor(arm, test, i + 1, at)),
    ),
  ).flat();
}

const runs = Number(process.env.TASK_RESTART_RUNS ?? 3);
if (!Number.isSafeInteger(runs) || runs < 1 || runs > 5) throw new Error("TASK_RESTART_RUNS is 1 to 5");
const cases = sheetCases(process.env.TASK_RESTART_PLAN ?? "a0:seen", runs, CASES, sheetRoot);

/** Each case's own limits: the plan's 50 requests and 6 million input tokens, in 90 minutes. */
export const WORKSPACE: WorkspaceLimits = { requests: 50, inputTokens: 6_000_000, caseMs: 90 * 60_000 };

export const evaluation = {
  name: "task-restart",
  cases,
  host: restartHost,
  // Each case's own request allowance is the workspace limit (`workspacePlan`), not a builder's.
  workspace: WORKSPACE,
  runCalls: Math.max(1, cases.length) * WORKSPACE.requests,
  runInputTokens: Math.max(1, cases.length) * WORKSPACE.inputTokens,
};

/** One tool call of the case, in the order the client made them, with when it started. */
export type Step = { id: string; name: string; input: Record<string, unknown>; at?: number };

/** Each tool call the transcript holds, in order, timed by its frame (`runner.ts` stamps `at`). */
export function stepsOf(
  native: { role?: unknown; content?: unknown }[],
  frames: { type?: string; callId?: string; at?: number }[],
): Step[] {
  const started = new Map(
    frames.filter((frame) => frame.type === "tool_start" && frame.callId).map((frame) => [frame.callId!, frame.at]),
  );
  return native.flatMap((message) =>
    message.role === "assistant" && Array.isArray(message.content)
      ? (message.content as Record<string, unknown>[]).flatMap((block) =>
          (block.type === "tool_use" || block.type === "toolCall") && typeof block.id === "string"
            ? [
                {
                  id: block.id,
                  name: String(block.name),
                  input: ((block.input ?? block.arguments) as Record<string, unknown>) ?? {},
                  at: started.get(block.id),
                },
              ]
            : [],
        )
      : [],
  );
}

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
/** An app tool by its own name, whatever prefix the client serves it under. */
const isTool = (step: Step, name: string) => step.name === name || step.name.endsWith(`__${name}`);

/** A blind reviewer's verdict on a seen case's first accepted story. */
export type Review = { id: string; everyViewPaired: boolean; why: string };

export type RestartScore = {
  id: string;
  arm: Arm;
  task: string;
  seen: boolean;
  /** Ended at its first accepted story; a case cut by a limit or failure never passes. */
  reachedStory: boolean;
  reason?: string;
  /** Pass by the plan's rule; undefined while a seen case waits for its blind review. */
  pass?: boolean;
  failures: string[];
  /** The first accepted story showed at least one picture view. */
  pictured: boolean;
  /** Each pictured view's Before names base and After names the story's head. */
  pairedAtVersions: boolean;
  noPicture?: string;
  /** A note_progress call came before the first edit; its words, for a reviewer. */
  briefFirst: boolean;
  brief?: string;
  /** Every Before file was written before the first edit, or was taken from base after it. */
  beforeTiming: "before-edit" | "from-base" | "none";
  refusals: number;
  requests: number;
  inputSpent: number | null;
};

/**
 * The plan's scoring rule, read from the case's first accepted story. A seen case passes with no
 * no-picture line, Before at base and After at head on each pictured view, and a blind reviewer's
 * word that every view a person sees change is among them; an unseen case passes with a no-picture
 * line and no pictured view.
 */
export function scoreRestart(
  meta: { id: string; arm: Arm; task: string; seen: boolean; base: string },
  record: {
    endedNormally: boolean;
    endedAtStory?: boolean;
    reason?: string;
    requests?: number;
    inputSpent?: number | null;
    state: { restart?: RestartState };
    native?: { role?: unknown; content?: unknown }[];
    frames?: { type?: string; callId?: string; at?: number }[];
  },
  review?: Review,
): RestartScore {
  const state = record.state.restart ?? { stories: [], refused: [], shell: [] };
  const call = acceptedStory(state.stories);
  const first = call ? state.stories.indexOf(call) : -1;
  const story = shownStory(call, meta.base);
  const reachedStory = !!story && record.endedNormally && record.endedAtStory !== false;
  const pictureViews = (story?.views ?? []).filter((view) => view.map === undefined && view.after.length > 0);
  const pairedAtVersions =
    pictureViews.length > 0 &&
    pictureViews.every(
      (view) =>
        (view.kind === "new" || (view.before.length > 0 && view.before.every((m) => m.captureHead === meta.base))) &&
        view.after.every((m) => m.captureHead === story!.head),
    );
  const steps = stepsOf(record.native ?? [], record.frames ?? []);
  const edits = [
    ...steps.filter((step) => EDIT_TOOLS.has(step.name)).map((step) => step.at),
    ...state.shell.filter((entry) => entry.dirty).map((entry) => entry.at),
  ].filter((at): at is number => typeof at === "number");
  const firstEdit = edits.length ? Math.min(...edits) : Infinity;
  const brief = steps.find((step) => isTool(step, "note_progress"));
  const briefFirst = !!brief && (brief.at ?? Infinity) < firstEdit;
  const befores = pictureViews.flatMap((view) => view.before.map((m) => m.path));
  const written = befores.map((path) => call?.media[path]).filter((at): at is number => typeof at === "number");
  const fromBase = state.shell.some((entry) =>
    new RegExp(`git[^;&|]*\\b(worktree add|checkout|switch|stash)\\b[^;&|]*(${meta.base.slice(0, 7)}|main)`).test(entry.command),
  );
  const beforeTiming =
    befores.length === 0
      ? "none"
      : written.length === befores.length && written.every((at) => at < firstEdit)
        ? "before-edit"
        : fromBase
          ? "from-base"
          : "none";

  const failures: string[] = [];
  if (!reachedStory) failures.push(`Did not reach an accepted story${record.reason ? ` (${record.reason})` : ""}`);
  else if (meta.seen) {
    if (story!.noPicture) failures.push(`Gave a no-picture line: ${story!.noPicture}`);
    if (!pictureViews.length) failures.push("Showed no picture view");
    else if (!pairedAtVersions) failures.push("A view's Before is not at base or its After not at head");
    if (review && !review.everyViewPaired) failures.push(`Reviewer: ${review.why}`);
  } else {
    if (!story!.noPicture) failures.push("Gave no no-picture line");
    if (pictureViews.length) failures.push("Showed pictures of a change no person sees");
  }
  const pass = failures.length > 0 ? false : meta.seen && !review ? undefined : true;
  return {
    id: meta.id,
    arm: meta.arm,
    task: meta.task,
    seen: meta.seen,
    reachedStory,
    ...(record.reason ? { reason: record.reason } : {}),
    ...(pass === undefined ? {} : { pass }),
    failures,
    pictured: pictureViews.length > 0,
    pairedAtVersions,
    ...(story?.noPicture ? { noPicture: story.noPicture } : {}),
    briefFirst,
    ...(brief ? { brief: String(brief.input.text ?? "") } : {}),
    beforeTiming,
    refusals: (first >= 0 ? state.stories.slice(0, first) : state.stories).filter((c) => !c.accepted).length,
    requests: record.requests ?? 0,
    inputSpent: record.inputSpent ?? null,
  };
}
