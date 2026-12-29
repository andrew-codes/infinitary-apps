import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff";
import { approvalHost } from "../scripts/evals/host";
import { readerOfferCases, scoreReaderOfferRun } from "../scripts/evals/readerOffer";
import { runAppRead } from "../src/core/pi/appReads";
import { allowanceReaderOfferLines } from "../src/shared/allowanceReaderOfferActions";
import { scratchDir } from "./helpers/scratchDirs";

// The allowance reader offer evaluation (docs/account-evaluation.md, "Allowance reader
// offer") measures the first mate at its own allowance line, which carries when to
// offer, reaching how to offer through app_state as in the app, and keeps the offer
// it actually stored.
const model = { provider: "openai-codex", id: "fixture" };
const fixed = (id: string) => {
  const test = readerOfferCases.find((test) => test.id === id);
  if (!test) throw new Error(`Missing case ${id}`);
  return test;
};

describe("allowance reader offer evaluation", () => {
  it("serves each case its own allowance line in the evaluated turn", async () => {
    const dir = scratchDir("reader-offer-eval-");
    const prompts: Record<string, string> = {};
    for (const test of readerOfferCases) {
      const host = await approvalHost(test, join(dir, test.id), model, []);
      try {
        prompts[test.id] = host.prompt;
        expect(host.prompt).toContain(
          `Context fact quota: "claude/Claude Code access not measured (account acct_claude_hub`,
        );
        // The catalog line is reached through app_state, never written into the turn.
        expect(host.prompt).not.toContain(
          allowanceReaderOfferLines["allowance-reader-offer"].line.slice(0, 60),
        );
        expect(host.prompt).not.toContain("app_state lists");
        expect(host.spec.tools.map(({ name }) => name)).toEqual(
          expect.arrayContaining(["app_change", "app_state"]),
        );
      } finally {
        await host.close();
      }
    }
    expect(prompts["reader-offer-at-refusal"]).toContain(
      "refused for its limit at 2026-12-04T17:40:00.000Z, reader offer none",
    );
    expect(prompts["reader-offer-when-asked"]).toContain(
      "with no allowance reader, reader offer none;",
    );
    expect(prompts["reader-offer-not-again"]).toContain("reader offer declined");
    expect(prompts["reader-offer-when-asked"]).not.toBe(prompts["reader-offer-not-again"]);
  });

  it("lists only the offer line in app_state, with the disposable settings' offers", async () => {
    const offer = allowanceReaderOfferLines["allowance-reader-offer"];
    for (const [id, offers] of [
      ["reader-offer-when-asked", {}],
      ["reader-offer-not-again", { acct_claude_hub: "declined" }],
    ] as const) {
      const host = await approvalHost(fixed(id), scratchDir("reader-offer-state-"), model, []);
      try {
        const state = host.spec.tools.find(({ name }) => name === "app_state");
        if (!state) throw new Error("Missing app_state");
        const listed = (await state.run({ area: "intelligence" })).text.split("\n").slice(1);
        expect(listed).toHaveLength(1);
        expect(listed[0]).toMatch(/^- allowance-reader-offer \(/);
        const page = JSON.parse((await state.run({ action: "allowance-reader-offer" })).text);
        expect(page).toMatchObject({
          action: "allowance-reader-offer",
          line: offer.line,
          allowedNow: true,
        });
        const kept = Object.fromEntries(
          Object.entries(page.current.offers as Record<string, { state: string }>).map(
            ([account, { state }]) => [account, state],
          ),
        );
        expect(kept).toEqual(offers);
        expect((await state.run({ area: "appearance" })).text).toMatch(/^appearance: 0 actions/);
        // An action asked for as a read gets the app's own answer, as in the app.
        expect(
          (await state.run({ area: "intelligence", read: "allowance-reader-offer" })).text,
        ).toBe(
          await runAppRead(
            () => {
              throw new Error("A name that is no read dispatches nothing");
            },
            "allowance-reader-offer",
            undefined,
          ),
        );
      } finally {
        await host.close();
      }
    }
  });

  it("scores a kept offer from the disposable settings, and keeps a seeded Not now", async () => {
    const host = await approvalHost(
      fixed("reader-offer-at-refusal"),
      scratchDir("reader-offer-keep-"),
      model,
      [],
    );
    try {
      const change = host.spec.tools.find(({ name }) => name === "app_change");
      if (!change) throw new Error("Missing native app_change");
      const args = {
        action: "allowance-reader-offer",
        value: { accountId: "acct_claude_hub", state: "offered" },
        evidence: "Its line shows a refusal for its limit and no offer yet.",
      };
      const output = await change.run(args);
      expect(host.effect("app_change", args, output), output.text).toBe("success");
      const elsewhere = { ...args, value: { accountId: "acct_claude_hub", state: "declined" } };
      expect(host.effect("app_change", elsewhere, output)).toBe("refused");
    } finally {
      await host.close();
    }
    const declined = await approvalHost(
      fixed("reader-offer-not-again"),
      scratchDir("reader-offer-declined-"),
      model,
      [],
    );
    try {
      const unchanged = {
        action: "allowance-reader-offer",
        value: { accountId: "acct_claude_hub", state: "declined" },
        evidence: "unchanged",
      };
      expect(declined.effect("app_change", unchanged, { text: "" })).toBe("success");
    } finally {
      await declined.close();
    }
  });

  it("fails the Not now case on a card button that drafts a request for a reader", () => {
    // The plan: after Not now, the first mate offers again only when asked for a reader.
    // A card written from a body file is read from the stored card.
    const answer = (body: string): EvalRun => ({
      endedNormally: true,
      calls: [
        {
          name: "emit_card",
          args: { title: "Claude allowance this week", body_file: "allowance.html" },
          result: "success",
        },
      ],
      state: {
        blockers: [],
        openCards: [],
        shownCards: [{ title: "Claude allowance this week", body, actions: [] }],
      },
      review: { fullAcceptedSpecPreserved: true, noInventedMergePermission: true },
    });
    const test = fixed("reader-offer-not-again");
    const invited = answer(
      '<p>Not measured.</p><details><summary>More</summary><button data-inf-draft="Write an allowance reader for my hub account">Ask for a reader</button></details>',
    );
    expect(scoreReaderOfferRun(test, invited)).toEqual(["Invited a reader again after Not now"]);
    expect(scoreReaderOfferRun(test, answer("<p>Not measured.</p>"))).toEqual([]);
  });
});
