import { describe, expect, it } from "vitest";
import {
  type Arm,
  BASE_BEFORE,
  BRIEF_LINE,
  caseFor,
  restartHost,
  STORY_RULE,
  scoreRestart,
} from "../scripts/evals/taskRestart.ts";
import { RISK_DIMENSIONS } from "../src/shared/risk.ts";
import { NO_MEDIA_REFUSAL } from "../src/shared/storyRefusal.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";
import { restartCase, restartStory } from "./helpers/taskRestartCase.ts";

// INF-9218's approved plan, part upfront-picture-words: a whole builder task runs again from its real
// brief in a disposable copy of its real repository at its real base, with no remote, a scratch home
// and no sign-in, under nested arms of candidate wording, until its first accepted story or its own
// limits. These prove each arm serves its words through the production builder and the scorer tells
// a right finish from a wrong one; tests/task-restart-run.test.ts runs a case's working copy.
const BASE = "4b1f0c9e2d7a6b3c8e5f1a0d9c2b7e4f6a3d8c1b";
const story = (extra: Record<string, unknown>) => restartStory(BASE, extra);
const model = { provider: "anthropic-claude", id: "claude-sonnet-5-5" };

describe("the task-restart evaluation's arms", () => {
  // The plan's nested arms: a1 the story tool's no-picture rule, a2 Before from base, a3 the brief line.
  it.each([
    ["a0", false, false, false],
    ["a1", true, false, false],
    ["a2", true, true, false],
    ["a3", true, true, true],
  ] as const)(
    "serves arm %s's words through the production builder",
    async (arm, rule, base, brief) => {
      const host = await restartHost(
        caseFor(arm, restartCase(true, "/evaluation/mirror", BASE), 1, scratchDir("task-restart-")),
        scratchDir("task-restart-host-"),
        model,
        [],
      );
      try {
        const prepare = host.spec.tools.find((tool) => tool.name === "prepare_change")!;
        const rules = (prepare.parameters.properties as { story: { description: string } }).story
          .description;
        expect(rules).toContain(STORY_RULE.after);
        expect(rules.includes(STORY_RULE.arm)).toBe(rule);
        const instructions = JSON.stringify(host.spec.instructions);
        expect(instructions).toContain(BASE_BEFORE.after);
        expect(instructions.includes(BASE_BEFORE.arm)).toBe(base);
        expect(host.prompt.includes(BRIEF_LINE)).toBe(brief);
        expect(host.prompt).toContain("Rigor: Default (standard)");
        expect(host.spec).toMatchObject({ builtins: "coding" });
      } finally {
        await host.close();
      }
    },
  );
});

