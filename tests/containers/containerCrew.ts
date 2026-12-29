import { SECRETS_USE_ENDED_LEAD } from "../../src/core/orchestrator/wakes";
import { browserShellMessages } from "../e2e/browserScript";
import type { Scenario } from "../e2e/mockProvider";
import { providerMessages, sinceLastUser } from "../e2e/providerRequest";
import type { ScriptedCall } from "../helpers/scriptedCalls";

export const TITLE = "run the website's work inside its container";
export const REPORT = "The page is pushed, and its build answers inside.";
export const PAGE_TITLE = "Built inside";
export const COMMIT = "feat: the page the crewmate wrote inside";
export const BRANCH = "inf/container-journey";
/**
 * Outside every shared folder, so only the task's own container holds it. On
 * Linux the crewmate's commands run as the person's own user, not root.
 */
export const MARK = "/var/tmp/infinitary-written-inside";

/** What the crewmate's shell printed under one heading. */
export function reading(printed: string, name: string): string {
  return new RegExp(`^== ${name}\\n([\\s\\S]*?)(?=^== )`, "m").exec(printed)?.[1]?.trim() ?? "";
}

const work = (repository: string) =>
  [
    "exec 2>&1",
    `echo "== os"; uname -s; date +%s%N > ${MARK}`,
    'echo "== env"; env',
    'echo "== folder"; pwd; ls',
    "echo '<p>Written inside</p>' > page.html",
    `git add page.html && git -c user.name=Crew -c user.email=crew@localhost commit -q -m '${COMMIT}'`,
    `echo "== push"; git push '${repository}' HEAD:refs/heads/${BRANCH}`,
    `echo "== main"; git push '${repository}' HEAD:refs/heads/main`,
    'echo "== end"',
  ].join("\n");

/** Serves the mark, which this computer has no copy of. */
const server = (port: number) =>
  `exec node -e 'require("http").createServer((_, s) => { s.setHeader("content-type", "text/html"); s.end("<title>${PAGE_TITLE}</title><p>" + require("fs").readFileSync("${MARK}", "utf8") + "</p>"); }).listen(${port}, "127.0.0.1")'`;

const quoted = (words: string) => `'${words.replaceAll("'", "'\\''")}'`;
const appCommand = (command: string): ScriptedCall => ({ name: "app_command", args: { command } });

/** The task's evidence folder, as its own instructions name it. */
export const evidenceFolder = (body: string): string =>
  /\/[^\s"'`\\]+\/evidence\b/.exec(body)?.[0] ?? "";

/**
 * A crewmate that works in its container: it commits and pushes in its shell,
 * then uses the app's commands to keep a stop, open its page, which the app
 * starts inside, and report.
 */
export function containerCrew(given: {
  repository: string;
  port: number;
  /** What each finished call answered, in order. */
  answered: string[];
}): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream || !body.includes(TITLE)) return undefined;
      const { readings, pending } = browserShellMessages(providerMessages(body));
      if (pending) return { text: "" };
      const answers = readings.filter(({ role }) => role === "tool").map(({ text }) => text);
      const running = (text: string) => /^running: /m.test(text);
      const finished = answers.filter((text) => !running(text));
      given.answered.splice(0, Number.POSITIVE_INFINITY, ...finished);
      if (running(answers.at(-1) ?? "")) return { calls: [appCommand("infinitary-browser-axi")] };
      const steps: ScriptedCall[] = [
        { name: "bash", args: { command: work(given.repository) } },
        appCommand(
          `infinitary-stops-axi add --label 'keep the mark' ${quoted(`cp ${MARK} ${evidenceFolder(body)}/stopped`)}`,
        ),
        appCommand(
          `infinitary-browser-axi open http://127.0.0.1:${given.port}/ --start ${quoted(server(given.port))} --within 60`,
        ),
        appCommand(`infinitary-task-axi report --text '${REPORT}' --summary '${REPORT}'`),
      ];
      const next = steps[finished.length];
      return next ? { calls: [next] } : { text: "done" };
    };
}

export const PLACED_REPORT = "The page is written on the other computer.";
export const PLACED_COMMIT = "feat: the page written on the other computer";

