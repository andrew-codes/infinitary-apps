import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import { starAskOf } from "@shared/releaseTracking";
import type { CoreServices } from "../coreServices";
import { recordStarPageOpened } from "../releaseNotes/starAsk";

type StarHandlers = {
  [C in Extract<CoreInvokeChannel, `inf:star:${string}`>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/** The star on the project (docs/release-notes.md "The star ask"). */
export function starHandlers(
  services: Pick<CoreServices, "homeForges" | "settings">,
): StarHandlers {
  return {
    "inf:star:get": async () => {
      await services.homeForges.readStar();
      return { starred: starAskOf(services.settings.getReleaseTracking()).star?.starred === true };
    },
    "inf:star:opened": () => {
      recordStarPageOpened(services.settings, Date.now());
      return { ok: true as const };
    },
  };
}
