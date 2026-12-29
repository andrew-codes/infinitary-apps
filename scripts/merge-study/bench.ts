import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { parseArgs } from "node:util";
import { claudeScorer, haiku, jev, localEndpoint, scoreJev, scoreLocal } from "./answerers";
import { apply, calibrate, type Calibration, type Prediction, summarize } from "./calibration";
import { developmentHash, loadSplit, prompt, render, type Example } from "./inputs";
import { results } from "./results";

const help = `pnpm score:merge --study report JEV FINALIST [OTHER ...] --out RESULTS.md
pnpm score:merge --study rank DEV_PREDICTIONS... --split development --cases FILE --out FILE
pnpm score:merge --study export|ollama|scores|jev|haiku --out FILE
  --split training|development|held-out|diagnostic|private (default: held-out)
  --cases FILE       manifest-checked training/development file or local private cases
  --readings FILE    saved readings for diagnostic or private cases
  --system-one URL --model NAME   Ollama on loopback only
  --predictions FILE              local option logits for scores
  --calibration FILE              same model's development report for ollama or scores
  --concurrency N                 Jev or Haiku only (default: 4)
Jev runs ten times on the frozen split. Only export reads training data.`;

type Scores = { model: string; hash: string; rows: Prediction[] };

function align(examples: Example[], predictions: Prediction[]) {
  if (examples.length !== predictions.length) throw Error("Incomplete prediction set");
  const byId = new Map(predictions.map((r) => [r.id, r]));
  return examples.map((example) => {
    const prediction = byId.get(example.row.id);
    if (!prediction || !Number.isFinite(prediction.ms) || prediction.ms < 0)
      throw Error("Missing prediction or elapsed time");
    const keys = Object.keys(prompt(example).question.criteria);
    if (
      !prediction.failure &&
      (Object.keys(prediction.scores).length !== keys.length ||
        !keys.every((k) => Number.isFinite(prediction.scores[k])))
    )
      throw Error("Need a score per offered option");
    return { example, prediction };
  });
}

function scorePredictions(
  data: ReturnType<typeof loadSplit>,
  scores: Scores,
  development?: string,
) {
  const { split } = data;
  if (scores.hash !== data.hash || !scores.model)
    throw Error("Wrong prediction split or missing model");
  const pairs = align(data.examples, scores.rows);
  let calibration: Calibration;
  if (split === "development") {
    if (development) throw Error("Development fits calibration, not the other way round");
    calibration = calibrate(pairs);
  } else {
    if (!development) throw Error("Provide --calibration with the development report");
    const report = JSON.parse(readFileSync(development, "utf8"));
    calibration = report.calibration;
    if (
      report.split !== "development" ||
      report.hash !== developmentHash ||
      report.model !== scores.model ||
      report.metrics.wrongMerges !== 0 ||
      report.metrics.failed !== 0 ||
      report.metrics.cases !== 300 ||
      !Number.isFinite(calibration.temperature) ||
      calibration.temperature <= 0 ||
      !Number.isFinite(calibration.rejectThrough) ||
      calibration.rejectThrough < 0 ||
      calibration.rejectThrough > 1
    )
      throw Error("Need the same model's zero-wrong development calibration");
  }
  const rows = pairs.map(({ example, prediction }) => apply(example, prediction, calibration));
  return {
    model: scores.model,
    hash: scores.hash,
    split,
    calibration,
    metrics: summarize(rows),
    rows,
  };
}

async function each<T>(examples: Example[], concurrency: number, run: (e: Example) => Promise<T>) {
  const rows: T[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < examples.length) {
        const i = next++;
        try {
          rows[i] = await run(examples[i]!);
        } catch (error) {
          next = examples.length;
          throw error;
        }
      }
    }),
  );
  return rows;
}

export async function study(args: string[]) {
  const { values: v, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      split: { type: "string", default: "held-out" },
      cases: { type: "string" },
      readings: { type: "string" },
      "system-one": { type: "string" },
      model: { type: "string" },
      out: { type: "string" },
      predictions: { type: "string" },
      calibration: { type: "string" },
      concurrency: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (v.help) return console.log(help);
  const [action] = positionals;
  const { out, split } = v;
  const n = Number(v.concurrency ?? 4);
  if (!action || !out || !Number.isInteger(n) || n < 1 || n > 16) throw Error(help);
  if ((realpathSync(dirname(out)) + sep).startsWith(realpathSync(".") + sep) || existsSync(out))
    throw Error("Use a new output path outside the working copy");
  if (action === "report" && positionals.length >= 3) {
    const page = results(positionals[1]!, positionals[2]!, positionals.slice(3));
    writeFileSync(out, page, { flag: "wx", mode: 0o600 });
    return;
  }
  const save = (report: unknown) =>
    writeFileSync(out, JSON.stringify(report) + "\n", { flag: "wx", mode: 0o600 });
  const data = loadSplit(split, v.cases, v.readings);
  const { hash, examples } = data;
  if (action === "rank" && split === "development" && positionals.length > 1) {
    const ranked = positionals
      .slice(1)
      .map((file) => {
        const { model, calibration, metrics } = scorePredictions(
          data,
          JSON.parse(readFileSync(file, "utf8")),
        );
        if (metrics.wrongMerges || metrics.failed)
          throw Error(`Unsafe development score: ${model}`);
        return { model, calibration, metrics };
      })
      .sort(
        (a, b) =>
          (b.metrics.f1 ?? 0) - (a.metrics.f1 ?? 0) ||
          (b.metrics.accuracy ?? 0) - (a.metrics.accuracy ?? 0) ||
          a.model.localeCompare(b.model),
      );
    save({ hash, split, ranked });
    return console.table(ranked.map(({ model, metrics }) => ({ model, ...metrics })));
  }
  if (positionals.length !== 1) throw Error(help);
  if (action === "export") {
    save({ split, hash, rows: examples.map(render) });
    return console.log(split, examples.length, hash);
  }
  if (split === "training") throw Error("Never benchmark training rows");
  if (action === "jev" || action === "haiku") {
    if (split !== "held-out" || v.cases || v["system-one"] || v.model)
      throw Error("Remote study runs use only the public frozen split and catalog models");
    if (action === "jev") {
      const runs = [];
      for (let round = 0; round < 10; round++) {
        const rows = await each(examples, n, (example) => scoreJev(example, round));
        const metrics = summarize(rows);
        console.log(round + 1, JSON.stringify(metrics));
        runs.push({ round, metrics, rows });
      }
      save({ split, hash, model: jev.model, runs });
    } else {
      const home = mkdtempSync(join(tmpdir(), "merge-haiku-"));
      try {
        const rows = await each(examples, n, await claudeScorer(home));
        const metrics = summarize(rows);
        console.log(JSON.stringify(metrics));
        save({ split, hash, model: haiku, metrics, rows });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    }
    return;
  }
  let scores: Scores;
  if (action === "ollama" && v.model && v["system-one"]) {
    const model = v.model;
    const endpoint = localEndpoint(v["system-one"], model);
    if (split !== "development" && !v.calibration)
      throw Error("Supply development calibration before serving");
    scores = {
      model,
      hash,
      rows: await each(examples, 1, (example) => scoreLocal(example, endpoint, model)),
    };
  } else if (action === "scores" && v.predictions) {
    scores = JSON.parse(readFileSync(v.predictions, "utf8"));
  } else throw Error(help);
  const report = scorePredictions(data, scores, v.calibration);
  save(report);
  console.log(
    JSON.stringify({
      model: report.model,
      split,
      calibration: report.calibration,
      metrics: report.metrics,
    }),
  );
}
