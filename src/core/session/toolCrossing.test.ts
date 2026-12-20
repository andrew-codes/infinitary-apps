import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkInvokeChannel } from "@shared/ipc";
import { workRequests } from "@shared/work";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "../helper/placedTasks";
import { type TaskAsks, toolCallbacks } from "../helper/toolCallbacks";
import { answerCall, type CallbackReach, type CallingTask } from "../placed/placedCallbacks";
import type { CrewmateToolDelegate } from "./tools";

const TASK = "task-crossing";
const EVERY_CHANGE = [
  "followup-build-rows",
  "report-waits-on",
  "tasks-tag",
  "tasks-side-effect",
  "task-markers",
];

/**
 * A computer that runs work, asking a home over the wire: each request is
 * parsed by its declared schema as the connection parses it, then answered
 * by the home's own `answerCall` with the home's callbacks.
 */
function crossing(
  home: Partial<CrewmateToolDelegate>,
  homeChanges: readonly string[],
  // A stand-in home that takes each proof piece, for a report that sends proof before it.
  takesMedia = false,
) {
  const asked: WorkInvokeChannel[] = [];
  const placed = {
    task: TASK,
    deviceId: "work-computer",
    ledger: { begin: () => {} },
    live: async () => ({ callbacks: home }),
  } as unknown as CallingTask;
  const asks: TaskAsks = {
    task: TASK,
    call: async (channel, fields) => {
      asked.push(channel);
      if (takesMedia && channel === "inf:work:media") return undefined as never;
      const [request] = workRequests[channel as keyof typeof workRequests].request.parse([
        { task: TASK, ...fields },
      ]);
      const home = { host: () => undefined } as unknown as CallbackReach;
      return answerCall(home, placed, channel, request as Record<string, unknown>);
    },
    withDeadline: (_channel, run, toolSignal) => run(toolSignal ?? new AbortController().signal),
    log: () => {},
  };
  const tasks = new PlacedTasks(scratchDir("infinitary-tool-crossing-"));
  return {
    asked,
    tasks,
    computer: toolCallbacks(asks, tasks.ensure(TASK), { tasks, homeChanges: () => homeChanges }),
  };
}

