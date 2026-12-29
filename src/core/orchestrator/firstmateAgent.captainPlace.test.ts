/**
 * The captain_at line on a first mate turn (INF-9312 Part 1, docs/devices.md
 * "Where the captain is"): names which computer or phone the captain wrote or
 * clicked from while another computer or phone is paired, and stays absent
 * with one computer or on operational turns.
 */

import { HOME } from "@shared/deviceNames";
import { describe, expect, it, vi } from "vitest";
import {
  decodeContext,
  drained,
  fakeClockEachTest,
  setup,
} from "../../../tests/helpers/firstmateHarness";
import { asAView } from "../askedFromAView";
import { CaptainPlaces } from "../devices/captainPlaces";

// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

describe("the captain_at line on a first mate turn", () => {
  it("names a controlling computer and points window settings there via app_change computer", async () => {
    const { agent, session } = setup();
    void agent.converse({
      text: "write me rain music",
      captainPlace: { kind: "computer", id: "device-studio", name: "Studio" },
    });
    await drained(session, 1);
    expect(decodeContext(session.prompts[0] as string).captain_at).toBe(
      "Studio - the captain wrote or clicked from that computer's window. A window's own setting (window true in infinitary-app-axi state) goes to Studio via infinitary-app-axi change computer unless their words name another computer",
    );
  });

  it("names this computer when the captain wrote from the home window", async () => {
    const { agent, session } = setup();
    void agent.converse({
      text: "switch to light theme",
      captainPlace: { kind: "home", name: "Sam's MacBook Pro" },
    });
    await drained(session, 1);
    expect(decodeContext(session.prompts[0] as string).captain_at).toBe(
      `Sam's MacBook Pro, ${HOME.the} - the captain wrote or clicked from the window here on this computer. Omit infinitary-app-axi change computer for a window's own setting unless their words name another computer`,
    );
  });

  it("names a phone, says window settings belong to a computer, and includes the last computer with age", async () => {
    const { agent, session } = setup();
    const now = Date.now();
    void agent.converse({
      text: "turn on rain music",
      captainPlace: {
        kind: "phone",
        name: "Sam's iPhone",
        lastComputer: {
          kind: "computer",
          id: "device-studio",
          name: "Studio",
          at: now - 3 * 60_000,
        },
      },
    });
    await drained(session, 1);
    expect(decodeContext(session.prompts[0] as string).captain_at).toBe(
      "Sam's iPhone, a phone - window settings belong to a computer, not a phone. The computer whose window they last used was Studio, 3m ago",
    );
  });

  it("omits the last-computer phrase for a phone with no prior computer input", async () => {
    const { agent, session } = setup();
    void agent.converse({
      text: "turn on rain music",
      captainPlace: { kind: "phone", name: "Sam's iPhone" },
    });
    await drained(session, 1);
    expect(decodeContext(session.prompts[0] as string).captain_at).toBe(
      "Sam's iPhone, a phone - window settings belong to a computer, not a phone",
    );
  });

  it("omits captain_at when no other computer or phone is paired", async () => {
    const { agent, session } = setup();
    void agent.converse({ text: "switch to light theme" });
    await drained(session, 1);
    expect(decodeContext(session.prompts[0] as string).captain_at).toBeUndefined();
  });

  it("preserves captain_at across a card reply and a card choice from a controlling computer", async () => {
    const studio = { id: "device-studio", name: "Studio", system: "macos" as const };
    const places = new CaptainPlaces({
      devices: () => [studio],
      homeName: () => "Sam's MacBook Pro",
      now: () => Date.now(),
    });
    const f = setup({ captainPlaces: places });
    f.supervisor.addFirstmateCard({
      title: "Pick a theme",
      body: "<p>Light or dark.</p>",
      actions: [
        { id: "light", label: "Light", default: true },
        { id: "dark", label: "Dark" },
      ],
    });
    const cardId = f.supervisor.cards.snapshot()[0]?.id ?? "";

    // Reply under the first mate's card from Studio.
    asAView(
      () =>
        places.during(() =>
          f.supervisor.cardActions.replyFromView(cardId, "make it warm light", undefined, null),
        ),
      { view: studio.id },
    );
    await drained(f.session, 1);
    expect(decodeContext(f.session.prompts[0] as string).captain_at).toContain(
      "Studio - the captain wrote or clicked from that computer's window.",
    );
    f.session.emitTurnEnd("Updated.");
    f.session.resolveNextPrompt();
    await vi.waitFor(() => expect(f.agent.isBusy()).toBe(false));

    // Choice on the first mate's card from Studio (drained through the inbox lane).
    asAView(() => places.during(() => f.supervisor.cardActions.act(cardId, "light")), {
      view: studio.id,
    });
    await drained(f.session, 2);
    expect(decodeContext(f.session.prompts[1] as string).captain_at).toContain(
      "Studio - the captain wrote or clicked from that computer's window.",
    );
  });
});
