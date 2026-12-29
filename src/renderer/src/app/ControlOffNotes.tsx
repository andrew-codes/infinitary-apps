import { TakeOverSection } from "../settings/TakeOverSection";
import { useShellStore } from "./store";
import { WorkSetupNotice } from "./WorkSetupNotice";

/**
 * What a window the first mate's computer cut for Can control being off
 * offers under its note (docs/view.md, "A computer that cannot control"):
 * why this computer's work for it does not run, with Try again, since such
 * a window has no input to carry that notice; and, while its work says that
 * computer is out of reach, Take over, as Controlling in Settings does where
 * it can control, since this computer can still run the first mate.
 */
export function ControlOffNotes() {
  const mac = useShellStore((s) =>
    s.thisMac?.role === "view" && s.thisMac.controlOff === true ? s.thisMac : null,
  );
  if (!mac) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        // Under the crew in the middle of the window, never over it.
        bottom: "var(--space-8)",
        transform: "translateX(-50%)",
        width: "min(560px, calc(100% - 48px))",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-3)",
        pointerEvents: "auto",
      }}
    >
      <WorkSetupNotice width="100%" />
      {mac.takeOver && (
        <div
          data-control-off-take-over=""
          style={{
            padding: "var(--space-4)",
            background: "var(--bg-1)",
            border: "1px solid var(--line-1)",
            borderRadius: "var(--radius-m)",
          }}
        >
          <TakeOverSection name={mac.name} offer={mac.takeOver} alone />
        </div>
      )}
    </div>
  );
}
