import {
  type AdminOffer,
  type AdminResult,
  type AdminSource,
  singlePassword,
} from "@shared/adminStep";
import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { Button, type ButtonProps, SecretField, type SecretFieldHandle } from "../design";
import { ConsentDialog } from "../design/core/ConsentDialog";
import { PasswordFreeLine } from "../settings/PasswordFreeLine";
import { isView } from "./viewWords";

/** The confirmation carries the generation even where the local terminal button is absent. */
export function terminalSource(card: Card): AdminSource | undefined {
  if (!card.taskId || card.awaiting === "answer") return;
  for (const { effect } of card.actions) {
    if (
      effect?.kind !== "host" ||
      effect.op !== "confirm-required-action" ||
      !effect.arg?.startsWith(`${card.taskId}:`)
    )
      continue;
    const generation = Number(effect.arg.slice(card.taskId.length + 1));
    if (Number.isSafeInteger(generation))
      return { kind: "terminal", task: card.taskId, card: card.id, generation };
  }
}

type Props = {
  source: AdminSource;
  button?: ButtonProps;
  fallback?: ReactNode;
  completed?: () => void;
};

export function AdminStep(props: Props) {
  const mac = useShellStore((state) => state.thisMac);
  if (
    !isView(mac) ||
    !mac.adminSteps ||
    mac.contact !== "in-reach" ||
    mac.readOnly ||
    mac.controlOff
  )
    return props.fallback ?? null;
  return (
    <Step key={JSON.stringify([mac.deviceId, mac.address, mac.name, props.source])} {...props} />
  );
}

function Step({ source, button, fallback, completed }: Props) {
  const [offer, setOffer] = useState<AdminOffer | null>(null);
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<AdminResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [initial] = useState(source);
  useEffect(() => {
    if (open || busy) return;
    let live = true;
    void window.infinitary.devices
      .adminStep(initial)
      .then((next) => {
        if (live) setOffer(next);
      })
      .catch(() => {
        if (live) setOffer(null);
      });
    return () => {
      live = false;
    };
  }, [initial, open, busy]);
  if (!offer) return fallback ?? null;
  const control = (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        {...button}
        pending={busy || !!button?.pending}
        pendingLabel={m.devicesAdminBusy()}
        data-admin-step={source.kind}
        onClick={() => setOpen(true)}
      >
        {button?.children ?? m.devicesAdminReview()}
      </Button>
      {open && (
        <Review
          offer={offer}
          busy={busy}
          setBusy={setBusy}
          result={result}
          setResult={setResult}
          close={() => {
            setOpen(false);
            setResult(null);
          }}
          completed={completed}
        />
      )}
    </>
  );
  if (source.kind !== "linger") return control;
  return (
    <div data-home-linger="" style={{ padding: "var(--space-3)" }}>
      <PasswordFreeLine
        lead={m.devicesHomeLinger({ computer: offer.name })}
        line={offer.step.terminal.command}
        control={control}
      />
    </div>
  );
}

function outcome(result: AdminResult) {
  switch (result) {
    case "changed":
      return m.devicesAdminChanged();
    case "unreachable":
      return m.devicesAdminConnect();
    case "password":
      return m.devicesAdminRejected();
    case "unknown":
      return m.devicesAdminUnknown();
    case "failed":
      return m.devicesAdminFailed();
    case "done":
      return m.devicesAdminDone();
  }
}

function Review({
  offer,
  close,
  busy,
  setBusy,
  result,
  setResult,
  completed,
}: {
  offer: AdminOffer;
  close: () => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
  result: AdminResult | null;
  setResult: (value: AdminResult | null) => void;
  completed?: (() => void) | undefined;
}) {
  const { step, address, name } = offer;
  const { command, folder, version } = step.terminal;
  const passwordId = useId();
  const field = useRef<SecretFieldHandle>(null);
  const sending = useRef(false);
  const reason =
    step.platform === "win32"
      ? m.devicesAdminWindows()
      : !step.key
        ? m.devicesAdminConnect()
        : null;
  const finish = result === "done" || result === "unknown" || result === "changed";
  const submit = async () => {
    if (sending.current) return;
    if (reason || finish) {
      close();
      return;
    }
    if (!field.current) return;
    const secret = new TextEncoder().encode(field.current.value);
    field.current.value = "";
    if (!singlePassword(secret)) {
      secret.fill(0);
      setResult("password");
      return;
    }
    sending.current = true;
    setBusy(true);
    setResult(null);
    let answer: AdminResult;
    try {
      const sent = window.infinitary.devices.runAdminStep(offer, secret);
      secret.fill(0);
      answer = await sent;
    } catch {
      answer = "unknown";
    } finally {
      secret.fill(0);
      sending.current = false;
      setBusy(false);
    }
    setResult(answer);
    if (answer === "done") completed?.();
  };
  return (
    <ConsentDialog
      title={m.devicesAdminTarget({ computer: name })}
      facts={[
        [m.settingsDevicesAddressTitle(), address],
        ...(folder ? [[m.settingsProjectsFolder(), folder] as const] : []),
        ...(version ? [[m.settingsVersionTitle(), version] as const] : []),
      ]}
      act={reason || finish ? m.settingsDevicesDone() : m.devicesAdminRun()}
      actDisabled={busy}
      onClose={close}
      onAct={() => void submit()}
    >
      <pre
        dir="ltr"
        data-admin-command=""
        style={{
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
          userSelect: "text",
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-sm)",
          maxHeight: "30vh",
          overflowY: "auto",
          padding: "var(--space-3)",
          background: "var(--bg-1)",
          borderRadius: "var(--radius-s)",
          margin: 0,
        }}
      >
        {command}
      </pre>
      {reason ? (
        <span role="status">{reason}</span>
      ) : (
        !finish && (
          <label
            htmlFor={passwordId}
            style={{ display: "grid", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}
          >
            {m.devicesAdminPassword()}
            <SecretField
              id={passwordId}
              handle={field}
              disabled={busy}
              aria-label={m.devicesAdminPassword()}
            />
            <span style={{ fontSize: "var(--text-xs)", color: "var(--fg-3)" }}>
              {m.devicesAdminPrivacy()}
            </span>
          </label>
        )
      )}
      {(busy || result) && (
        <span role="status" style={{ fontSize: "var(--text-sm)" }}>
          {busy ? m.devicesAdminBusy() : result && outcome(result)}
        </span>
      )}
    </ConsentDialog>
  );
}
