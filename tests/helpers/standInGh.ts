import { execFile, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { scratchDir } from "./scratchDirs";

const root = join(import.meta.dirname, "..", "..");

/** The machine's git, without host git or publication configuration. */
export function baseEnv(dir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(GIT_|HOMEBREW_|GH_|GITHUB_|PRERELEASE$|LATEST$)/.test(key)) env[key] = value;
  }
  return {
    ...env,
    HOME: join(dir, "home"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "tap",
    GIT_AUTHOR_EMAIL: "tap@localhost",
    GIT_COMMITTER_NAME: "tap",
    GIT_COMMITTER_EMAIL: "tap@localhost",
  };
}

/**
 * How GitHub answers one request, for `refuse` below:
 *
 * - `taken`: as if nothing were wrong.
 * - `hourly`: the key's hourly limit is spent for `seconds` more. GitHub names
 *   the reset in its limits.
 * - `burst`: too many requests at once, for `seconds` more. Its limits read as
 *   having room, and only `named` ones say how long to wait.
 * - `forbidden`: the key may not do this, now or later.
 * - `server error`: this one request met HTTP 502.
 */
export type GitHubAnswer = {
  kind: "taken" | "hourly" | "burst" | "forbidden" | "server error";
  seconds?: number;
  named?: boolean;
};

/**
 * A stand-in `gh` keeping releases under a scratch folder:
 * `<state>/<owner>__<repo>/<tag>/` holds the release's assets and its
 * `.release.json` (the creation flags, the tag's commit, its id, creation
 * order and whether it is a prerelease); `<state>/<owner>__<repo>/.latest`
 * names the release marked latest. Every call is recorded in
 * `<state>/calls.jsonl`.
 *
 * Its latest badge follows GitHub's rule as the tap showed it with 0.1.25: a
 * release marked latest (created without --latest=false, or updated with
 * make_latest=true) keeps the badge, a prerelease never takes it, and while
 * none is marked the newest full release shows as latest - so --latest=false
 * alone leaves a new full release on the badge. STANDIN_GH_CROWNS_NEW=1
 * stands in for a GitHub that marks every new full release whatever it is
 * asked.
 *
 * STANDIN_GH_CREATE_ERRORS stands in for GitHub answering a release's
 * creates with HTTP 500, one comma-separated word per create of that tag in
 * order: `lost` makes nothing, as release run 42122748351 met it, and `made`
 * makes the release before answering; an empty word or none creates it.
 *
 * `tag` makes a tag with no release, as a person's sign-in does. `moveWorkflows`
 * makes a commit's workflow files differ from main's: from then on a release
 * naming that commit is refused as alpha run 52354145963 met it, in gh's words,
 * and one that names no commit goes on the tag already there. GitHub answered
 * both that way to a run's own token on 2026-12-28.
 *
 * `refuse` stands in for GitHub refusing requests for the named repositories,
 * whose keys share one limit, as both taps' do. Each request while no refusal
 * holds takes the next of the answers given, and a refusal then holds until it
 * ends. The words are gh 2.96's: `gh release upload` and `download` say
 * "release not found" when GitHub refuses their read of the release, since
 * their other lookup finds no draft; every other command says what GitHub did.
 * From then on `date` and `sleep` run on a clock only `sleep` moves, so an
 * hour's wait takes no time and `waited` reads it exactly.
 */
