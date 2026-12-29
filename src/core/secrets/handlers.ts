import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import { recoveryAnswerSchema, recoveryOperation } from "@shared/recoveryWindow";
import type { CoreServices } from "../coreServices";
import type { ViewWindows } from "../viewWindows";
import { fromAnotherWindow, SIGNED_SECRET_UPKEEP } from "./fromAWindow";

type SecretHandlers = {
  [C in Extract<CoreInvokeChannel, `inf:secrets:${string}`>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/** The core dispatcher validates requests and authority before these controller calls. */
export function secretsHandlers(
  services: Pick<CoreServices, "secrets" | "secretBrings">,
  windows: Pick<ViewWindows, "ask">,
): SecretHandlers {
  return {
    "inf:secrets:shown": async () =>
      services.secrets.shown()
        ? { shown: true, ...(await services.secrets.windowStatus()) }
        : { shown: false },
    "inf:secrets:view": () => services.secrets.view(),
    "inf:secrets:entry": (input) => services.secrets.put(input),
    "inf:secrets:paired-copy": (input) => services.secrets.pairedCopy(input),
    "inf:secrets:action": (input) => {
      if (!fromAnotherWindow() || !recoveryOperation(input.kind))
        return services.secrets.action(input);
      return services.secrets.action(input, async (deviceId, ask) => {
        const { result } = await windows.ask(
          { deviceId, name: deviceId },
          "inf:devices:secret-recovery",
          [ask],
          undefined,
          { change: SIGNED_SECRET_UPKEEP },
        );
        return recoveryAnswerSchema.parse(result);
      });
    },
    "inf:secrets:rehearse": (input) => services.secrets.rehearse(input),
    "inf:secrets:history": async () => (await services.secrets.exportHistory()) ?? null,
    "inf:secrets:approvals": ({ device }) => services.secrets.approvals(device),
    "inf:secrets:enroll": (input) => services.secrets.enroll(input),
    "inf:secrets:enroll-confirm": (input) => services.secrets.confirmEnrollment(input),
    "inf:secrets:decide": (input) => services.secrets.decideRemotely(input),
    "inf:secrets:keep": (input) => services.secrets.keep(input),
    "inf:secrets:bring": (input) => services.secretBrings.bringInto(input),
  };
}