/** A Claude crewmate's two shell calls and its report: what the first leaves its shell in, the second starts from. */
export const placedCrew =
  (answered: string[]): Scenario =>
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream) return undefined;
    const { readings, pending } = browserShellMessages(providerMessages(body));
    if (pending) return { text: "" };
    const finished = readings.filter(({ role }) => role === "tool").map(({ text }) => text);
    answered.splice(0, Number.POSITIVE_INFINITY, ...finished);
    const steps: ScriptedCall[] = [
      {
        name: "bash",
        args: {
          command: [
            `echo "== os"; uname -s; date +%s%N > ${MARK}`,
            "mkdir -p pages && cd pages && echo '<p>Written inside</p>' > page.html",
            "export LEFT_BEHIND=1",
            'echo "== end"',
          ].join("\n"),
        },
      },
      {
        name: "bash",
        args: {
          command: [
            'echo "== folder"; pwd; echo "== setting"; echo "$LEFT_BEHIND"',
            `git add page.html && git -c user.name=Crew -c user.email=crew@localhost commit -q -m '${PLACED_COMMIT}'`,
            'echo "== end"',
          ].join("\n"),
        },
      },
      appCommand(
        `infinitary-task-axi report --text '${PLACED_REPORT}' --summary '${PLACED_REPORT}'`,
      ),
    ];
    const next = steps[finished.length];
    return next ? { calls: [next] } : { text: "done" };
  };

/** Names the project, or the stand-in first mate files the task in the personal workspace. */
export const MOVING_TITLE = "keep the website's server up inside its container";

/** The stop a moving crewmate keeps in each container: it finds that container's own mark, or fails. */
export const markStop = (mark: string) => `server ${mark}`;

/**
 * A crewmate that marks each container it finds itself in and registers a
 * stop for it, at its start and again each time it is told it moved.
 */
export const movingCrew =
  (/** Each mark whose stop is registered. */ kept: Set<string>): Scenario =>
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(MOVING_TITLE)) return undefined;
    const { results } = sinceLastUser(body);
    if (results.length === 0)
      return {
        calls: [
          {
            name: "bash",
            args: {
              command: `[ -e ${MARK} ] || date +%s%N > ${MARK}; echo "== mark"; cat ${MARK}; echo "== end"`,
            },
          },
        ],
      };
    const mark = reading(results[0] ?? "", "mark");
    if (results.length > 1) {
      kept.add(mark);
      return { text: "The server is up." };
    }
    return {
      calls: [
        appCommand(
          `infinitary-stops-axi add --label ${quoted(markStop(mark))} ${quoted(`grep -q ${mark} ${MARK}`)}`,
        ),
      ],
    };
  };

export const SECRET_TITLE = "check the website's deploy key inside its container";
export const SECRET_REPORT = "The deploy key works inside the container.";
export const SECRET_REFERENCE = "website-deploy";
export const SECRET_VALUE = "invented-website-deploy-value";
/** The program and what it received are outside every shared folder, so only the task's own container holds them. */
const SECRET_PROGRAM = "/var/tmp/infinitary-check-key.sh";
export const SECRET_RECEIVED = "/var/tmp/infinitary-received";

/**
 * A crewmate that writes a program inside its container and asks Secrets to
 * run it there: a check first, then the ask, and once its end arrives the
 * receipt and a report. The program prints the value, as a careless one can.
 */
