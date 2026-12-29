import { fencedSpans } from "@shared/outsideData";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import {
  closeOpened,
  opened,
  serve,
  serviceIn,
} from "../../../../../tests/helpers/mcpIntegrationHome";
import { SAMPLE_NOTES } from "../../../../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { Scheduler } from "../../../orchestrator/scheduler";
import { renderWake } from "../../../orchestrator/wakes";
import { openInMemoryDatabase } from "../../../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../../storage/inboxStore";
import { ScheduleStore } from "../../../storage/scheduleStore";

/**
 * Outside request #422 (INF-16089): a watch on an MCP server's read-only
 * tool wakes the first mate only when the tool's answer changes. The
 * server is the notes stand-in (`tests/helpers/mcpStandIn.ts`), built on
 * the MCP SDK and run as a program over stdio the way Settings adds one,
 * so each answer is the SDK's own tool result through the real binding.
 */

vi.setConfig({ testTimeout: 15_000 });

vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

afterEach(closeOpened);

async function setup() {
  const root = scratchDir("mcp-watch-");
  const { service, close } = serviceIn(root);
  const served = await serve("modern", "stdio", root);
  opened.push({ service, close });
  const { id } = await service.add("mcp", { name: "Notes", runs: served.runs });
  allowIntegrationReads(service);
  const db = openInMemoryDatabase();
  const inbox = new InboxStore(db);
  let now = Date.parse("2026-12-20T10:00:00Z");
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: (wake, origin) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin),
    inbox,
    broadcastEvent: () => {},
    now: () => now,
    events: {
      find: (integration, event) => service.listenable(integration, event),
      look: (integration, event, cursor, filter, connection) =>
        service.look(integration, event, cursor, filter, connection),
    },
  });
  const tick = async () => {
    now += 60_000;
    scheduler.tick(now);
    await scheduler.settled();
  };
  const rule = (filter: Record<string, string>) =>
    scheduler.create(
      { kind: "event", integration: "Notes", event: "answer_changed", filter },
      "My notes changed: {{events}}",
      true,
      "Notes",
      undefined,
      { by: "captain" },
    );
  const served_ = () => inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => renderWake(row));
  return { id, service, served, tick, rule, told: served_ };
}

describe("a watch on an MCP server's read-only tool (outside request #422)", () => {
  it("names one of the server's reads, and refuses a tool that changes things or an input that is not a JSON object", async () => {
    const h = await setup();
    const listened = h.service.listenable(h.id, "answer_changed");
    expect(listened?.label).toBe("Its answer changes");
    expect(listened?.filters?.map((field) => field.name)).toEqual([
      "read",
      "input",
      "tell",
      "burst",
    ]);
    expect(() => h.rule({ read: "add_note", input: '{"text":"x"}' })).toThrow(
      'A watch reads one of list_notes, get_note, read_resource, not "add_note".',
    );
    expect(() => h.rule({ read: "list_notes", input: "[]" })).toThrow(
      "input is a JSON object, such as {}.",
    );
  });

  it("finds its place, then tells the note added, fenced as data from outside", async () => {
    const h = await setup();
    h.rule({ read: "list_notes" });
    await h.tick();
    await h.tick();
    expect(h.told()).toEqual([]);
    h.served.addNote("Return the library books by Friday");
    await expect
      .poll(
        async () => {
          await h.tick();
          return h.told().length;
        },
        { timeout: 10_000 },
      )
      .toBe(1);
    const told = h.told()[0] as string;
    expect(fencedSpans(told).map((span) => [span.label, span.words.trim()])).toEqual([
      ["answer-data", "4. Return the library books by Friday"],
    ]);
    expect(told).not.toContain(SAMPLE_NOTES[0]);
    expect(told).not.toContain("went");
  });
});
