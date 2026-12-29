import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Core } from "@core/index";
import { seedTask } from "@core/tasks/seedTask";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { NOTES_KEY_VARIABLE, publishNotes, SAMPLE_NOTES } from "./mcpStandIn";

/** The connection the phone's give hands the token to. */
const GIVEN = "Notes";

/**
 * The home's side of the phone check's secret uses (ios/Infinitary/InfinitaryUITests/PhoneJourney.swift,
 * `testSecretsApprovals`): the home's task reads the kept calendar sign-in through the calendar broker, and, for
 * INF-10968's plan, part 2 (docs/secrets.md, "Uses that wait together"), three tasks each run a script with it at once,
 * so their uses share one Secrets card. Each run notes its row once it has the key; `rows` lists the rows that ran.
 * For INF-10968's plan, part 3 (docs/secrets.md, "Allow for this task"), one task runs one script seven times: the
 * first run's card is answered on the phone, and `series` lists the runs that had the key.
 * For INF-17632 (docs/secrets.md, "Handing a kept secret to a connection"), the task asks to give the calendar token to
 * the notes stand-in's connection, a program that starts only with it, so a connection in good health had the key.
 */
export function phoneSecretUses(
  core: Core,
  task: string,
  root: string,
  token: string,
  within: (promise: Promise<void>, failure: string) => Promise<void>,
) {
  const ran = join(root, "secret-rows-ran");
  const seriesRan = join(root, "secret-series-ran");
  const seriesFolder = join(root, "secret-series");
  const SERIES_TASK = "phone-series";
  const runSeries = (n: number) =>
    core.services.secrets.commandFor({ task: SERIES_TASK }).inject({
      id: `phone-series-${n}`,
      reason: "Upload the nightly builds",
      cwd: seriesFolder,
      argv: ["/bin/sh", "upload.sh", `--series-${n}`],
      env: { KEY: "calendar" },
    });
  let reads = 0;
  let asked: string | undefined;
  let rows: string[] = [];
  const cardTitle = async (request: string) =>
    (await core.dispatch("inf:cards:list", [])).find(
      (card) => card.id === `card-secrets-use-${request}`,
    )?.title ?? null;
  const endedAll = async (requests: string[]) => {
    const { history } = await core.services.secrets.view();
    return requests.every((request) =>
      history.some(
        (item) => item.request === request && !["waiting", "executing"].includes(item.state),
      ),
    );
  };
  /** Resolves once every request ended on this computer, as Secrets says when each use ends. */
  const waitEnded = async (requests: string[], failure: string) => {
    let stop = () => {};
    const all = new Promise<void>((resolve) => {
      stop = core.events.subscribe((channel) => {
        if (channel === "inf:secrets:changed")
          void endedAll(requests).then((done) => done && resolve());
      });
    });
    try {
      if (!(await endedAll(requests))) await within(all, failure);
    } finally {
      stop();
    }
  };
  /** Each series run's script that ran with the key, sorted: runs 2-7 start once the run before began, so two can note in either order. */
  const series = () =>
    existsSync(seriesRan) ? readFileSync(seriesRan, "utf8").trim().split("\n").sort() : [];
  const routes: Record<string, () => Promise<unknown>> = {
    "POST secrets-request": async () => {
      reads += 1;
      const receipt = await core.services.secrets.broker(
        {
          id: `phone-read-${reads}`,
          reason: "Read my next planning meeting",
          broker: "calendar",
          input: { calendar: "primary" },
        },
        task,
      );
      asked = receipt.request;
      // The approval card names the secret and the task that asked; read it from the card itself.
      return {
        request: receipt.request,
        state: receipt.state,
        title: await cardTitle(receipt.request),
      };
    },
    "POST secrets-request-rows": async () => {
      const folder = join(root, "secret-rows");
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "upload.sh"), `test -n "$KEY" && echo "$1" >> "${ran}"\n`);
      const requests: string[] = [];
      for (const row of [1, 2, 3]) {
        const asking = seedTask(core.services.tasks, {
          id: `phone-rows-${row}`,
          title: `Upload nightly build ${row}`,
          status: "queued",
          startPolicy: "on-request",
        });
        const receipt = await core.services.secrets.commandFor({ task: asking.id }).inject({
          id: `phone-rows-${row}`,
          reason: asking.title,
          cwd: folder,
          argv: ["/bin/sh", "upload.sh", `--row-${row}`],
          env: { KEY: "calendar" },
        });
        requests.push(receipt.request);
      }
      rows = requests;
      return { requests, title: await cardTitle(requests[0] ?? "") };
    },
    // A give of the kept token to a connection whose service has begun to need it; `pass` names the card's one Allow.
    "POST secrets-give": async () => {
      const book = join(root, "notes.json");
      const standIn = join(process.cwd(), "tests/helpers/mcpStandIn.ts");
      publishNotes(book, { notes: SAMPLE_NOTES });
      await core.services.integrations.add("mcp", {
        name: GIVEN,
        runs: `'${process.execPath}' '${standIn}' stdio modern '${book}'`,
      });
      publishNotes(book, { notes: SAMPLE_NOTES, key: token });
      const answer = await core.services.secrets.commandFor({ task }).give?.({
        id: "phone-give",
        reason: "The notes service needs its key",
        secret: "calendar",
        to: { connection: GIVEN, variable: NOTES_KEY_VARIABLE },
      });
      const title = SECRET_GIVE_WORDS.title("Planning calendar", GIVEN);
      const card = (await core.dispatch("inf:cards:list", [])).find((one) => one.title === title);
      if (!card) throw new Error(`The give raised no card: ${JSON.stringify(answer)}`);
      asked = card.id.slice("card-secrets-use-".length);
      const pass = card.actions.find((one) => String(one.id).startsWith("allow-give:"))?.id;
      return { request: asked, state: answer?.state, title, pass };
    },
    // How the give stands for its asker, and whether the program started with the key.
    "GET secrets-give-state": async () => ({
      state: (await core.services.secrets.commandFor({ task }).giveStatus?.("phone-give"))?.state,
      health:
        core.services.integrations.view().integrations.find((one) => one.name === GIVEN)?.health ??
        null,
    }),
    // The series' first run, whose card the phone answers with Allow for this task; `pass` names that choice.
    "POST secrets-request-series": async () => {
      mkdirSync(seriesFolder, { recursive: true });
      writeFileSync(
        join(seriesFolder, "upload.sh"),
        `test -n "$KEY" && echo "$1" >> "${seriesRan}"\n`,
      );
      seedTask(core.services.tasks, {
        id: SERIES_TASK,
        title: "Upload the nightly builds",
        status: "queued",
        startPolicy: "on-request",
      });
      const receipt = await runSeries(1);
      asked = receipt.request;
      const card = (await core.dispatch("inf:cards:list", [])).find(
        (one) => one.id === `card-secrets-use-${receipt.request}`,
      );
      const pass = card?.actions.find((one) => String(one.id).startsWith("allow-task:"))?.id;
      return { request: receipt.request, state: receipt.state, title: card?.title ?? null, pass };
    },
    // The series' six later runs, once the first ran: each receipt's state, which reads started for a run that
    // needed no card, and the runs that went ahead with the key, answered once all seven ended here.
    "POST secrets-series-rest": async () => {
      const states: string[] = [];
      const requests: string[] = [];
      for (let n = 2; n <= 7; n++) {
        const receipt = await runSeries(n);
        states.push(receipt.state);
        requests.push(receipt.request);
      }
      if (states.every((state) => state !== "waiting"))
        await waitEnded(requests, "A series run did not end on this computer");
      return { states, series: series() };
    },
    // Answers once every shared-card row ended on this computer, as Secrets says when each use ends.
    "POST secrets-rows-ended": async () => {
      await waitEnded(rows, "A shared-card row did not end on this computer");
      return { ended: true };
    },
    // Answers once the newest asked use, a secrets-request use or the series' first run, ended on this computer,
    // however the phone decided it. A task's allow is kept before its first run starts, so that run's end follows it.
    "POST secrets-request-ended": async () => {
      if (!asked)
        throw new Error("No use was asked; POST secrets-request or secrets-request-series first.");
      await waitEnded([asked], "The asked use did not end on this computer");
      return { ended: true };
    },
  };
  return {
    command: (route: string) => routes[route]?.(),
    /** Each shared-card row's script that ran with the key, sorted. */
    rows: () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").sort() : []),
  };
}