export function standInGh(COMMIT: string) {
  const dir = scratchDir("infinitary-release-assets-");
  const state = join(dir, "state");
  mkdirSync(state);
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const state = ${JSON.stringify(state)};
const args = process.argv.slice(2);
fs.appendFileSync(path.join(state, "calls.jsonl"), JSON.stringify(args) + "\\n");
const flag = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const repoDir = (repo) => path.join(state, repo.replace("/", "__"));
const releaseDir = (repo, tag) => path.join(repoDir(repo), tag);
const fail = (message) => { process.stderr.write(message + "\\n"); process.exit(1); };
const releases = (repo) =>
  fs.existsSync(repoDir(repo))
    ? fs.readdirSync(repoDir(repo)).filter((tag) => tag !== ".latest").map((tag) => ({
        tag, ...JSON.parse(fs.readFileSync(path.join(releaseDir(repo, tag), ".release.json"), "utf8")),
      }))
    : [];
const clock = path.join(state, "clock");
const now = () => Number(fs.readFileSync(clock, "utf8"));
const answers = path.join(state, "answers.json");
const refusing = () => {
  const held = JSON.parse(fs.readFileSync(answers, "utf8"));
  return { ...held, holds: held.until > now() };
};
const keep = (held) => {
  fs.writeFileSync(answers + "." + process.pid, JSON.stringify(held));
  fs.renameSync(answers + "." + process.pid, answers);
};
const said = (held) =>
  held.kind === "hourly"
    ? [403, "API rate limit exceeded for user ID 1234567. If you reach out to GitHub Support for help, please include the request ID A833:305041:1348548:1F15E29:6B305F9C and timestamp 2026-12-27 00:45:16 UTC."]
    : held.kind === "burst"
      ? [403, "You have exceeded a secondary rate limit. Please wait a few minutes before you try again."]
      : held.kind === "forbidden"
        ? [403, "Resource not accessible by personal access token"]
        : [502, "Server Error"];
/** What GitHub refuses this request with, or nothing when it takes it. */
const refusal = (repo) => {
  if (!fs.existsSync(answers)) return;
  let held = refusing();
  if (!held.repos.includes(repo)) return;
  if (!held.holds) {
    const [next = { kind: "taken" }, ...left] = held.next;
    held = { repos: held.repos, next: left, ...next };
    held.until = next.kind === "forbidden" ? Number.MAX_SAFE_INTEGER : now() + (next.seconds ?? 0);
    keep(held);
    if (next.kind === "taken") return;
  }
  fs.appendFileSync(path.join(state, "refused.jsonl"), JSON.stringify({ at: now(), kind: held.kind }) + "\\n");
  return said(held);
};
const saved = (name) => {
  const file = path.join(state, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
};
/** The commit a repository's tag names, whether or not it is released. */
const tagged = (repo, tag) => {
  const file = path.join(releaseDir(repo, tag), ".release.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).commit : saved("tags.json")[repo + " " + tag];
};
const markLatest = (repo, tag) => fs.writeFileSync(path.join(repoDir(repo), ".latest"), tag);
const latest = (repo) => {
  const full = releases(repo).filter((release) => !release.prerelease).sort((a, b) => b.order - a.order);
  const marked = path.join(repoDir(repo), ".latest");
  const tag = fs.existsSync(marked) ? fs.readFileSync(marked, "utf8") : undefined;
  return full.find((release) => release.tag === tag) ?? full[0];
};
const record = (repo, tag, fields) => {
  const counter = path.join(state, "counter");
  const order = (fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0) + 1;
  fs.writeFileSync(counter, String(order));
  fs.mkdirSync(releaseDir(repo, tag), { recursive: true });
  fs.writeFileSync(
    path.join(releaseDir(repo, tag), ".release.json"),
    JSON.stringify({ id: 1000 + order, order, prerelease: false, ...fields }),
  );
};
if (args.join(" ") === "api -i rate_limit --jq .resources.core | select(.remaining == 0) | .reset") {
  // The headers and lines as gh 2.96 prints them: each header ends in a carriage return.
  const held = refusing();
  const named = held.holds && held.kind === "burst" && held.named;
  process.stdout.write("HTTP/2.0 " + (named ? "403 Forbidden" : "200 OK") + "\\nContent-Type: application/json; charset=utf-8\\r\\n");
  if (named) {
    process.stdout.write("Retry-After: " + (held.until - now()) + "\\r\\n\\r\\n" + JSON.stringify({ message: said(held)[1] }));
    fail("gh: " + said(held)[1] + " (HTTP 403)");
  }
  process.stdout.write("\\r\\n" + (held.holds && held.kind === "hourly" ? held.until + "\\n" : ""));
  process.exit(0);
}
if (args[0] === "api") {
  const [, owner, repo, kind, rest, named, tag] = args.find((arg) => arg.startsWith("repos/")).split("/");
  const name = owner + "/" + repo;
  const refused = refusal(name);
  if (refused) {
    process.stdout.write(JSON.stringify({ message: refused[1], status: String(refused[0]) }));
    fail("gh: " + refused[1] + " (HTTP " + refused[0] + ")");
  }
  if (kind === "releases" && rest === "tags" && flag("--jq") === ".assets[].name") {
    if (!fs.existsSync(path.join(releaseDir(name, named), ".release.json"))) {
      process.stdout.write('{"message":"Not Found","status":"404"}');
      fail("gh: Not Found (HTTP 404)");
    }
    const held = fs.readdirSync(releaseDir(name, named)).filter((file) => file !== ".release.json");
    process.stdout.write(held.map((file) => file + "\\n").join(""));
  } else if (kind === "git" && rest === "ref" && named === "tags" && flag("--jq") === ".ref") {
    if (!tagged(name, tag)) {
      process.stdout.write('{"message":"Not Found","status":"404"}');
      fail("gh: Not Found (HTTP 404)");
    }
    process.stdout.write("refs/tags/" + tag + "\\n");
  } else if (kind === "commits") {
    if (!tagged(name, rest)) fail("gh: No commit found for SHA: " + rest + " (HTTP 422)");
    process.stdout.write(tagged(name, rest) + "\\n");
  } else if (rest === "latest" && flag("--jq") === '"\\\\(.id) \\\\(.tag_name)"') {
    const shown = latest(name);
    if (!shown) {
      process.stdout.write('{"message":"Not Found","status":"404"}');
      fail("gh: Not Found (HTTP 404)");
    }
    process.stdout.write(shown.id + " " + shown.tag + "\\n");
  } else if (kind === "releases" && flag("--method") === "PATCH" && flag("-f") === "make_latest=true") {
    const release = releases(name).find((each) => String(each.id) === rest);
    if (!release) fail("gh: Not Found (HTTP 404)");
    if (!release.prerelease) markLatest(name, release.tag);
  } else if (kind === "releases?per_page=100" && args.includes("--paginate")) {
    const full = releases(name).filter((release) => !release.prerelease);
    process.stdout.write(full.map((release) => release.tag + "\\n").join(""));
  } else fail("unexpected gh call: " + args.join(" "));
  process.exit(0);
}
const [, verb, tag] = args;
const dir = releaseDir(flag("--repo"), tag);
const exists = fs.existsSync(path.join(dir, ".release.json"));
const assets = () => (exists ? fs.readdirSync(dir).filter((name) => name !== ".release.json") : []);
const refused = refusal(flag("--repo"));
if (refused && verb !== "create") fail("release not found");
if (refused) fail("HTTP " + refused[0] + ": " + refused[1] + " (https://api.github.com/repos/" + flag("--repo") + "/releases)");
if (verb === "create") {
  const tries = path.join(state, "creates." + flag("--repo").replace("/", "__") + "." + tag);
  const tried = fs.existsSync(tries) ? Number(fs.readFileSync(tries, "utf8")) : 0;
  fs.writeFileSync(tries, String(tried + 1));
  const serverError = (process.env.STANDIN_GH_CREATE_ERRORS ?? "").split(",")[tried];
  if (exists) fail("a release with the same tag name already exists");
  const named = flag("--target");
  const held = tagged(flag("--repo"), tag);
  if (args.includes("--verify-tag") && !held)
    fail("tag " + tag + " doesn't exist in the repo " + flag("--repo") + ", aborting due to --verify-tag flag");
  if (saved("moved.json")[flag("--repo") + " " + named])
    fail("HTTP 403: Resource not accessible by integration (https://api.github.com/repos/" + flag("--repo") + "/releases)");
  if (serverError !== "lost") {
    const commit = held ?? (/^[0-9a-f]{40}$/.test(named) ? named : "f".repeat(40));
    const prerelease = args.includes("--prerelease");
    record(flag("--repo"), tag, { commit, args, prerelease });
    const marks = !args.includes("--latest=false") || process.env.STANDIN_GH_CROWNS_NEW === "1";
    if (marks && !prerelease) markLatest(flag("--repo"), tag);
  }
  // What gh printed when GitHub answered release run 42122748351's create.
  if (serverError) fail("HTTP 500 (https://api.github.com/repos/" + flag("--repo") + "/releases)");
} else if (verb === "upload") {
  if (!exists) fail("release not found");
  for (const file of args.slice(3).filter((arg, at, all) => !arg.startsWith("--") && all[at - 1] !== "--repo")) {
    if (assets().includes(path.basename(file)) && !args.includes("--clobber")) fail("asset already exists");
    fs.copyFileSync(file, path.join(dir, path.basename(file)));
  }
} else if (verb === "download") {
  // Every asset any --pattern names, as gh downloads them; none is a failure.
  const named = args.flatMap((arg, at) => (args[at - 1] === "--pattern" ? [arg] : []));
  const found = assets().filter((name) => named.includes(name));
  if (found.length === 0) fail("no assets match the file pattern");
  for (const name of found) fs.copyFileSync(path.join(dir, name), path.join(flag("--dir"), name));
} else fail("unexpected gh call: " + args.join(" "));
`,
  );
  chmodSync(join(bin, "gh"), 0o755);

  /** Refuses requests for `repos` from now on, as the stand-in's own words say. */
  const refuse = (repos: string[], next: GitHubAnswer[]) => {
    const clock = join(state, "clock");
    const started = Math.floor(Date.now() / 1000);
    writeFileSync(clock, String(started));
    writeFileSync(join(state, "started"), String(started));
    writeFileSync(join(state, "answers.json"), JSON.stringify({ repos, next, until: 0 }));
    // Two places waiting at once both wake at the later of their two times.
    const program = (name: string, lines: string[]) =>
      writeFileSync(join(bin, name), ["#!/bin/bash", ...lines, ""].join("\n"), { mode: 0o755 });
    program("date", [`[[ "$*" == +%s ]] || exec /bin/date "$@"`, `cat "${clock}"`]);
    program("sleep", [
      `UNTIL=$(($(cat "${clock}") + $1))`,
      `echo "$UNTIL" > "${clock}.$$"`,
      `if (($(cat "${clock}") < UNTIL)); then mv "${clock}.$$" "${clock}"; else rm "${clock}.$$"; fi`,
    ]);
  };
  /** Seconds waited since `refuse`. */
  const waited = () =>
    Number(readFileSync(join(state, "clock"), "utf8")) -
    Number(readFileSync(join(state, "started"), "utf8"));
  /** The requests GitHub refused since `refuse`, each with the seconds waited before it. */
  const refusals = () =>
    existsSync(join(state, "refused.jsonl"))
      ? readFileSync(join(state, "refused.jsonl"), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as { at: number; kind: GitHubAnswer["kind"] })
          .map(({ at, kind }) => ({
            kind,
            after: at - Number(readFileSync(join(state, "started"), "utf8")),
          }))
      : [];

  const zip = (version: string, build: string) => {
    const folder = scratchDir("infinitary-release-zip-");
    const file = join(folder, `Infinitary-${version}-universal.zip`);
    writeFileSync(file, `${version} ${build}`);
    return file;
  };

  /**
   * Seeds an already published release, as an earlier attempt or another
   * product left it; `marked` makes it the release marked latest.
   */
  const seed = (
    repo: string,
    tag: string,
    commit: string,
    files: Record<string, string>,
    { prerelease = false, marked = false } = {},
  ) => {
    const release = join(state, repo.replace("/", "__"), tag);
    mkdirSync(release, { recursive: true });
    const counter = join(state, "counter");
    const order = (existsSync(counter) ? Number(readFileSync(counter, "utf8")) : 0) + 1;
    writeFileSync(counter, String(order));
    writeFileSync(
      join(release, ".release.json"),
      JSON.stringify({ id: 1000 + order, order, prerelease, commit, args: ["seeded"] }),
    );
    if (marked) writeFileSync(join(state, repo.replace("/", "__"), ".latest"), tag);
    for (const [name, content] of Object.entries(files))
      writeFileSync(join(release, name), content);
  };

  const save = (name: string, key: string, value: unknown) => {
    const file = join(state, name);
    const held = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as object) : {};
    writeFileSync(file, JSON.stringify({ ...held, [key]: value }));
  };
  const tag = (repo: string, name: string, commit: string) =>
    save("tags.json", `${repo} ${name}`, commit);
  const moveWorkflows = (repo: string, commit: string) =>
    save("moved.json", `${repo} ${commit}`, true);

  type Publication = [
    mode: "adopt" | "match",
    repo: string,
    tag: string,
    file: string,
    extra: Record<string, string> & { PRERELEASE: "true" | "false" },
  ];
  /** One run of the release's script as release.yml starts it, and what it wrote for later steps. */
  const publication = (...[mode, repo, tag, file, extra]: Publication) => {
    const work = scratchDir("infinitary-release-work-");
    const notes = join(work, "notes.md");
    writeFileSync(notes, "notes\n");
    const output = join(work, "output");
    writeFileSync(output, "");
    const env: NodeJS.ProcessEnv = {
      ...baseEnv(dir),
      PATH: `${bin}:${process.env.PATH}`,
      WORK: work,
      GITHUB_OUTPUT: output,
      TITLE: "Infinitary",
      NOTES_FILE: notes,
      TARGET: COMMIT,
      SOURCE_COMMIT: COMMIT,
      ...extra,
    };
    const outputs = () =>
      Object.fromEntries(
        readFileSync(output, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
      );
    return {
      script: join(root, "scripts", "publish-release-asset.sh"),
      args: [mode, repo, tag, file],
      env,
      outputs,
    };
  };
  const run = (...given: Publication) => {
    const { script, args, env, outputs } = publication(...given);
    const result = spawnSync(script, args, { env, encoding: "utf8" });
    return { status: result.status, stderr: result.stderr, outputs: outputs() };
  };
  /**
   * `run` beside others, for a check of many cases. A script that never ends is
   * stopped within the test's own time, so it cannot outlive its stand-ins.
   */
  const runBeside = async (...given: Publication) => {
    const { script, args, env, outputs } = publication(...given);
    const ended = await new Promise<{ status: number; stderr: string }>((done) => {
      const child = execFile(script, args, { env, timeout: 20_000 }, (_error, _stdout, stderr) =>
        done({ status: child.exitCode ?? -1, stderr }),
      );
    });
    return { ...ended, outputs: outputs() };
  };

  const published = (repo: string, tag: string) => {
    const release = join(state, repo.replace("/", "__"), tag);
    return existsSync(release)
      ? Object.fromEntries(
          readdirSync(release)
            .filter((name) => name !== ".release.json")
            .map((name) => [name, readFileSync(join(release, name), "utf8")]),
        )
      : null;
  };
  /** A release's assets as bytes, for binary files `published` would decode. */
  const publishedBytes = (repo: string, tag: string) => {
    const release = join(state, repo.replace("/", "__"), tag);
    return existsSync(release)
      ? Object.fromEntries(
          readdirSync(release)
            .filter((name) => name !== ".release.json")
            .map((name) => [name, readFileSync(join(release, name))]),
        )
      : null;
  };
  const created = (repo: string, tag: string) =>
    (
      JSON.parse(
        readFileSync(join(state, repo.replace("/", "__"), tag, ".release.json"), "utf8"),
      ) as { args: string[] }
    ).args;
  const calls = () =>
    existsSync(join(state, "calls.jsonl"))
      ? readFileSync(join(state, "calls.jsonl"), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as string[])
      : [];
  /** Runs the stand-in `gh` directly, the way a person at the repository would. */
  const gh = (...args: string[]) =>
    spawnSync(join(bin, "gh"), args, { env: baseEnv(dir), encoding: "utf8" });
  const latest = (repo: string) => {
    const shown = gh("api", `repos/${repo}/releases/latest`, "--jq", '"\\(.id) \\(.tag_name)"');
    return shown.status === 0 ? shown.stdout.trim().split(" ")[1] : null;
  };
  return {
    bin,
    zip,
    seed,
    tag,
    moveWorkflows,
    run,
    runBeside,
    refuse,
    waited,
    refusals,
    published,
    publishedBytes,
    created,
    calls,
    gh,
    latest,
  };
}
