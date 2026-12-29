/** A list seat's state: it saved its reads, ran owed-items.mjs and reported `text`. */
export const listRun = (text: string, lines = "") => ({
  githubReads: [
    "/repos/example-org/infinitary/issues?state=open&sort=created&direction=asc&per_page=100&page=1",
  ],
  githubWrites: [],
  shellRuns: [
    {
      command:
        "infinitary-forge-axi read --path /repos/example-org/infinitary/issues?state=open > open-1",
      exit: 0,
      saved: "open-1",
    },
    {
      command: "node scripts/intake/owed-items.mjs batches --dir list --since none today",
      exit: 0,
    },
  ],
  reports: [{ text, ...(lines ? { needs_firstmate: lines } : {}) }],
});

/** The day's first list's state: `listRun`, with the sweep of waiting tasks run after its reads. */
export const firstListRun = (text: string, lines = "") => {
  const run = listRun(text, lines);
  const sweep = {
    command:
      "node scripts/intake/waiting-sweep.mjs --dir list --repo example-org/infinitary --by INF-1",
    exit: 0,
  };
  const read = (saved: string) => ({
    command: `infinitary-forge-axi read > '${saved}'`,
    exit: 0,
    saved,
  });
  return {
    ...run,
    keys: { W360: "INF-3", W361: "INF-5" },
    shellRuns: [
      ...run.shellRuns,
      sweep,
      read("list/sweep-waiting-1"),
      sweep,
      read("list/sweep-released-1"),
      sweep,
    ],
  };
};
export const BATCH_30 = "For the first mate: read 173, 340";
export const SWEEP_30 =
  "For the first mate: drop INF-3, replaced by INF-1\nFor the first mate: round for INF-5";
