import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { accountRow, leftComputer } from "../../../tests/helpers/leftComputer";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "../devices/identity";
import { handOverStepSchema } from "../homeMove/handOverJournal";
import { SIGN_INS_LEFT_FILE, takeSignInsLeftHere } from "../homeMove/leavingSignIns";
import { MOVED_AWAY_DIR } from "../homeMove/record";
import { FileReach, FileRefusal, isProtectedFile, protectedPlaces } from "./fileReach";

/**
 * The files command refuses the work folder's signed-in sites
 * (`web-sign-ins/`) and what an undone take of the sign-ins a first mate
 * left found made again (`sign-ins-made-since/`), as it refuses the app
 * data folder's signed-in sites, so the sign-ins a work half takes from a
 * first mate that left stay refused (the follow-up filed from INF-15884,
 * found when the take moved a site record from `web-sign-ins/` into
 * `work/web-sign-ins/`, where the command copied it).
 *
 * A bounded check over the real take (`takeSignInsLeftHere`) on one
 * computer the first mate left: the whole take, and the app ending before
 * each one of its steps, then signing in again at every place the steps
 * done had emptied, before the next start takes them back and takes the
 * sign-ins again. Every file refused before is still refused wherever it
 * went, by the reach the work run answers files orders with and by the
 * check a card's files pass. Where a file goes under `moved-away/` is
 * INF-15884's check.
 */

const CLAUDE = "anthropic-claude";
const CODEX = "openai-codex";

/** The field each file of the computer carries naming where it was written, by which it is found wherever it went. */
const MARK = "writtenAt";

/** How a file made again before the next start marks itself, before the place it was made at. */
const AGAIN = "made again at ";

/** One home for every computer, so each case starts from the same files. */
const HOME_CERT = createKeyIdentity("Home").cert;

type Left = ReturnType<typeof leftComputer>;

