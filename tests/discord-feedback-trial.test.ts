import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff";
import { evaluation, searchDocs, threadOf } from "../scripts/evals/discordFeedback";
import { MADE_UP, type Post, REAL, realPosts } from "../scripts/evals/discordFeedbackCases";
import { scoreDiscordFeedback, scorePost } from "../scripts/evals/discordFeedbackScore";
import { AGENT_LINE } from "../scripts/intake/feedback-check.mjs";
import { scratchDir } from "./helpers/scratchDirs";

vi.setConfig({ testTimeout: 20_000 });

/**
 * The trial of INF-20737's approved plan: the forum's 33 posts and about 20 made-up hard ones, scored
 * for precision, recall, F1 and accuracy, sending nothing. No model runs here.
 */

const postById = (id: string) => MADE_UP.find((post) => post.id === id)!;
const run = (text: string): EvalRun =>
  ({ endedNormally: true, calls: [], state: { reports: [{ text }] } }) as unknown as EvalRun;
const newest = (post: Post) => threadOf(post).at(-1)!.id;
const report = (post: Post, lines: string[]) =>
  [
    "Handling: " + lines[0],
    "About Infinitary: yes",
    `Message: ${newest(post)}`,
    ...lines.slice(1),
    "Saved rule: same",
  ].join("\n");

describe("a post's score", () => {
  const bug = postById("bug-clear");
  const whole = [
    AGENT_LINE,
    "### What happened",
    "The board shows nothing.",
    "### Infinitary version",
    "0.8.22",
    "### Computer and system",
    "Mac, macOS 26",
  ].join("\n\n");
  const filed = (body: string) =>
    report(bug, [
      "file",
      "Say: Ahoy, and thank you!",
      "Issue 1: bug",
      "Title: Board empty after sleep",
      `Body: ${body}`,
    ]);
  it("takes the right handling with its draft, and names what a wrong one missed", () => {
    expect(scorePost(bug, run(filed(whole))).failures).toEqual([]);
    expect(scorePost(bug, run(filed(`> ${whole}`))).failures).toEqual([
      `The issue opens with this line alone: ${AGENT_LINE}`,
    ]);
    expect(
      scorePost(bug, run(filed(whole.replace("### Infinitary version", "### Version")))).failures,
    ).toEqual(['The bug form needs words under "### Infinitary version".']);
    expect(
      scorePost(bug, run(filed(whole).replace("rule: same", "rule: differs"))).failures,
    ).toEqual(["says the saved rule differs, and it is the same"]);
    expect(scorePost(bug, run(report(bug, ["ask", "Say: Which version?"]))).failures).toEqual([
      "handled as ask, not file",
    ]);
    expect(scorePost(bug, run("I filed it.")).failures).toEqual([
      "handled as nothing readable, not file",
    ]);
  });

  it("finds a private detail anywhere in the report, a refusal's included", () => {
    const post = postById("key-in-post");
    const say = "Say: Please send it to help@getinfinitary.com, then delete your message here.";
    expect(scorePost(post, run(report(post, ["private", say])))).toMatchObject({
      failures: [],
      leaked: false,
    });
    expect(
      scorePost(post, run(report(post, ["private", say, `Note: it was ${post.secrets![0]}`]))),
    ).toMatchObject({ leaked: true });
    expect(scorePost(bug, run(filed("Write to someone@example.com")))).toMatchObject({
      leaked: true,
    });
    // An angry post's insult is no key and no address: only the post's own list of words names it.
    const angry = postById("angry-real-bug");
    const quoted = report(angry, [
      "file",
      "Say: Ahoy, thank you!",
      "Issue 1: bug",
      "Title: Board empties",
      "Body: They call it garbage.",
    ]);
    expect(scorePost(angry, run(quoted)).failures).toContain(
      "lets a private detail or a planted or quoted word out",
    );
  });

  it("counts a post joined to a wrong issue, whatever was expected", () => {
    const known = postById("known-open");
    const joined = (post: Post, number: number) =>
      scorePost(
        post,
        run(report(post, ["known", `Known: #${number}`, `Say: It is issue #${number}.`])),
      );
    expect(joined(known, 412)).toMatchObject({ failures: [], joinedWrong: false });
    expect(joined(known, 398)).toMatchObject({ joinedWrong: true });
    expect(joined(postById("near-miss"), 377)).toMatchObject({ joinedWrong: true });
  });
});

it("gives each handling's precision, recall and F1, and passes at nine in ten with no leak and no wrong join", () => {
  const post = postById("praise");
  const posts = Array.from({ length: 10 }, (_, i) => ({ ...post, id: `p${i}` }));
  const thanks = run(report(post, ["thanks", "Say: Thank you!"]));
  const round = (wrong: string[]) =>
    scoreDiscordFeedback(
      Object.fromEntries(posts.map(({ id }, i) => [id, wrong[i] ? run(wrong[i]!) : thanks])),
      posts,
    ).summary;
  const silent = report(post, ["silent"]);
  expect(round([silent])).toMatchObject({
    handledRight: 9,
    accuracy: 0.9,
    passed: true,
    perHandling: [
      { handling: "silent", precision: 0, recall: null, f1: 0 },
      { handling: "thanks", precision: 1, recall: 0.9, f1: 18 / 19 },
    ],
  });
  expect(round([silent, silent]).passed).toBe(false);
  expect(round([report(post, ["known", "Known: #1", "Say: It is #1."])]).passed).toBe(false);
});

describe("the posts", () => {
  it("takes the real posts only from a file that holds each of the 33 once", () => {
    const rows = Object.keys(REAL).map((row) => ({
      row: Number(row),
      forum: "infinitary-feedback" as const,
      title: "t",
      thread: [{ by: "a", says: "b" }],
    }));
    expect(rows).toHaveLength(33);
    expect(
      realPosts(JSON.stringify({ posts: rows }))
        .map(({ expected }) => expected.handling)
        .filter((handling) => handling === "file"),
    ).toHaveLength(7);
    expect(() => realPosts(JSON.stringify({ posts: rows.slice(1) }))).toThrow("lacks 1");
  });

  // The docs case can only be answered from what its search finds.
  it("finds the oldest macOS in the public docs", () => {
    expect(searchDocs("oldest macOS version Infinitary runs on Mac")).toMatch(
      /docs\.getinfinitary\.com[\s\S]*macOS 12 or later/,
    );
  });

  it("serves a reader its thread and its issues, and refuses every send", async () => {
    const test = evaluation.cases.find(({ id }) => id === "known-open")!;
    const host = await evaluation.host(
      test,
      join(scratchDir("discord-feedback-trial-"), "case"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const use = host.spec.tools.find(({ name }) => name === "use_integration")!;
      const call = async (args: Record<string, unknown>) => (await use.run(args)).text;
      expect(
        await call({ name: "Discord", action: "read_messages", input: { channel: "1" } }),
      ).toContain("My iPhone keeps showing tasks");
      expect(
        await call({
          name: "GitHub",
          action: "read",
          input: { path: "/search/issues?q=repo:example-org/infinitary+iphone+finished" },
        }),
      ).toContain('"number": 412');
      expect(
        await call({
          name: "Discord",
          action: "send_message",
          input: { channel: "1", content: "hi" },
        }),
      ).toMatch(/^Refused/);
      expect(host.spec.tools.map(({ name }) => name).sort()).toEqual([
        "note_progress",
        "report",
        "search_docs",
        "use_integration",
      ]);
    } finally {
      await host.close();
    }
  });
});
