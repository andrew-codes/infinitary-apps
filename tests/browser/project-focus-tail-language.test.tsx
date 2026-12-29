import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { openSize, openWindow } from "./window";

// INF-12622: in a Spanish window, the focused project pill's tail read
// "2 waiting elsewhere" in English beside the Spanish pill. The home speaks
// English, as a phone or another computer's window may speak another language.
const LANGUAGE = "es";

const PROJECTS = [
  { repoId: "repo-inf", name: "infinitary", key: "INF" },
  { repoId: "repo-web", name: "website", key: "WEB" },
  { repoId: "repo-lab", name: "quota-lab", key: "LAB" },
];

const WORK = [
  { id: "inf-1", title: "Fix the Linux window buttons", repoId: "repo-inf" },
  { id: "web-1", title: "Refresh the pricing page", repoId: "repo-web" },
  { id: "lab-1", title: "Read the quota ledger again", repoId: "repo-lab" },
];

/** One task waits on the captain in each project, so focused on INF two wait elsewhere. */
const WAITS_ON = ["inf-1", "web-1", "lab-1"];

function part(selector: string) {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`The window drew no ${selector}`);
  return page.elementLocator(element);
}

test("the focused pill's waiting elsewhere tail reads in the window's language", async () => {
  const seeded = subscribed(
    await seededHome({ projects: PROJECTS, work: WORK, waitsOn: WAITS_ON }),
  );
  const prefs = seeded["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const home = {
    ...seeded,
    "inf:shell:preferences": { ...prefs, appearance: { ...prefs.appearance, language: LANGUAGE } },
  };
  const bridge = fakeBridge(home);
  // The core keeps the layout the window sends; on Linux the rails write theirs during this story.
  bridge.answer("inf:settings:layout:set", (layout) => layout);
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);
  const board = home["inf:tasks:board"];
  if (!board || typeof board === "function") throw new Error("The seeded home read no board");
  bridge.push("inf:tasks", board);

  await userEvent.click(part("[data-project-focus-pill]"));
  await expect.poll(() => document.querySelector("[data-project-focus-row]")).not.toBeNull();
  await userEvent.click(part('[data-project-focus-option="INF"]'));
  await expect.poll(() => document.querySelector("[data-pf-focused]")).not.toBeNull();

  const tail = inLanguage(LANGUAGE, () => m.shellProjectWaitingElsewhere({ count: 2 }));
  // The Spanish words must differ from the English, or this test could not see the defect.
  expect(tail).not.toBe(inLanguage("en", () => m.shellProjectWaitingElsewhere({ count: 2 })));
  await expect.element(part("[data-project-focus-elsewhere]")).toHaveTextContent(tail);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