export const secretCrew =
  (/** What each app command answered, in order. */ answered: string[]): Scenario =>
  () => {
    const inject = (verb: string) =>
      appCommand(
        `infinitary-secrets-axi ${verb} --env ${quoted(JSON.stringify({ DEPLOY_KEY: SECRET_REFERENCE }))} ${verb === "inject" ? `--reason ${quoted(SECRET_TITLE)} --id container-proof ` : ""}-- /bin/sh ${SECRET_PROGRAM}`,
      );
    let asked = false;
    return ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream || !body.includes(SECRET_TITLE)) return undefined;
      const { user, results } = sinceLastUser(body);
      const said = results.at(-1) ?? "";
      const end = /: completed\./.test(user) && user.includes(SECRETS_USE_ENDED_LEAD);
      if (!end) {
        if (asked) {
          if (said) answered[1] = said;
          return { text: "The protected run waits." };
        }
        if (results.length === 0)
          return {
            calls: [
              {
                name: "bash",
                args: {
                  command: `printf '%s\\n' 'uname -s > ${SECRET_RECEIVED}' 'printf %s "$DEPLOY_KEY" >> ${SECRET_RECEIVED}' 'echo "$DEPLOY_KEY"' > ${SECRET_PROGRAM}`,
                },
              },
            ],
          };
        if (results.length === 1) return { calls: [inject("check")] };
        answered[0] = said;
        asked = true;
        return { calls: [inject("inject")] };
      }
      if (results.length === 0) return { calls: [appCommand("infinitary-secrets-axi")] };
      if (results.length === 1) {
        answered[2] = said;
        return {
          calls: [
            appCommand(
              `infinitary-task-axi report --text '${SECRET_REPORT}' --summary '${SECRET_REPORT}'`,
            ),
          ],
        };
      }
      return { text: "done" };
    };
  };

export const INSIDE_TITLE = "write the website's page with nothing shared";
export const INSIDE_REPORT = "The page is committed inside its container.";
export const INSIDE_COMMIT = "feat: the page kept inside the container";
export const INSIDE_PAGE = "<p>Written where nothing is shared</p>\n";
export const INSIDE_STEP = "Keep the page inside";
/** Loopback inside is the container's own, so no other test has this port. */
const INSIDE_PORT = 8123;

/**
 * A crewmate whose working copy is in its container too: its own file tools
 * write and read a page there, its shell commits it and leaves a proof in the
 * task's evidence folder, and a stop leaves another as the task closes. One
 * app command reads a plan its shell left in the temporary folder, and another
 * takes a picture its shell then reads.
 */
export const insideCrew =
  (answered: string[]): Scenario =>
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(INSIDE_TITLE)) return undefined;
    const { readings, pending } = browserShellMessages(providerMessages(body));
    if (pending) return { text: "" };
    const answers = readings.filter(({ role }) => role === "tool").map(({ text }) => text);
    const running = (text: string) => /^running: /m.test(text);
    const finished = answers.filter((text) => !running(text));
    answered.splice(0, Number.POSITIVE_INFINITY, ...finished);
    if (running(answers.at(-1) ?? "")) return { calls: [appCommand("infinitary-browser-axi")] };
    const evidence = evidenceFolder(body);
    const plan = `${evidence.slice(0, -"evidence".length)}temp/plan.json`;
    const steps: ScriptedCall[] = [
      { name: "write", args: { path: "page.html", content: INSIDE_PAGE } },
      { name: "read", args: { path: "page.html" } },
      {
        name: "bash",
        args: {
          command: [
            "exec 2>&1",
            'echo "== page"; cat page.html',
            `git add page.html && git -c user.name=Crew -c user.email=crew@localhost commit -q -m '${INSIDE_COMMIT}'`,
            `cat page.html > ${quoted(`${evidence}/proof.html`)}`,
            `echo ${quoted(JSON.stringify([{ label: INSIDE_STEP, short: "Keep", state: "current" }]))} > ${quoted(plan)}`,
            'echo "== end"',
          ].join("\n"),
        },
      },
      appCommand(`infinitary-task-axi progress --text 'Kept' --plan-json ${quoted(`@${plan}`)}`),
      appCommand(
        `infinitary-browser-axi open http://127.0.0.1:${INSIDE_PORT}/page.html --start ${quoted(`exec python3 -m http.server ${INSIDE_PORT} --bind 127.0.0.1`)} --within 60`,
      ),
      appCommand("infinitary-browser-axi screenshot page"),
      {
        name: "bash",
        args: {
          command: `echo "== picture"; head -c 4 ${quoted(`${evidence}/page.png`)} | od -An -tx1; echo "== end"`,
        },
      },
      appCommand(
        `infinitary-stops-axi add --label 'keep the page' ${quoted(`cp page.html ${quoted(`${evidence}/stopped.html`)}`)}`,
      ),
      appCommand(
        `infinitary-task-axi report --text '${INSIDE_REPORT}' --summary '${INSIDE_REPORT}'`,
      ),
    ];
    const next = steps[finished.length];
    return next ? { calls: [next] } : { text: "done" };
  };
