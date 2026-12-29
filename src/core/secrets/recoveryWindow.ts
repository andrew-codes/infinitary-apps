import { constants } from "node:buffer";
import { randomUUID } from "node:crypto";
import { CARD_FILE_PIECE_BYTES } from "@shared/cardFiles";
import type {
  RecoveryAnswer,
  RecoveryAsk,
  RecoveryOperation,
  RecoveryPiece,
} from "@shared/recoveryWindow";
import { WINDOW_ANSWER_WAIT_MS } from "@shared/windowAsks";
import { RemoteApprovals } from "./approvals";
import type { Authority } from "./authority";
import { canonical, sha256 } from "./custody";
import type { RecoveryFiles } from "./recoveryArchive";
import type { RecoverySave } from "./recoverySealing";

export type RecoveryWindow = {
  paired: string;
  active: () => boolean;
  ask: (ask: RecoveryAsk) => Promise<RecoveryAnswer>;
};

export function recoveryDigest({ archive, key }: RecoveryFiles): string {
  return sha256(canonical({ archive: sha256(archive), key: sha256(key) }));
}

export function recoverySubject(
  {
    id,
    operation,
    revision,
  }: Pick<Extract<RecoveryAsk, { step: "confirm" }>, "id" | "operation" | "revision">,
  paired: string,
  files?: string,
) {
  return {
    request: `recovery:${id}`,
    digest: sha256(canonical({ operation, paired, revision, files: files ?? null })),
  };
}

export function recoveryPiece({ archive, key }: RecoveryFiles, offset: number): RecoveryPiece {
  const bytes = archive.subarray(offset, offset + CARD_FILE_PIECE_BYTES);
  return {
    offset,
    data: bytes.toString("base64"),
    ...(offset + bytes.length === archive.length ? { key: key.toString("base64") } : {}),
  };
}

/** Validate the sequence before assembling it. Never allocate on a peer's claimed file size. */
export class RecoveryReceiver {
  private readonly parts: Buffer[] = [];
  private ended = false;
  offset = 0;

  take(piece: RecoveryPiece): RecoveryFiles | undefined {
    const bytes = Buffer.from(piece.data, "base64");
    if (
      this.ended ||
      piece.offset !== this.offset ||
      !bytes.length ||
      bytes.toString("base64") !== piece.data ||
      bytes.length > CARD_FILE_PIECE_BYTES ||
      this.offset + bytes.length > constants.MAX_STRING_LENGTH ||
      (!piece.key && bytes.length !== CARD_FILE_PIECE_BYTES)
    ) {
      bytes.fill(0);
      this.clear();
      throw new Error("Invalid recovery piece.");
    }
    this.parts.push(bytes);
    this.offset += bytes.length;
    if (!piece.key) return undefined;
    this.ended = true;
    const key = Buffer.from(piece.key, "base64");
    if (key.length !== 32 || key.toString("base64") !== piece.key) {
      key.fill(0);
      throw new Error("Invalid recovery key.");
    }
    return { archive: Buffer.concat(this.parts), key };
  }

  clear() {
    for (const part of this.parts) part.fill(0);
    this.parts.length = 0;
    this.ended = true;
  }
}

/** One signed answer, scoped to this operation in the protected owner's serialized change. */
export async function approveRecovery(
  window: RecoveryWindow,
  operation: RecoveryOperation,
  authority: () => Authority,
  now: () => number,
) {
  const { home, revision, devices } = authority();
  const { paired } = window;
  if (!window.active() || !devices.some((device) => device.paired === paired)) return undefined;
  const id = randomUUID();
  const remote = new RemoteApprovals(now);
  const selected =
    operation === "restore-recovery" ? await window.ask({ step: "identify", id }) : undefined;
  if (selected && selected.step !== "identified") return undefined;
  const files = selected?.files;
  const { request, digest } = recoverySubject({ id, operation, revision }, paired, files);
  const challenge = remote.challenge(request, digest, now() + WINDOW_ANSWER_WAIT_MS);
  if (!challenge) return undefined;
  const ask = { step: "confirm" as const, operation, home, revision, id, ...challenge };
  const answer = await window.ask(ask);
  if (answer.step !== "confirmed") return undefined;
  const current = authority();
  if (!window.active() || current.home !== home || current.revision !== revision) return undefined;
  if (
    !remote.consume(answer.proof, {
      home,
      request,
      digest,
      devices: current.devices.filter((d) => d.paired === paired),
    })
  )
    return undefined;
  return { id, files };
}

export async function writeBackup(
  window: RecoveryWindow,
  id: string,
  files: RecoveryFiles,
): Promise<RecoverySave> {
  for (let offset = 0; offset < files.archive.length; offset += CARD_FILE_PIECE_BYTES) {
    if (!window.active()) return "unavailable";
    const piece = recoveryPiece(files, offset);
    const answer = await window.ask({ step: "write", id, piece });
    if (piece.key && answer.step === "saved") return answer.result;
    if (answer.step !== "more") return "unavailable";
  }
  return "unavailable";
}

export async function readRestore(
  window: RecoveryWindow,
  id: string,
): Promise<RecoveryFiles | undefined> {
  const receiver = new RecoveryReceiver();
  try {
    while (window.active()) {
      const answer = await window.ask({ step: "read", id, offset: receiver.offset });
      if (answer.step !== "read") break;
      const files = receiver.take(answer.piece);
      if (files) return files;
    }
    return undefined;
  } finally {
    receiver.clear();
  }
}
