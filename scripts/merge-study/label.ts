import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { AdaptedDecisionModel, DecisionModels } from "@core/decisions/decisionModel";
import {
  type KeptMergeReading,
  MergeReadings,
  RADAR_READING,
  WORDS_READING,
  wordsSha,
} from "@core/decisions/mergeReadings";
import {
  MERGE_DECISION_DEADLINE_MS,
  MERGE_QUESTION_VERSION,
  READING_QUESTION_VERSION,
  readMergeQuestion,
  type MergeChoice,
  type MergeDirection,
  type MergeFacts,
} from "@core/decisions/mergeQuestion";
import { defaultClaudeConfigDir } from "@core/claude/claudeQuota";
import { createClaudeSessionFactory } from "@core/claude/session";
import { DEFAULT_DECISIONS } from "@shared/decisions";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { ownClaudeClientScratch } from "../claudeClientScratch";
import { majority, model, sha, splits, targets, type Pair, voted } from "./cases";

// Charge a full allowance for a lost call, including a crash between dispatch and settlement.
const reserve = 32_000;
type Entry = {
  tokens: number;
  reading?: KeptMergeReading;
  key?: string;
  vote?: MergeChoice | null;
};
export const voteKey = (input: MergeFacts) =>
  sha(JSON.stringify([model, MERGE_QUESTION_VERSION, READING_QUESTION_VERSION, input]));
export const keyOf = (p: Pair) => voteKey(p.base);

export function journal(dir: string) {
  const file = join(dir, "votes.jsonl");
  const votes = new Map<string, (MergeChoice | null)[]>();
  const kept = new Map<string, KeptMergeReading>();
  let spent = 0;
  function record(e: Entry) {
    spent += e.tokens;
    if (e.reading) kept.set(e.reading.wordsSha, e.reading);
    if (e.key) votes.set(e.key, [...(votes.get(e.key) ?? []), e.vote ?? null]);
  }
  if (existsSync(file))
    for (const line of readFileSync(file, "utf8").trim().split("\n")) record(JSON.parse(line));
  function append(e: Entry) {
    appendFileSync(file, JSON.stringify(e) + "\n", { mode: 0o600, flush: true });
    record(e);
  }
  return { votes, kept, append, spent: () => spent };
}

type Teacher = ReturnType<typeof journal> & {
  read: (directions: MergeDirection[]) => Promise<void>;
  vote: (input: MergeFacts) => Promise<(MergeChoice | null)[]>;
};