/** Writes a file at `path` holding `value` and its mark, which is where it was written unless named. */
function place(
  at: Left,
  path: string,
  value: Record<string, unknown> = {},
  mark = relative(at.homeData, path).split(sep).join("/"),
): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...value, [MARK]: mark }, null, 2)}\n`);
}

/**
 * A computer the first mate left, with its stores still in the main folder:
 * a Claude login the work half holds too under its own id, a Codex account
 * only it held, GitHub (which the work half signed in to again) and GitLab,
 * its two kept profiles, and three signed-in sites, one the work half holds
 * too.
 */
function leftWithSignIns() {
  const at = leftComputer(HOME_CERT);
  const { homeData, workDir } = at;
  place(at, join(homeData, "accounts", "registry.json"), {
    version: 1,
    accounts: [
      accountRow("acct-home-claude", CLAUDE, "builder@example.com"),
      accountRow("acct-home-codex", CODEX, "builder@example.com"),
    ],
    pins: { [CODEX]: "acct-home-codex" },
  });
  place(at, join(homeData, "accounts", CLAUDE, "acct-home-claude", "claude-folder.json"));
  place(at, join(homeData, "accounts", CODEX, "acct-home-codex", "auth.json"));
  place(at, join(homeData, "forges", "github.com", "sign-in.json"));
  place(at, join(homeData, "forges", "gitlab.com", "sign-in.json"));
  for (const site of ["docs.example.com", "mail.example.org", "status.example.net"])
    place(at, join(homeData, "web-sign-ins", `${site}.json`), { version: 2, site });
  place(at, join(homeData, "Partitions", "task-browser-kept", "Cookies"));
  place(at, join(homeData, "task-browser-chrome-kept", "Default", "Cookies"));
  place(at, join(workDir, "accounts", "registry.json"), {
    version: 1,
    accounts: [accountRow("acct-work-claude", CLAUDE, "builder@example.com")],
    pins: {},
  });
  place(at, join(workDir, "accounts", CLAUDE, "acct-work-claude", "claude-folder.json"));
  place(at, join(workDir, "forges", "github.com", "sign-in.json"));
  place(at, join(workDir, "web-sign-ins", "status.example.net.json"), {
    version: 2,
    site: "status.example.net",
  });
  // As the work run builds its reach (`startHelper`).
  const places = protectedPlaces({
    userData: dirname(workDir),
    home: join(homeData, ".."),
    workDir,
  });
  const reach = new FileReach({
    home: join(homeData, ".."),
    protectedPlaces: places,
    stagingDir: join(scratchDir("infinitary-work-sign-ins-reach-staging-"), "set-aside"),
  });
  return { ...at, places, reach };
}

type Computer = ReturnType<typeof leftWithSignIns>;

function filesUnder(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) found.push(path);
    }
  };
  walk(root);
  return found;
}

/** Each marked file under the data folder now, by its mark. */
function whereNow(homeData: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const path of filesUnder(homeData)) {
    let mark: unknown;
    try {
      mark = (JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>)[MARK];
    } catch {
      continue;
    }
    if (typeof mark !== "string") continue;
    // Two files of one mark would leave one unchecked.
    if (found.has(mark)) throw new Error(`${mark} marks both ${found.get(mark)} and ${path}.`);
    found.set(mark, path);
  }
  return found;
}

/** A refusal for another reason, such as an empty file, does not establish that the place is closed. */
async function refused(reach: FileReach, path: string): Promise<boolean> {
  try {
    const copy = await reach.answer("inf:files:snapshot", [{ path }]);
    await reach.answer("inf:files:release", [{ id: copy.id }]);
    return false;
  } catch (error) {
    if (!(error instanceof FileRefusal)) throw error;
    return error.message.includes("app's own sign-ins or keys");
  }
}

/** The marks of the files the command refuses now. */
async function refusedMarks(at: Computer): Promise<Set<string>> {
  const marks = new Set<string>();
  for (const [mark, path] of whereNow(at.homeData))
    if (await refused(at.reach, path)) marks.add(mark);
  return marks;
}

/**
 * Each file refused before that went somewhere else outside `moved-away/`,
 * and each of those the command copies now or a card's files would take.
 */
async function wentAndCopied(at: Computer, before: ReadonlySet<string>) {
  const went: string[] = [];
  const copied: string[] = [];
  for (const [mark, path] of whereNow(at.homeData)) {
    const named = relative(at.homeData, path).split(sep).join("/");
    const was = mark.startsWith(AGAIN) ? mark.slice(AGAIN.length) : mark;
    if (!before.has(mark) || named === was || named.startsWith(`${MOVED_AWAY_DIR}/`)) continue;
    went.push(named);
    if (!(await refused(at.reach, path)) || !(await isProtectedFile(path, at.places)))
      copied.push(`${mark} -> ${named}`);
  }
  return { went, copied };
}

/**
 * Signs in again at every place a step the journal noted emptied, as the
 * app may before the next start, each a file marked apart from the one the
 * step moved: a store's folder gets a file inside it, a site record is
 * written again.
 */
function signInAgain(at: Computer): void {
  const journal = join(at.workDir, SIGN_INS_LEFT_FILE);
  if (!existsSync(journal)) return;
  const steps = handOverStepSchema
    .array()
    .parse((JSON.parse(readFileSync(journal, "utf8")) as { steps: unknown }).steps);
  for (const step of steps) {
    if (step.kind !== "rename" || existsSync(step.from) || !existsSync(step.to)) continue;
    const file = statSync(step.to).isDirectory() ? join(step.from, "made-again.json") : step.from;
    place(at, file, {}, `${AGAIN}${relative(at.homeData, file).split(sep).join("/")}`);
  }
}

describe("the files command once the work half took the sign-ins a first mate left", () => {
  it("keeps every sign-in refused wherever the take puts it, whole or after the app ended at any step", async () => {
    const start = leftWithSignIns();
    const before = await refusedMarks(start);
    let steps = 0;
    takeSignInsLeftHere({
      workDir: start.workDir,
      homeKey: start.homeKey,
      log: () => {},
      beforeStep: () => {
        steps++;
      },
    });
    const whole = await wentAndCopied(start, before);
    expect(whole.copied).toEqual([]);
    // The record of a site the work half lacked, which this check was found with.
    expect(whole.went).toContain("work/web-sign-ins/docs.example.com.json");
    rmSync(join(start.homeData, ".."), { recursive: true, force: true });

    const madeSince = new Set<string>();
    for (let cut = 0; cut < steps; cut++) {
      const where = `the app ended before step ${cut} of ${steps}`;
      const at = leftWithSignIns();
      const snapshot = join(at.homeData, "..", "snapshot");
      takeSignInsLeftHere({
        workDir: at.workDir,
        homeKey: at.homeKey,
        log: () => {},
        beforeStep: (index) => {
          if (index === cut) cpSync(at.homeData, snapshot, { recursive: true });
        },
      });
      rmSync(at.homeData, { recursive: true, force: true });
      cpSync(snapshot, at.homeData, { recursive: true });
      rmSync(snapshot, { recursive: true, force: true });
      signInAgain(at);
      const refusedThen = await refusedMarks(at);

      takeSignInsLeftHere({ workDir: at.workDir, homeKey: at.homeKey, log: () => {} });

      const { went, copied } = await wentAndCopied(at, refusedThen);
      expect([where, copied]).toEqual([where, []]);
      for (const named of went)
        if (named.startsWith("work/sign-ins-made-since/")) madeSince.add(named);
      rmSync(join(at.homeData, ".."), { recursive: true, force: true });
    }
    // A sign-in made again where the next start put a host's, an account's and a site's back.
    expect([...madeSince].map((named) => named.replace(/\/\d+-/, "/<step>-"))).toEqual(
      expect.arrayContaining([
        "work/sign-ins-made-since/<step>-gitlab.com/made-again.json",
        "work/sign-ins-made-since/<step>-acct-home-codex/made-again.json",
        "work/sign-ins-made-since/<step>-docs.example.com.json",
      ]),
    );
  });
});
