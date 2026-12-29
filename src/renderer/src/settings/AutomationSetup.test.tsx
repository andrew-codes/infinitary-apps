import { type AutomationSpec, automationRuleSchema } from "@shared/automation";
import * as m from "@shared/i18n/messages.generated";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AutomationSetup, PreviewBody } from "./AutomationSetup";
import { formOf } from "./automationWords";

// The review's finding on Setup's Preview: a schedule the computer refuses,
// such as further times sent to an older home, says why there as the When
// caption does, never that its time passed.
const spec: AutomationSpec = {
  kind: "daily",
  hour: 9,
  minute: 0,
  alsoAt: [{ hour: 14, minute: 0 }],
  timeZone: "America/Los_Angeles",
};
const render = (shown: { key: string; dates: number[]; refused?: string }) =>
  renderToStaticMarkup(
    <PreviewBody
      spec={spec}
      prompt="Run an outside intake round."
      shown={shown}
      projectId={undefined}
      listened={undefined}
      projects={[]}
      where={null}
    />,
  );

it("says why Preview's schedule is refused, not that its time passed", () => {
  const refused = m.settingsAutomationUpdateHomeForTimes();
  const markup = render({ key: "k", dates: [], refused });
  expect(markup).toContain(refused);
  expect(markup).not.toContain(m.settingsAutomationPassed());
  expect(markup).not.toContain(m.settingsAutomationNextRuns());
});

it("shows Preview's next runs when the schedule is read", () => {
  const markup = render({
    key: "k",
    dates: [Date.UTC(2026, 11, 1, 17), Date.UTC(2026, 11, 1, 22)],
  });
  expect(markup).toContain(m.settingsAutomationNextRuns());
  expect(markup).not.toContain(m.settingsAutomationPassed());
});

// An unchanged Save of a rule whose connection was lost picks the connection
// again, but one Use on keeps out has nothing such a save would change, so
// Save waits for an edit.
describe("Save for an unchanged rule that waits", () => {
  const waiting = (stopped: string, stoppedBy: "connection" | "use-on") =>
    automationRuleSchema.parse({
      id: `waiting-${stoppedBy}`,
      name: "Triage new items",
      state: "enabled",
      spec: { kind: "event", integration: "Notes", event: "note_added" },
      prompt: "Triage these: {{events}}",
      projectId: "home-site",
      revision: 2,
      nextFire: null,
      lastFired: null,
      captainRequested: true,
      stopped,
      stoppedBy,
    });
  const save = (rule: ReturnType<typeof waiting>) => {
    const markup = renderToStaticMarkup(
      <AutomationSetup
        initial={formOf(rule)}
        rule={rule}
        projects={[]}
        onSaved={() => {}}
        onDeleted={() => {}}
      />,
    );
    return markup.match(/<button[^>]*data-automation-save[^>]*>/)?.[0];
  };

  it("lets a rule whose connection was lost save unchanged", () => {
    const button = save(
      waiting(
        "Its integration was removed or replaced, so it waits until its integration is picked again.",
        "connection",
      ),
    );
    expect(button).toBeDefined();
    expect(button).not.toContain("disabled");
  });

  it("keeps Save off for a rule Use on keeps out until it is edited", () => {
    const button = save(
      waiting(
        "Notes's Use on lists only some projects, so a rule that listens to it needs one of them as its project. The captain changes Use on in Settings → Integrations.",
        "use-on",
      ),
    );
    expect(button).toContain("disabled");
  });
});

// INF-11295 part 2: Setup's When says what a clock rule costs in first mate
// turns under its caption; the words themselves are automationWords.test.ts's.
it("says a clock rule's first mate turns under When", () => {
  const rule = automationRuleSchema.parse({
    id: "build-check",
    name: "Check the build",
    state: "draft",
    spec: { kind: "every", minutes: 15 },
    prompt: "Check whether the nightly build passed.",
    revision: 1,
    nextFire: null,
    lastFired: null,
    captainRequested: true,
  });
  const markup = renderToStaticMarkup(
    <AutomationSetup
      initial={formOf(rule)}
      rule={rule}
      projects={[]}
      onSaved={() => {}}
      onDeleted={() => {}}
    />,
  );
  expect(markup).toMatch(
    /<span data-automation-when-cost[^>]*>Runs about 96 times a day\. Each run is a first mate turn, even when nothing changed\.<\/span>/,
  );
});