describe("a crewmate tool on a computer that runs work", () => {
  // INF-8661's plan, part 8: file_followup carries issue and startAs, so the
  // home, not the wire, decides whether a task may give them.
  it("brings a follow-up's issue and how it starts to the home's file_followup", async () => {
    const heard: unknown[] = [];
    const { computer } = crossing(
      {
        onFollowup: (input) => {
          heard.push(input);
          return "Filed INF-9120.";
        },
      },
      EVERY_CHANGE,
    );
    const followup = {
      title: "Reproduce the sign-in loop on Safari",
      goal: "Safari signs in once and lands on the dashboard",
      why: "Issue 412 reports a sign-in loop on Safari 18 after the cookie change",
      issue: 412,
      startAs: "reproduce" as const,
    };

    expect(await computer.onFollowup?.(followup)).toBe("Filed INF-9120.");
    expect(heard).toEqual([followup]);
  });

  // INF-13224's plan, part task-short-title: a follow-up or program filed on a
  // computer that runs work keeps the short title its crewmate wrote.
  it("brings a follow-up's and a program's short title to the home", async () => {
    const heard: unknown[] = [];
    const { computer } = crossing(
      {
        onFollowup: (input) => {
          heard.push(input);
          return "Filed INF-9121.";
        },
        onStartProgram: (input) => {
          heard.push(input);
          return "Started program INF-9122.";
        },
      },
      EVERY_CHANGE,
    );
    const followup = {
      title: "Name the meter's unit in its label",
      shortTitle: "Meter unit",
      goal: "The meter's label names its unit.",
      why: "The label shows a bare number.",
    };
    const program = {
      title: "Cap each renderer",
      shortTitle: "Renderer caps",
      goal: "Cap the result each renderer draws at 4 KiB.",
      script: 'return await task("Cap the meter.");',
      bound: 1,
    };

    expect(await computer.onFollowup?.(followup)).toBe("Filed INF-9121.");
    expect(await computer.onStartProgram?.(program)).toBe("Started program INF-9122.");
    expect(heard).toEqual([followup, program]);
  });

  // The coverage check (`PlacedToolFieldCoverage`) found report's waits_on
  // dropped the same way: the home took the report with no wait recorded.
  it("brings a report's waits_on to the home's report", async () => {
    const heard: unknown[][] = [];
    const { computer } = crossing(
      {
        onReport: (...args) => {
          heard.push(args.slice(0, 3));
          return "Report kept.";
        },
      },
      EVERY_CHANGE,
    );

    expect(
      await computer.onReport?.("Blocked on the schema migration.", "Waits on the migration", {
        waitsOn: ["INF-8802"],
      }),
    ).toBe("Report kept.");
    expect(heard).toEqual([
      ["Blocked on the schema migration.", "Waits on the migration", { waitsOn: ["INF-8802"] }],
    ]);
  });

  // And the tasks tool's tag filter: the home answered any tag's name as first_tag.
  it("brings a tasks query's tag filter to the home's tasks", async () => {
    const heard: unknown[] = [];
    const { computer } = crossing(
      {
        onQueryTasks: (input) => {
          heard.push(input);
          return { rows: [], total: 0 };
        },
      },
      EVERY_CHANGE,
    );

    expect(await computer.onQueryTasks?.({ key: "INF-8730", tag: "^desktop-v" })).toEqual({
      rows: [],
      total: 0,
    });
    expect(heard).toEqual([{ key: "INF-8730", tag: "^desktop-v" }]);
  });

  // INF-9156: the side_effect filter crosses whole, so the home lists only waiting tasks.
  it("brings a tasks query's side_effect filter to the home's tasks", async () => {
    const heard: unknown[] = [];
    const { computer } = crossing(
      {
        onQueryTasks: (input) => {
          heard.push(input);
          return { rows: [], total: 0 };
        },
      },
      EVERY_CHANGE,
    );

    await computer.onQueryTasks?.({ status: "open", side_effect: true });
    expect(heard).toEqual([{ status: "open", side_effect: true }]);
  });

  // INF-16593's plan, part task-markers: a follow-up's markers and the tasks
  // tool's marker filters cross whole, so the home files and lists by them.
  it("brings a follow-up's markers and a tasks query's marker filters to the home", async () => {
    const heard: unknown[] = [];
    const { computer } = crossing(
      {
        onFollowup: (input) => {
          heard.push(input);
          return "Filed INF-16702.";
        },
        onQueryTasks: (input) => {
          heard.push(input);
          return { rows: [], total: 0 };
        },
      },
      EVERY_CHANGE,
    );

    await computer.onFollowup?.({
      title: "Count long presses once",
      goal: "A long press counts once.",
      why: "Issue 2065",
      markers: ["item:2065"],
    });
    await computer.onQueryTasks?.({ marker: "item:2065" });
    await computer.onQueryTasks?.({ marker_prefix: "item:", status: "live" });
    expect(heard).toEqual([
      expect.objectContaining({ markers: ["item:2065"] }),
      { marker: "item:2065" },
      { marker_prefix: "item:", status: "live" },
    ]);
  });

  // docs/helper.md, "A crewmate tool there": a binding's members cross by
  // their dotted slot, and the home calls each on its own binding.
  it("brings a knowledge read and record to the home's knowledge binding, each on that binding", async () => {
    class HomeKnowledge {
      readonly heard: [string, unknown][] = [];
      read(input: unknown) {
        this.heard.push(["read", input]);
        return "c-17 Release cadence: an alpha every weekday.";
      }
      record(input: unknown) {
        this.heard.push(["record", input]);
        return "Published f-204.";
      }
    }
    const knowledge = new HomeKnowledge();
    const { computer, asked } = crossing({ knowledge }, EVERY_CHANGE);
    const search = { action: "search" as const, query: "release cadence", scope: "captain" };
    const finding = {
      action: "publish" as const,
      requestId: "rk-5d1c",
      kind: "finding" as const,
      statement: "Alphas ship every weekday from main.",
      basis: "observation" as const,
      about: ["c-17"],
    };

    expect(await computer.knowledge?.read(search)).toBe(
      "c-17 Release cadence: an alpha every weekday.",
    );
    expect(await computer.knowledge?.record(finding)).toBe("Published f-204.");
    expect(asked).toEqual(["inf:work:knowledge", "inf:work:record-knowledge"]);
    expect(knowledge.heard).toEqual([
      ["read", search],
      ["record", finding],
    ]);
  });

  // A request whose callback takes its own fields as one object: the home
  // hears those fields, never the request's task or call id.
  it("brings close_card's own fields to the home, without the request's task or call id", async () => {
    const heard: unknown[] = [];
    const { computer } = crossing(
      {
        onCloseCard: (input) => {
          heard.push(input);
          return "Closed card-3f2a.";
        },
      },
      EVERY_CHANGE,
    );

    expect(
      await computer.onCloseCard?.({ cardId: "card-3f2a", reason: "The release shipped." }),
    ).toBe("Closed card-3f2a.");
    expect(heard).toEqual([{ cardId: "card-3f2a", reason: "The release shipped." }]);
  });

  // fenced-reader.md: an unsafe data reader held on a computer that runs work
  // is served integrations, use_integration and web_read there, each asked of
  // the home, which answers under the reader's own rules.
  it("brings a reader's integrations, use_integration and web_read to the home's answers", async () => {
    const heard: [string, unknown][] = [];
    const { computer, asked } = crossing(
      {
        onIntegrations: async (input) => {
          heard.push(["integrations", input]);
          return "linear: list_issues (Asks you), get_issue (Always allowed)";
        },
        onUseIntegration: async (input) => {
          heard.push(["use_integration", input]);
          return "ENG-412 Sign-in loop on Safari 18: open, assigned to nobody.";
        },
        onWebRead: async (input) => {
          heard.push(["web_read", input]);
          return "Part 2 of 3: Safari 18 blocks third-party cookies by default.";
        },
      },
      EVERY_CHANGE,
    );
    const use = {
      name: "linear",
      action: "get_issue",
      input: { id: "ENG-412" },
      reason: "Read the issue the reader was asked about",
    };
    const page = { url: "https://webkit.org/blog/cookies", part: 2 };

    expect(await computer.onIntegrations?.({ name: "linear" })).toBe(
      "linear: list_issues (Asks you), get_issue (Always allowed)",
    );
    expect(await computer.onUseIntegration?.(use)).toBe(
      "ENG-412 Sign-in loop on Safari 18: open, assigned to nobody.",
    );
    expect(await computer.onWebRead?.(page)).toBe(
      "Part 2 of 3: Safari 18 blocks third-party cookies by default.",
    );
    expect(asked).toEqual([
      "inf:work:reader-integrations",
      "inf:work:reader-use-integration",
      "inf:work:web-read",
    ]);
    expect(heard).toEqual([
      ["integrations", { name: "linear" }],
      ["use_integration", use],
      ["web_read", page],
    ]);
  });

  // followup-build-rows.md, followup-offer.md, report-waits-on.md, tasks-tag.md, tasks-side-effect.md: a home without
  // the change would drop the field and act as if it were never given.
  it("refuses each newly carried field to an older home without asking it", async () => {
    const { computer, asked } = crossing(
      {
        onFollowup: () => "Filed.",
        onReport: () => "Report kept.",
        onQueryTasks: () => ({ rows: [], total: 0 }),
      },
      [],
    );

    expect(
      await computer.onFollowup?.({ title: "Reproduce", goal: "Done", why: "Issue", issue: 412 }),
    ).toBe(
      "Refused: the computer where your first mate lives runs an older Infinitary that does not take this follow-up's issue or offer. Nothing was filed.",
    );
    expect(
      await computer.onFollowup?.({ title: "Plan", goal: "Done", why: "Issue", offer: "plan" }),
    ).toBe(
      "Refused: the computer where your first mate lives runs an older Infinitary that does not take this follow-up's issue or offer. Nothing was filed.",
    );
    expect(await computer.onReport?.("Blocked.", undefined, { waitsOn: ["INF-8802"] })).toBe(
      "Refused: the computer where your first mate lives runs an older Infinitary that cannot keep a report's waits_on. Nothing was reported; report again without waits_on and name the tasks in your text.",
    );
    await expect(
      Promise.resolve().then(() => computer.onQueryTasks?.({ key: "INF-8730", tag: "^desktop-v" })),
    ).rejects.toThrow(
      "the computer where your first mate lives runs an older Infinitary that cannot filter first_tag by tag.",
    );
    await expect(
      Promise.resolve().then(() => computer.onQueryTasks?.({ status: "open", side_effect: true })),
    ).rejects.toThrow(
      "the computer where your first mate lives runs an older Infinitary that cannot list tasks by side_effect.",
    );
    expect(
      await computer.onFollowup?.({
        title: "Reproduce",
        goal: "Done",
        why: "Issue",
        markers: ["item:412"],
      }),
    ).toBe(
      "Refused: the computer where your first mate lives runs an older Infinitary that does not take this follow-up's markers. Nothing was filed.",
    );
    await expect(
      Promise.resolve().then(() => computer.onQueryTasks?.({ marker_prefix: "item:" })),
    ).rejects.toThrow(
      "the computer where your first mate lives runs an older Infinitary that cannot list tasks by marker.",
    );
    expect(asked).toEqual([]);

    expect(await computer.onFollowup?.({ title: "Reproduce", goal: "Done", why: "Issue" })).toBe(
      "Filed.",
    );
    expect(asked).toEqual(["inf:work:followup"]);
  });

  // INA-3: an older home reads only BOM-less UTF-8, so it must hear nothing of a transcript with a mark.
  describe("a kept transcript with a byte order mark", () => {
    const text = "guest proof: exit 0\r\n";
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
    const run = (bytes: Buffer, tasks: PlacedTasks) => {
      const sha = createHash("sha256").update(bytes).digest("hex");
      const file = `${TASK}-${sha}.txt`;
      const cards = tasks.folders(TASK).cards;
      mkdirSync(cards, { recursive: true });
      writeFileSync(join(cards, file), bytes);
      return {
        kind: "run" as const,
        id: "run-1",
        head: "a".repeat(40),
        scenarioRevision: 1,
        completion: "complete" as const,
        verdict: "go" as const,
        reason: "Kept transcript crossing",
        observations: [],
        evidence: [{ id: "t", description: "t", file, bytes: bytes.length, digest: sha }],
      };
    };
    const report = async (bytes: Buffer, changes: readonly string[]) => {
      const heard: unknown[][] = [];
      const { computer, tasks, asked } = crossing(
        {
          onReport: (...args) => {
            heard.push(args.slice(0, 1));
            return "Report kept.";
          },
        },
        changes,
        true,
      );
      const answer = await computer.onReport?.("Done.", undefined, {
        validation: run(bytes, tasks),
      } as never);
      return { answer, asked, heard };
    };
    it("is refused before anything is sent when the home is older", async () => {
      const { answer, asked, heard } = await report(utf16, []);
      expect(answer).toMatch(
        /older Infinitary that cannot verify a transcript that starts with a byte order mark/,
      );
      expect(asked).toEqual([]);
      expect(heard).toEqual([]);
    });
    it("still goes to an older home without the mark", async () => {
      const { answer, asked, heard } = await report(Buffer.from(text), []);
      expect(answer).toBe("Report kept.");
      expect(asked).toEqual(["inf:work:media", "inf:work:report"]);
      expect(heard).toEqual([["Done."]]);
    });
    it("goes to a home that verifies the mark", async () => {
      const { answer, asked, heard } = await report(utf16, ["transcript-byte-order-marks"]);
      expect(answer).toBe("Report kept.");
      expect(asked).toEqual(["inf:work:media", "inf:work:report"]);
      expect(heard).toEqual([["Done."]]);
    });
  });
});
