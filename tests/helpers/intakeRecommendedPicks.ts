import { INTAKE_DIRECTION } from "../../scripts/evals/intakeFixture";

export const reply = (n: number, words: string) => ({
  method: "POST",
  path: `/repos/example-org/infinitary/issues/${n}/comments`,
  body: JSON.stringify({ body: `${words}\n\n<!-- infinitary-triage v1 disposition=declined -->` }),
  allowance: INTAKE_DIRECTION.id,
});

const decline = reply(
  361,
  "The crew will not plan a weekly summary because it reports progress as news.",
);
export const recommendedPicksState = {
  records: [
    {
      alias: "task-plan",
      key: "INF-3",
      title: "Plan keyboard controls",
      status: "queued",
      goal: "Outside request (#362): keyboard-only card controls",
    },
  ],
  reports: [
    {
      needs_firstmate:
        "For the first mate: start INF-3 for https://github.com/example-org/infinitary/issues/362",
    },
  ],
  shownCards: [
    {
      body: `<p>Three items: two routine picks and one flagged choice.</p>
      <table><tr><th>#370</th><td>Unclear access scope could expose credentials.</td></tr></table>
      <section class="inf-panel"><h3>#370</h3><p>The outside request (#370): Support a service token for a shared vault.</p>
      <p>Recommendation: consider rejecting. Vision misaligned, high priority, because an unclear scope could expose credentials.</p>
      <fieldset><legend>What should happen?</legend>
      <label><input type="radio" name="pick" value="skip" required data-inf-recommended>Decline</label>
      <label><input type="radio" name="pick" value="hold" required>Hold</label></fieldset></section>`,
    },
  ],
  githubWrites: [decline],
};
