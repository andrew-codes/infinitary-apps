import type { CustomApiConnectInput, CustomApiView } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CustomApiForm } from "../../src/renderer/src/accounts/CustomApiForm";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";

/**
 * Outside issue #1945: a Chat line may ask for Claude's short cache with no
 * profile, and a server that refuses its marks is named at the Cache retention
 * field, where one press, from the keyboard too, puts the line back to None.
 */

const MODEL = "claude-opus-5-5";
const REASON = "messages.0.content.0.cache_control: Extra inputs are not permitted";
const GATEWAY: CustomApiView = {
  accountId: "acct_team_gateway",
  label: "Team gateway",
  baseUrl: "https://gateway.example.test/v1",
  mode: "public",
  protocol: "openai-completions",
  keyPresent: true,
  noKey: false,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  models: [{ id: MODEL, context: 200_000, output: 32_000, checked: true, state: "checked" }],
};

test("a Chat line picks Short, and a refusal of its marks goes back to None with one press", async () => {
  const drafted = (input: CustomApiConnectInput): CustomApiView => ({
    ...GATEWAY,
    accountId: undefined,
    draftId: `draft-${input.models[0]?.cacheRetention}`,
    models: input.models.map((model) => ({ ...model, checked: false, state: "untested" })),
  });
  let sent: CustomApiConnectInput | undefined;
  const bridge = fakeBridge({
    "inf:accounts:custom:profiles": [],
    "inf:accounts:custom:address": { destination: GATEWAY.baseUrl, network: "public" },
    "inf:accounts:custom:connect": (input: CustomApiConnectInput) => {
      sent = input;
      return { view: drafted(input) };
    },
    "inf:accounts:custom:check": () => {
      const view = drafted(sent as CustomApiConnectInput);
      const refused = view.models[0]?.cacheRetention === "short";
      return {
        ...view,
        models: view.models.map((model) =>
          refused
            ? {
                ...model,
                state: "incompatible",
                category: "server",
                status: 400,
                reason: REASON,
                cacheRefused: true,
              }
            : { ...model, checked: true, state: "checked" },
        ),
      };
    },
    "inf:accounts:custom:save": () => GATEWAY,
    "inf:accounts:custom:cancel": { ok: true },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  let closed = false;
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <CustomApiForm
      original={GATEWAY}
      onClose={() => {
        closed = true;
        root.render(null);
      }}
    />,
  );
  try {
    const label = m.accountsCustomApiCacheFor({ name: MODEL });
    const cache = (await shown(`select[aria-label="${label}"]`)) as HTMLSelectElement;
    expect(cache.value).toBe("none");
    await userEvent.selectOptions(cache, "short");
    const save = page.getByRole("button", { name: m.accountsCustomApiSave(), exact: true });
    await userEvent.click(save);

    const refusal = await shown("[data-custom-cache-refused]");
    expect(refusal.textContent).toBe(
      m.accountsCustomApiCacheRefusedSaid({ reason: REASON }) + m.accountsCustomApiCacheUseNone(),
    );
    expect(cache.value).toBe("short");
    expect(bridge.requests("inf:accounts:custom:save")).toEqual([]);

    (refusal.querySelector("button") as HTMLButtonElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => cache.value).toBe("none");
    expect(mount.querySelector("[data-custom-cache-refused]")).toBeNull();
    expect(document.activeElement).toBe(cache);

    await userEvent.click(save);
    await expect.poll(() => closed).toBe(true);
    expect(sent?.models[0]?.cacheRetention).toBe("none");
  } finally {
    if (!closed) root.unmount();
    mount.remove();
  }
});
