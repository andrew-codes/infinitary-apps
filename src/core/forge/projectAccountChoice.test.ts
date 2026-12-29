import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import type { AccountToAdd } from "./homeForges";
import { accountForOrigin } from "./projectAccountChoice";

// Several accounts on one host (docs/forge.md, "Several accounts on one host"): when the Add
// project rule leaves several accounts, the person's Account choice decides, and nothing else does.
const ORIGIN = "https://github.com/acme/handbook.git";
const BOTH: AccountToAdd = {
  kind: "choose",
  accounts: [
    { user: "5821403", login: "octo" },
    { user: "7310442", login: "octo-work" },
  ],
};

function services(found: AccountToAdd) {
  return {
    forgeAccountToAdd: async () => found,
    forges: { nameOf: () => "GitHub", knownHosts: () => [] },
  } as unknown as Parameters<typeof accountForOrigin>[0];
}

describe("the account a project takes when several accounts could serve it", () => {
  it("is the person's Account choice when it is one of them", async () => {
    expect(await accountForOrigin(services(BOTH), ORIGIN, "7310442")).toBe("7310442");
  });

  it("is asked for when no choice was made, or the choice is none of them", async () => {
    const asked = m.settingsAddProjectChooseAccount({ accounts: "octo, octo-work" });
    await expect(accountForOrigin(services(BOTH), ORIGIN)).rejects.toThrow(asked);
    await expect(accountForOrigin(services(BOTH), ORIGIN, "9900417")).rejects.toThrow(asked);
  });

  it("ignores the choice when one account alone can serve it", async () => {
    expect(
      await accountForOrigin(services({ kind: "use", account: "5821403" }), ORIGIN, "7310442"),
    ).toBe("5821403");
  });

  // Outside issue #679: no account opens it, and GitHub names the organization that stops them.
  it("names the organization that stops every account, with its page", async () => {
    const page = "https://github.com/settings/connections/applications/Ov23li7sdJT3pjNDf3E7";
    const block = {
      kind: "not-approved",
      host: "github.com",
      organization: "acme",
      page,
    } as const;
    const refused = accountForOrigin(services({ kind: "none", host: "github.com", block }), ORIGIN);
    await expect(refused).rejects.toThrow(
      `GitHub says acme limits which apps can open its projects, and it has not approved Infinitary. One of its owners can approve it at ${page}, and a member can ask them to there. Or choose Use GitHub CLI in Settings, Integrations.`,
    );
    await expect(refused).rejects.toMatchObject({
      refusal: { refused: "organization-blocks", organization: "acme", page },
    });
  });
});
