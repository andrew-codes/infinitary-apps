import type { AllowanceReaderOfferState } from "@shared/allowanceReader";
import { allowanceReaderOfferLines } from "@shared/allowanceReaderOfferActions";
import { CLAUDE_ACCESS_ALLOWANCE_TEXT, CLAUDE_ACCESS_REASON } from "@shared/claudeAccess";
import type { QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import type { AccountRecord, AccountVault } from "../pi/accountVault";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { customTokenConnectionsWithoutReader, quotaContextLine } from "./homeQuota";

/**
 * INF-8894's approved plan, part 3 (docs/quota.md, "Offering a reader"): the
 * first mate's allowance line carries the typed fact it offers a reader on -
 * an account on Claude Code access with no allowance reader, by its id - with
 * the time it was last refused for its limit and the offer it keeps, so a Not
 * now stays said.
 */

const REFUSED_AT = Date.parse("2026-12-04T17:40:00.000Z");

const SNAPSHOT: QuotaSnapshotView = {
  generatedAt: "2026-12-04T18:00:00.000Z",
  fetchedAt: Date.parse("2026-12-04T18:00:00.000Z"),
  providers: [
    {
      provider: "claude",
      label: "Claude",
      accountId: "acct_claude_hub",
      accountLabel: "Claude Code access",
      status: "not_measured",
      stale: false,
      windows: [],
      reason: CLAUDE_ACCESS_REASON,
      detail: CLAUDE_ACCESS_ALLOWANCE_TEXT["claude-settings"],
    },
    // A reader that failed is not an account without one: no offer is due.
    {
      provider: "claude",
      label: "Claude",
      accountId: "acct_claude_read",
      accountLabel: "Hub with a reader",
      status: "unavailable",
      stale: false,
      windows: [],
      reason: "reader_failed",
    },
    // Another provider's own not-measured row is no Claude Code access.
    {
      provider: "kimi",
      label: "Kimi",
      accountId: "acct_kimi",
      accountLabel: "Personal",
      status: "not_measured",
      stale: false,
      windows: [],
      reason: "no_usage_endpoint",
    },
  ],
};

describe("the allowance line's fact for a reader offer", () => {
  it("names an account on Claude Code access with no reader by its id, its limit refusal and its offer", () => {
    expect(
      quotaContextLine(SNAPSHOT, {
        offers: {},
        limitRefusedAt: (id) => (id === "acct_claude_hub" ? REFUSED_AT : undefined),
      }),
    ).toBe(
      "claude/Claude Code access not measured (account acct_claude_hub: Claude Code access with no allowance reader, refused for its limit at 2026-12-04T17:40:00.000Z, reader offer none; offer a reader for it once, on a card, when this line shows it refused for its limit or the captain asks about limits, allowance or routing; once its reader offer is offered, started or declined, offer again only when the captain asks for a reader, with no button or draft inviting the ask; infinitary-app-axi state with area intelligence lists the allowance-reader-offer action, whose line says how to offer and keep it)",
    );
  });

  it("keeps the first mate's Not now at the home, so a later line still says it", () => {
    const db = openInMemoryDatabase();
    new SettingsStore(db).setAllowanceReaderOffer("acct_claude_hub", "offered", REFUSED_AT);
    new SettingsStore(db).setAllowanceReaderOffer(
      "acct_claude_hub",
      "declined",
      REFUSED_AT + 60_000,
    );
    const offers = new SettingsStore(db).allowanceReaderOffers();
    expect(offers).toEqual({ acct_claude_hub: { state: "declined", at: REFUSED_AT + 60_000 } });
    expect(quotaContextLine(SNAPSHOT, { offers, limitRefusedAt: () => undefined })).toBe(
      "claude/Claude Code access not measured (account acct_claude_hub: Claude Code access with no allowance reader, reader offer declined; offer a reader for it once, on a card, when this line shows it refused for its limit or the captain asks about limits, allowance or routing; once its reader offer is offered, started or declined, offer again only when the captain asks for a reader, with no button or draft inviting the ask; infinitary-app-axi state with area intelligence lists the allowance-reader-offer action, whose line says how to offer and keep it)",
    );
  });

  it("lists an enabled custom connection with a token command and no reader even when the snapshot is empty", () => {
    const custom = {
      accountId: "acct_custom_hub",
      providerId: "fm-custom-0123456789abcdef",
      label: "Company Hub",
    };
    expect(
      quotaContextLine(undefined, {
        offers: {},
        limitRefusedAt: (id) => (id === custom.accountId ? REFUSED_AT : undefined),
        customTokenConnections: [custom],
      }),
    ).toBe(
      "fm-custom-0123456789abcdef/Company Hub not measured (account acct_custom_hub: custom connection with a token command and no allowance reader, refused for its limit at 2026-12-04T17:40:00.000Z, reader offer none; offer a reader for it once, on a card, when this line shows it refused for its limit or the captain asks about limits, allowance or routing; once its reader offer is offered, started or declined, offer again only when the captain asks for a reader, with no button or draft inviting the ask; infinitary-app-axi state with area intelligence lists the allowance-reader-offer action, whose line says how to offer and keep it)",
    );
  });

  it("includes only enabled custom connections with a token command and no reader across every combination", () => {
    // Bounded check (INF-9086): every combination of enabled (2) x account kind (3)
    // x reader set (2) x offer state (4) x limit refusal (2) = 96 cases.
    const offerStates: readonly ("none" | AllowanceReaderOfferState)[] = [
      "none",
      "offered",
      "started",
      "declined",
    ];
    let checked = 0;
    for (const enabled of [true, false]) {
      for (const kind of ["custom-token", "custom-key", "claude"] as const) {
        for (const hasReader of [false, true]) {
          const account: AccountRecord = {
            id: "acct_case",
            providerId: kind === "claude" ? "anthropic-claude" : "fm-custom-0123456789abcdef",
            kind: "api_key",
            label: "Company Hub",
            enabled,
            createdAt: 0,
            ...(hasReader ? { allowanceReader: "hub-usage" } : {}),
          };
          const credentials: ReturnType<AccountVault["customCredentialFacts"]>[number] = {
            accountId: account.id,
            enabled,
            ...(kind === "custom-token"
              ? { tokenCommand: { command: "printf token", refreshSeconds: 300 } }
              : {}),
            ...(hasReader ? { allowanceReader: "hub-usage" } : {}),
          };
          const connections = customTokenConnectionsWithoutReader({
            list: () => [account],
            customCredentialFacts: () => (kind === "claude" ? [] : [credentials]),
          });
          const expected = enabled && kind === "custom-token" && !hasReader;
          for (const offer of offerStates) {
            for (const refused of [false, true]) {
              checked += 1;
              const line = quotaContextLine(
                { generatedAt: SNAPSHOT.generatedAt, fetchedAt: SNAPSHOT.fetchedAt, providers: [] },
                {
                  offers:
                    offer === "none" ? {} : { [account.id]: { state: offer, at: REFUSED_AT } },
                  limitRefusedAt: (id) => (refused && id === account.id ? REFUSED_AT : undefined),
                  customTokenConnections: connections,
                },
              );
              if (!expected) {
                expect(connections).toEqual([]);
                expect(line).toBe("unknown");
                continue;
              }
              expect(connections).toEqual([
                {
                  accountId: "acct_case",
                  providerId: "fm-custom-0123456789abcdef",
                  label: "Company Hub",
                },
              ]);
              expect(line).toContain(
                "fm-custom-0123456789abcdef/Company Hub not measured (account acct_case: custom connection with a token command and no allowance reader",
              );
              expect(line).toContain(`reader offer ${offer};`);
              if (refused)
                expect(line).toContain("refused for its limit at 2026-12-04T17:40:00.000Z");
              else expect(line).not.toContain("refused for its limit at");
            }
          }
        }
      }
    }
    expect(checked).toBe(2 * 3 * 2 * 4 * 2);
  });

  it("tells the first mate the allowance-reader-offer catalog line covers custom connections too", () => {
    const line = allowanceReaderOfferLines["allowance-reader-offer"].line;
    expect(line).toContain("custom connection with a token command");
    expect(line).toContain("label after /");
    expect(line).toContain("fm-custom-");
  });
});
