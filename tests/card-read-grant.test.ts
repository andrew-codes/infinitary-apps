import { describe, expect, it } from "vitest";
import { buildEmittedCard } from "../src/core/orchestrator/cardEmit";
import { createEmitCardTool, type EmittedCard } from "../src/core/pi/cardTool";
import { piToolOf } from "../src/core/pi/toolSpec";
import { FrameSubscriptions } from "../src/renderer/src/plugins/frames/frameSubscriptions";
import type { ReadExecutor } from "../src/renderer/src/plugins/reads/executor";
import { openCardGrant } from "../src/shared/cardReads";
import { frameReads, type ReadGrant } from "../src/shared/reads";

/**
 * Formal verification, bounded check (INF-16652's approved plan, part 1).
 * The rule: a card's script reads only what its own card declared, and
 * only while the card is open - for a crewmate's card and, since the
 * captain's "your cards should be able to, like, pretty much do everything
 * the crewmate's cards can do", for the first mate's alike (INF-5531's
 * answer: "Only while the card is open").
 *
 * Every case runs the real path a declaration takes: the emit_card tool's
 * check, the card the home keeps (`buildEmittedCard`), the open-card gate
 * the window mounts the frame through (`openCardGrant`), the frame's
 * declaration (`frameReads`) and the frame's subscription owner
 * (`FrameSubscriptions`), against a recording read executor.
 */

type AnyTool = { execute: (id: string, params: Record<string, unknown>) => Promise<unknown> };

/** Reads a custom panel may name, which a card may declare. */
const READS = ["tasks.board", "quota.snapshot", "feed.recent"] as const;
/** Published views a card may declare. */
const VIEWS = ["v_tasks_v1", "v_usage_v1"] as const;
/** What a script may ask for: each read, one a panel may name that no case declares, and sql. */
const ASKS = [...READS, "knowledge.graph", "sql"] as const;

function subsets<T>(items: readonly T[]): T[][] {
  const all: T[][] = [[]];
  for (const item of items) for (const set of all.slice()) all.push([...set, item]);
  return all;
}

/** The card the home keeps after the author's emit, as the window receives it. */
async function keptCard(
  author: "crewmate" | "firstmate",
  reads: string[],
  sql: string[],
): Promise<EmittedCard> {
  let emitted: EmittedCard | undefined;
  const tool = piToolOf(
    createEmitCardTool(
      (card) => {
        emitted = card;
        return "card-1";
      },
      undefined,
      author === "firstmate" ? { role: "firstmate" } : {},
    ),
  ) as unknown as AnyTool;
  await tool.execute("c", {
    title: "Tasks on the record, live",
    body: "<p>Tasks: <b data-count>-</b></p>",
    ...(reads.length ? { reads } : {}),
    ...(sql.length ? { sql } : {}),
  });
  if (!emitted) throw new Error("no card was emitted");
  return emitted;
}

/** What the frame's subscription owner handed the executor for one ask, or its refusal. */
function ask(declaration: { reads: string[]; grant: ReadGrant }, read: string) {
  const started: { name: string; grant: ReadGrant | undefined }[] = [];
  const executor = {
    subscribe: (name: string, _args: unknown, _listener: unknown, grant?: ReadGrant) => {
      started.push({ name, grant });
      return () => {};
    },
  } as unknown as ReadExecutor;
  const subscriptions = new FrameSubscriptions(
    executor,
    () => {},
    () => false,
  );
  const refusal = subscriptions.subscribe(
    { pluginId: "host", ...declaration },
    { verb: "subscribe", sub: 1, read, args: read === "sql" ? { sql: "SELECT 1" } : {} },
  );
  return { refusal, started };
}

describe("a card's frame reads only what its open card declared", () => {
  it("holds for every declaration, author, open or ended state and ask", async () => {
    let cases = 0;
    for (const author of ["crewmate", "firstmate"] as const)
      for (const reads of subsets(READS))
        for (const sql of subsets(VIEWS)) {
          const kept = buildEmittedCard(
            "card-1",
            await keptCard(author, reads, sql),
            { author, meta: "" },
            0,
          );
          for (const ended of [false, true]) {
            const shown = ended
              ? { ...kept, ended: { by: author, at: 1, line: "Ended by its author." } }
              : kept;
            const grant = openCardGrant(shown);
            const declaration = frameReads(grant.reads ?? [], grant.sql ?? []);
            for (const read of ASKS) {
              cases += 1;
              const label = `${author}, reads [${reads}], sql [${sql}], ${ended ? "ended" : "open"}, asks ${read}`;
              const declared = read === "sql" ? sql.length > 0 : (reads as string[]).includes(read);
              const { refusal, started } = ask(declaration, read);
              if (ended || !declared) {
                expect(refusal?.code, label).toBe("read_not_declared");
                expect(started, label).toEqual([]);
                continue;
              }
              expect(refusal, label).toBeUndefined();
              expect(
                started.map((one) => one.name),
                label,
              ).toEqual([read]);
              // The sql read runs under exactly the views this card declared.
              expect(started[0]?.grant?.sql ?? [], label).toEqual(sql);
            }
          }
        }
    expect(cases).toBe(2 * 2 ** READS.length * 2 ** VIEWS.length * 2 * ASKS.length);
  });
});
