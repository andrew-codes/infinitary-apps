import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { changesWithout } from "../../src/core/connection/contractChanges";
import { joinHome } from "../../src/core/helper/join";
import type { Card } from "../../src/shared/cards";
import * as m from "../../src/shared/i18n/messages.generated";
import { type ConnectionClient, connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { abilitySwitch, BUILDER } from "./deviceFixtures";
import { handoverCard, offeredCard } from "./handoverCards";
import { askFirstmate } from "./lastTurn";
import { builtAppDir, type LaunchedApp, launchApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import { joinByLink } from "./replacedPage";
import { pressKey } from "./windowKeys";

/**
 * The handover rule for older computers (INF-5326) still holds when one side
 * cannot show the move controls. With support on both sides, the same keyboard
 * press opens the chosen row and leaves the decision to its switches.
 */
for (const older of [true, false]) {
  test(
    older
      ? "a move card stays up on an older pairing, even when an older window sends the click"
      : "a controlling window opens the move card at both switches without turning either on",
    async () => {
      test.setTimeout(120_000);
      const pro = await launchApp({
        withMockProvider: true,
        env: {
          INFINITARY_DEVICE_NAME: "MacBook Pro",
          INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
          ...(older ? { INFINITARY_CONTRACT_CHANGES_WITHOUT: "move-from-a-view" } : {}),
        },
      });
      let air: LaunchedApp | undefined;
      let work: ConnectionClient | undefined;
      try {
        const workLink = await pro.page.evaluate(() =>
          window.infinitary.devices.invite({ kind: "work" }),
        );
        const joined = await joinHome({
          text: workLink.link,
          dataDir: join(scratchDir("infinitary-home-only-work-"), "work"),
          io: { say: () => {}, ask: async () => "yes" },
          device: { name: "Mac mini", user: BUILDER },
          timeoutMs: 5_000,
        });
        if (!joined.ok) throw new Error(joined.reason);
        // A move is offered only to a computer in reach on the home's own version.
        work = await connectClient(joined.grant, {
          as: "work",
          appVersion: JSON.parse(readFileSync(join(builtAppDir(), "package.json"), "utf8")).version,
        });
        const value = { deviceId: joined.grant.deviceId };
        const listed = () => pro.page.evaluate(() => window.infinitary.devices.list());
        await expect
          .poll(
            async () => (await listed()).find((device) => device.id === value.deviceId)?.inReach,
          )
          .toBe(true);
        const devices = await listed();
        const offer = offeredCard("home-move", value, devices);
        await askFirstmate(
          pro.page,
          APP_CATALOG_PROMPT_MARKER + JSON.stringify({ action: "home-move", value }),
        );
        await handoverCard(pro.page, offer);
        const invite = await pro.page.evaluate(() =>
          window.infinitary.devices.invite({ kind: "mac" }),
        );
        air = await launchApp({ env: { INFINITARY_DEVICE_NAME: "MacBook Air" } });
        const { page } = air;
        await joinByLink(page, invite.link);
        await expect(page.locator("[data-remote-control]")).toHaveAttribute(
          "data-remote-control",
          "in-reach",
        );
        const cardIn = async (app: LaunchedApp) =>
          ((await app.page.evaluate(() => window.infinitary.cards.list())) as Card[]).find(
            (card) => card.title === offer.title,
          );

        if (!older) {
          const card = await handoverCard(page, offer);
          await pressKey(card.getByRole("button", { name: offer.label, exact: true }), "Enter");
          for (const role of ["run", "runs"] as const)
            await expect(abilitySwitch(page, value.deviceId, role)).toHaveAttribute(
              "aria-checked",
              "false",
            );
          expect(
            (await pro.page.evaluate(() => window.infinitary.devices.standby.list())).standbys,
          ).toEqual([]);
          return;
        }

        await test.step("its button on the view says where to choose it, and the card stays up on both", async () => {
          const card = await handoverCard(page, offer);
          await pressKey(card.getByRole("button", { name: offer.label, exact: true }), "Enter");
          await expect(card.getByRole("alert")).toHaveText(
            m.viewFromHomeOnly({ mac: "MacBook Pro" }),
          );
          await expect(page.locator("[data-settings-column]")).toHaveCount(0);
          expect((await cardIn(pro))?.status).toBe("ready");
        });

        await test.step("a window that sends the click anyway is refused by the first mate, and the card stays up", async () => {
          const shown = await cardIn(air as LaunchedApp);
          const open = shown?.actions.find((action) => action.default);
          // A current window knows the new control even when the welcome omits it.
          // Send the click over a second window's connection with the older hello.
          const link = await pro.page.evaluate(() =>
            window.infinitary.devices.invite({ kind: "mac" }),
          );
          const previous = await joinHome({
            text: link.link,
            dataDir: scratchDir("infinitary-older-controller-"),
            io: { say: () => {}, ask: async () => "yes" },
            device: { name: "Mac Studio", user: BUILDER },
            timeoutMs: 5_000,
          });
          if (!previous.ok) throw new Error(previous.reason);
          const client = await connectClient(previous.grant, {
            as: "view",
            changes: changesWithout("move-from-a-view") ?? [],
          });
          try {
            await expect(
              client.invoke("inf:cards:act", [shown?.id ?? "", open?.id ?? "", "chrome"]),
            ).rejects.toThrow(m.viewFromHomeOnlyThere());
          } finally {
            await client.close();
          }
          expect((await cardIn(pro))?.status).toBe("ready");
          await handoverCard(pro.page, offer);
        });
      } finally {
        await work?.close();
        await air?.close();
        await pro.close();
      }
    },
  );
}
