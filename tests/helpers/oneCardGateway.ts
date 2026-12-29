/**
 * The GitHub gateway with the home's hand-off of kept writes (INF-8232's
 * plan, part 3): a real integrations service whose GitHub connection serves
 * the github.com sign-in, wired to the gateway as the home wires it, over
 * the gateway harness's stand-in of GitHub's API. Its approval cards are
 * the asks it presents, and its audit stream the calls it records.
 */
import { join } from "node:path";
import type { ReviewVerdict } from "@shared/actionGate";
import type { ApprovalMode } from "@shared/approvalMode";
import type { IntegrationAsk } from "@shared/writeAsk";
import { keptWriteHand } from "../../src/core/integrations/keptWriteHand";
import { githubIntegration } from "../../src/core/integrations/providers/github";
import { IntegrationsService } from "../../src/core/integrations/service";
import type { IntegrationCallAudit } from "../../src/core/integrations/serviceTypes";
import { IntegrationSettingsStore } from "../../src/core/integrations/store";
import type { StandingDirections } from "../../src/core/knowledge/directions";
import { fixture } from "./githubGatewayHarness";
import { allowIntegrationReads } from "./integrationApprovals";
import { scratchDir } from "./scratchDirs";

/**
 * `takesReason` false stands for a task on a computer whose build gives no
 * reason; `directions` are the project directions a named yes is read from.
 * Every task works under the crew's mode `setMode` last set, Full access
 * at first, and the action gate's reviewer answers with `setVerdict`'s
 * verdict, counting each reading in `reviews`.
 */
export async function oneCard(
  takesReason = true,
  directions?: Pick<StandingDirections, "standing">,
) {
  const built = await fixture(directions ? { directions } : {});
  const { service, tasks } = built;
  const presented: IntegrationAsk[] = [];
  const audits: IntegrationCallAudit[] = [];
  const crew = { mode: "full" as ApprovalMode, verdict: "allow" as ReviewVerdict };
  const reviews: { taskId: string; tool: string }[] = [];
  const integrations = new IntegrationsService({
    bindings: [
      githubIntegration({
        signIns: {
          stateOf: () => "ok",
          loginOf: () => "octo",
          checkNow: async () => {},
          signOut: () => {},
        },
        gateway: {
          read: (task, input, through) => service.read(task, input, through),
          write: (task, input, through) => service.write(task, input, through, true),
          ownCall: (task, input, through) => service.ownCall(task, input, through),
          readAsSeat: (input) => service.readAsSeat(input),
          writeAsSeat: (input) => service.writeAsSeat(input),
        },
      }),
    ],
    store: new IntegrationSettingsStore(join(scratchDir("fm-one-card-"), "integrations")),
    crew: {
      mode: () => crew.mode,
      review: async (taskId, call) => {
        reviews.push({ taskId, tool: call.tool });
        return crew.verdict;
      },
    },
    audit: (_caller, call) => {
      audits.push(call);
    },
    asks: {
      keep: (taskId, ask) => tasks.delivery.keepWriteAsk(taskId, ask),
      present: (_taskId, ask) => {
        presented.push(ask);
      },
      take: (taskId, askId) => tasks.delivery.takeWriteAsk(taskId, askId),
      record: (taskId, askId, outcome) =>
        tasks.delivery.recordWriteAskOutcome(taskId, askId, outcome),
      allow: (taskId, allowance) => tasks.delivery.allowIntegration(taskId, allowance),
      allowances: (taskId) => tasks.delivery.integrationAllowances(taskId),
    },
  });
  allowIntegrationReads(integrations);
  service.handKeptWritesTo(keptWriteHand(integrations, () => takesReason));
  const asksOf = (taskId: string) =>
    (tasks.get(taskId)?.delivery?.writeAsks ?? []).filter(
      (ask): ask is IntegrationAsk => ask.kind === "integration",
    );
  const setMode = (mode: ApprovalMode) => {
    crew.mode = mode;
  };
  const setVerdict = (verdict: ReviewVerdict) => {
    crew.verdict = verdict;
  };
  return { ...built, integrations, presented, asksOf, audits, reviews, setMode, setVerdict };
}