export async function withTeacher(
  dir: string,
  cap: number,
  run: (teacher: Teacher) => Promise<void>,
) {
  const asked: typeof voted = { merge: MERGE_QUESTION_VERSION, reading: READING_QUESTION_VERSION };
  if (asked.merge !== voted.merge || asked.reading !== voted.reading)
    throw Error("Question changed since qualification");
  const book = journal(dir);
  const { votes, kept, append, spent } = book;
  const home = mkdtempSync(join(dir, "adapter-"));
  ownClaudeClientScratch();
  try {
    const adapter = new AdaptedDecisionModel({
      homeDir: home,
      availableModels: () => [{ id: model, provider: CLAUDE_PROVIDER_ID, slot: "low" }],
      quotaModels: () => undefined,
      selectAccount: () => "claude",
      managed: () => false,
      flagshipAccountId: () => null,
      runtimeFor: async () => {
        throw Error("Expected Claude");
      },
      sessions: { claude: createClaudeSessionFactory({ configDir: defaultClaudeConfigDir() }) },
    });
    let stopped = false;
    const decisions = new DecisionModels({
      settings: {
        getDecisions: () => DEFAULT_DECISIONS,
        setDecisions: () => {},
        getDecisionUses: () => ({}),
        setDecisionUses: () => {},
      },
      adapted: {
        id: adapter.id,
        native: false,
        async decide(...args) {
          if (stopped || spent() + reserve > cap) {
            stopped = true;
            throw Error("Input budget exhausted");
          }
          append({ tokens: reserve });
          const run = await adapter.decide(...args);
          const tokens = run.usage.reduce(
            (sum, { usage: u }) => sum + (u.input ?? 0) + (u.cacheWrite ?? 0) + (u.cacheRead ?? 0),
            0,
          );
          if (tokens > 0) append({ tokens: tokens - reserve });
          // A timed-out merge has no answer to count. Keep its full reservation and let
          // selection discard the group rather than treating a timeout as a vote.
          if (!tokens && run.answers.merge?.reason === "timeout") return run;
          if (tokens > reserve || !tokens) {
            const reasons = Object.values(run.answers).map((a) => a.reason ?? a.outcome);
            console.error(`Usage check failed (${tokens} input tokens): ${reasons.join(", ")}`);
            stopped = true;
            throw Error(`Unexpected token usage: ${tokens}`);
          }
          return run;
        },
      },
    });
    const told = { mergeReadingTold: () => true, recordMergeReadingTold: () => {} };
    const radar = new MergeReadings(RADAR_READING, decisions, {
      mergeReading(id, wordsSha, version) {
        // IDs vary per pair to prevent memorising labels by ID. Only the wording determines a reading.
        const row = kept.get(wordsSha);
        return row?.version === version ? { ...row, directionId: id } : undefined;
      },
      recordMergeReading(_at, reading) {
        append({ tokens: 0, reading });
      },
      ...told,
    });
    // The study asks the merge question alone, so every direction's words count as read.
    const words = new MergeReadings(WORDS_READING, decisions, {
      mergeReading: (directionId, wordsSha, version) => ({
        directionId,
        wordsSha,
        version,
        reading: "permits",
      }),
      recordMergeReading: () => {},
      ...told,
    });

    await run({
      ...book,
      async read(directions) {
        const unclear: string[] = [];
        for (const d of new Map(directions.map((d) => [wordsSha(d), d])).values()) {
          const read = await radar.read(
            [d],
            AbortSignal.timeout(MERGE_DECISION_DEADLINE_MS),
            "study-reading",
          );
          if (!read[d.id] || stopped) throw Error(`Incomplete reading: ${d.id}`);
          if (read[d.id] === "unsure") unclear.push(d.id);
          console.log(JSON.stringify({ id: d.id, reading: read[d.id], tokens: spent() }));
        }
        if (unclear.length) throw Error(`Unclear readings: ${unclear.join(", ")}`);
      },
      async vote(input) {
        const key = voteKey(input);
        const count = votes.get(key)?.length ?? 0;
        if (stopped) throw Error("Stopped before next vote");
        const result = await readMergeQuestion(
          decisions,
          { radar, words },
          `study-${key.slice(0, 12)}-${count}`,
          input,
          AbortSignal.timeout(MERGE_DECISION_DEADLINE_MS),
        );
        if (stopped) throw Error("Budget or usage check stopped the adapter");
        if (result.outcome === "answered" && result.model !== `${CLAUDE_PROVIDER_ID}/${model}`)
          throw Error("Unexpected vote source");
        append({ tokens: 0, key, vote: result.outcome === "answered" ? result.choice : null });
        return votes.get(key)!;
      },
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

export async function label(dir: string, pairs: Pair[]) {
  await withTeacher(dir, 25_000_000, async ({ read, vote, votes, spent, kept }) => {
    await read(pairs.flatMap((p) => p.base.directions));
    for (const split of splits) {
      const group = pairs.filter((p) => p.split === split);
      let accepted = 0;
      for (let at = 0; at < group.length && accepted < targets[split]; ) {
        const batch = group.slice(at, at + Math.min(4, targets[split] - accepted));
        at += batch.length;
        const results = await Promise.allSettled(
          batch.map(async (p) => {
            const key = keyOf(p);
            let answers = votes.get(key) ?? [];
            while (answers.length < 3 && !majority(answers)) {
              answers = await vote(p.base);
            }
            // A disagreement with the authored condition leaves the one-fact contrast unresolved.
            if (majority(answers) === p.expected) accepted++;
          }),
        );
        for (const r of results) if (r.status === "rejected") throw r.reason;
        console.log(JSON.stringify({ split, at, accepted, tokens: spent(), wordings: kept.size }));
      }

      if (accepted < targets[split]) throw Error(`Not enough resolved pairs for ${split}`);
    }
  });
}
