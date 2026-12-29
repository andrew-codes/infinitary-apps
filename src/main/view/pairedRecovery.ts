import type { HostSecretsRecovery } from "@core/host";
import type { RecoveryFiles } from "@core/secrets/recoveryArchive";
import {
  RecoveryReceiver,
  recoveryDigest,
  recoveryPiece,
  recoverySubject,
} from "@core/secrets/recoveryWindow";
import { recoveryPickerMessage } from "@core/secrets/settingsRecovery";
import * as m from "@shared/i18n/messages.generated";
import type { RecoveryAnswer, RecoveryAsk, RecoveryOperation } from "@shared/recoveryWindow";
import { type SecretsView, SECRETS_RECOVERY_WORDS as words } from "@shared/secrets";
import type { MacApprover } from "./macApprover";

type Session = {
  operation: RecoveryOperation;
  paired: string;
  home: string;
  view: SecretsView;
  id?: string;
  asked: boolean;
  signed: boolean;
  source?: RecoveryFiles;
  read: number;
  receiver: RecoveryReceiver;
  write?: Exclude<Awaited<ReturnType<HostSecretsRecovery["chooseSave"]>>, string | undefined>;
};

/** Only the foreground action arms a single prompt. Live asks can neither
 * open a picker nor choose a path, even while another operation is open. */
export class PairedRecovery {
  private busy = false;
  private current: Session | undefined;

  constructor(
    private readonly approver: MacApprover,
    private readonly homeName: () => string,
  ) {}

  async start(
    operation: RecoveryOperation,
    view: SecretsView,
    paired: string,
    files: HostSecretsRecovery | undefined,
    send: () => Promise<SecretsView>,
  ): Promise<SecretsView> {
    if (this.busy) return { ...view, message: words.choosing };
    if (!view.recoveryAvailable)
      return { ...view, message: m.settingsSecretsOnlyThere({ mac: this.homeName() }) };
    if (!files || !view.home || !(await this.approver.canRecover(view, paired)))
      return { ...view, message: m.secretsNeedApprover() };
    if (this.busy) return { ...view, message: words.choosing };
    this.busy = true;
    const session: Session = {
      operation,
      paired,
      view,
      home: view.home,
      asked: false,
      signed: false,
      read: 0,
      receiver: new RecoveryReceiver(),
    };
    try {
      if (operation === "backup-recovery") {
        const write = await files.chooseSave();
        if (typeof write !== "function") return { ...view, message: recoveryPickerMessage(write) };
        session.write = write;
      } else if (operation === "restore-recovery") {
        const selected = await files.chooseRestore();
        if (!selected || typeof selected === "string")
          return { ...view, message: recoveryPickerMessage(selected) };
        session.source = selected;
      }
      this.current = session;
      return await send();
    } catch {
      const message =
        operation === "backup-recovery"
          ? words.save.unknown
          : operation === "start-over"
            ? words.startOver.unknown
            : this.current
              ? words.restore.unknown
              : words.unreadable;
      return { ...view, message };
    } finally {
      this.busy = false;
      this.current = undefined;
      session.source?.archive.fill(0);
      session.source?.key.fill(0);
      session.receiver.clear();
    }
  }

  async answer(ask: RecoveryAsk): Promise<RecoveryAnswer> {
    const session = this.current;
    const refused = { step: "refused" as const };
    if (!session || (session.id && session.id !== ask.id)) return refused;
    const { source, operation, paired } = session;
    if (ask.step === "identify") {
      if (!source || session.id) return refused;
      session.id = ask.id;
      return { step: "identified", files: recoveryDigest(source) };
    }
    if (ask.step === "confirm") {
      if (
        session.asked ||
        (source && !session.id) ||
        session.home !== ask.home ||
        operation !== ask.operation
      )
        return refused;
      session.asked = true;
      session.id = ask.id;
      const { home, nonce, expires } = ask;
      const names = { home: this.homeName() };
      const reason =
        operation === "backup-recovery"
          ? m.secretsConfirmBackup(names)
          : operation === "restore-recovery"
            ? m.secretsConfirmRestore(names)
            : m.secretsConfirmStartOver(names);
      const proof = await this.approver.signUpkeep(
        { home, nonce, expires, ...recoverySubject(ask, paired, source && recoveryDigest(source)) },
        reason,
        session.view,
      );
      if (!proof || this.current !== session) return refused;
      session.signed = true;
      return { step: "confirmed", proof };
    }
    if (!session.signed) return refused;
    if (ask.step === "read") {
      if (!source || session.read !== ask.offset || ask.offset >= source.archive.length)
        return refused;
      const piece = recoveryPiece(source, ask.offset);
      session.read += Buffer.byteLength(piece.data, "base64");
      if (piece.key) session.signed = false;
      return { step: "read", piece };
    }
    if (!session.write) return refused;
    const received = session.receiver.take(ask.piece);
    if (!received) return { step: "more" };
    session.signed = false;
    try {
      return { step: "saved", result: await session.write(received) };
    } finally {
      received.archive.fill(0);
      received.key.fill(0);
    }
  }
}
