import type { GithubGatewayService } from "../orchestrator/githubGateway";
import type { GithubIntegrationGateway } from "./providers/github";

/**
 * The gateway as a code host's connection calls it: through the sign-in each
 * call names, or through `forgeHost`'s alone for a connection that is one
 * host. A click on an approval card is handed on, so its call goes in the
 * hour's last tenth (`HostCallShare.admit`).
 */
export function integrationGateway(
  gateway: GithubGatewayService,
  forgeHost?: string,
): Required<GithubIntegrationGateway> {
  const through = (named: "account" | { host: string }) =>
    forgeHost ? { host: forgeHost } : named;
  const at = (signIn?: string) => forgeHost ?? signIn;
  return {
    read: (taskId, input, named, clicked) => gateway.read(taskId, input, through(named), clicked),
    write: (taskId, input, named, clicked) =>
      gateway.write(taskId, input, through(named), true, clicked),
    ownCall: (taskId, input, named) => gateway.ownCall(taskId, input, through(named)),
    readAsSeat: (input, signIn, clicked) => gateway.readAsSeat(input, at(signIn), clicked),
    writeAsSeat: (input, signIn, clicked) => gateway.writeAsSeat(input, at(signIn), clicked),
    readAsPanel: (panel, input, signIn) => gateway.readAsPanel(panel, input, at(signIn)),
    writeAsPanel: (panel, input, signIn) => gateway.writeAsPanel(panel, input, at(signIn)),
    readForLook: (input, signIn) => gateway.readForLook(input, at(signIn)),
  };
}