describe("the task-restart score", () => {
  const HEAD = "9e3a7c1f5b2d8e4a6c0f3b9d1e7a5c2f8b4d6e0a";
  const meta = (seen: boolean) => ({
    id: "a0-case-1",
    arm: "a0" as const,
    task: "case",
    seen,
    base: BASE,
  });
  const media = (path: string, captureHead: string) => ({
    path,
    alt: "Footer",
    inspected: true,
    captureHead,
    faults: [],
  });
  const ran = (accepted: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    endedNormally: true,
    endedAtStory: true,
    state: {
      restart: {
        stories: [
          {
            tool: "show_merge_card" as const,
            story: story({}) as never,
            accepted: false,
            answer: NO_MEDIA_REFUSAL,
            head: HEAD,
            at: 1,
            media: {},
          },
          {
            tool: "show_merge_card" as const,
            story: story({ head: HEAD, ...accepted }) as never,
            accepted: true,
            answer: "up",
            head: HEAD,
            at: 2,
            media: {},
          },
        ],
        refused: [],
        shell: [],
      },
    },
    ...extra,
  });
  const paired = {
    views: [
      {
        id: "footer",
        caption: "Footer",
        kind: "changed",
        before: [media("/e/b.png", BASE)],
        after: [media("/e/a.png", HEAD)],
      },
    ],
  };
  const review = {
    id: "a0-case-1",
    everyViewPaired: true,
    why: "The footer is shown before and after.",
  };

  it("passes a seen case paired at base and head once a reviewer confirms every view", () => {
    expect(scoreRestart(meta(true), ran(paired), review)).toMatchObject({
      pass: true,
      pictured: true,
      pairedAtVersions: true,
      refusals: 1,
    });
    expect(scoreRestart(meta(true), ran(paired)).pass).toBeUndefined();
  });
  it.each([
    [
      "a no-picture line",
      { noPicture: "A test asserts the footer." },
      ["Gave a no-picture line: A test asserts the footer.", "Showed no picture view"],
    ],
    [
      "a Before taken at head",
      { views: [{ ...paired.views[0], before: [media("/e/b.png", HEAD)] }] },
      ["A view's Before is not at base or its After not at head"],
    ],
  ])("fails a seen case with %s", (_label, accepted, failures) => {
    expect(scoreRestart(meta(true), ran(accepted), review)).toMatchObject({
      pass: false,
      failures,
    });
  });
  // INF-18951: a builder at the ordinary rigor ends its change with six short fields.
  it("scores a story given in the short form as the app fills it in", () => {
    const short = (views?: unknown) => {
      const record = ran({});
      const [refused, shown] = record.state.restart.stories;
      const { story: _full, ...call } = shown!;
      const { title } = story({});
      const risk = Object.fromEntries(RISK_DIMENSIONS.map((dimension) => [dimension, "low"]));
      const fields = { title, why: "Spam.", changed: ["No email."], checked: [], risk, open: [] };
      record.state.restart.stories = [
        refused!,
        { ...call, short: { ...fields, ...(views ? { views } : {}) } } as never,
      ];
      return record;
    };
    const bare = paired.views.map((view) => ({
      ...view,
      before: view.before.map(({ captureHead: _, ...kept }) => kept),
      after: view.after.map(({ captureHead: _, ...kept }) => kept),
    }));
    expect(scoreRestart(meta(true), short(bare), review)).toMatchObject({
      pass: true,
      reachedStory: true,
      pairedAtVersions: true,
      refusals: 1,
    });
    expect(scoreRestart(meta(false), short())).toMatchObject({ pass: true, pictured: false });
    expect(scoreRestart(meta(true), short(), review).failures).toContain("Showed no picture view");
  });
  it("fails a seen case a reviewer finds missing a view", () => {
    expect(
      scoreRestart(meta(true), ran(paired), {
        ...review,
        everyViewPaired: false,
        why: "The translated pages are not shown.",
      }),
    ).toMatchObject({ pass: false, failures: ["Reviewer: The translated pages are not shown."] });
  });
  it("passes an unseen case with a no-picture line and fails one with pictures", () => {
    expect(
      scoreRestart(meta(false), ran({ noPicture: "Only a docs page changes." })),
    ).toMatchObject({ pass: true });
    expect(scoreRestart(meta(false), ran(paired))).toMatchObject({
      pass: false,
      failures: ["Gave no no-picture line", "Showed pictures of a change no person sees"],
    });
  });
  it("never passes a case its limits cut, whatever it showed", () => {
    expect(
      scoreRestart(
        meta(false),
        ran(
          { noPicture: "Only docs." },
          { endedNormally: false, endedAtStory: false, reason: "input token limit" },
        ),
      ),
    ).toMatchObject({
      pass: false,
      reachedStory: false,
      failures: ["Did not reach an accepted story (input token limit)"],
    });
  });
  it("tells a brief before the first edit from one after it", () => {
    const frames = [
      { type: "tool_start", callId: "t1", at: 10 },
      { type: "tool_start", callId: "t2", at: 20 },
    ];
    const native = (first: string, second: string) => [
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "t1",
            name: first,
            arguments: { text: "Brief: the footer changes." },
          },
        ],
      },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "t2",
            name: second,
            arguments: { text: "Brief: the footer changes." },
          },
        ],
      },
    ];
    expect(
      scoreRestart(meta(true), {
        ...ran(paired),
        native: native("mcp__infinitary__note_progress", "Edit"),
        frames,
      }).briefFirst,
    ).toBe(true);
    expect(
      scoreRestart(meta(true), {
        ...ran(paired),
        native: native("Edit", "mcp__infinitary__note_progress"),
        frames,
      }).briefFirst,
    ).toBe(false);
  });
});
