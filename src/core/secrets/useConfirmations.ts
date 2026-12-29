import type { ConfirmReason, LocalApprovals, LocalProof } from "./approvals";
import { canonical, sha256 } from "./custody";
import { SHORT_READ_SECONDS, SHORT_READ_USES } from "./readAccess";

/**
 * This computer's own confirmations of waiting uses, and what each proof
 * binds. A proof made here allows nothing by itself: the protected owner
 * (`protected.ts`) spends it once, against the same subject and digest, when
 * it approves the use.
 */
export class UseConfirmations {
  constructor(
    private readonly ready: { local: LocalApprovals } | undefined,
    private readonly host: {
      /** The task Allow for this task would cover, for a waiting use that may offer it (`UseDescription.forTask`). */
      forTask: (request: string) => string | undefined;
      shortReadEligible: (request: string) => boolean | undefined;
      readEpoch: () => number;
    },
  ) {}

  /** Ask the system to confirm the person for this exact use; the proof passes `approve` once. */
  async confirmUse(
    request: string,
    digest: string,
    expires: number,
    reason: ConfirmReason,
  ): Promise<LocalProof | undefined> {
    return this.ready?.local.confirm(`use:${request}`, digest, expires, reason);
  }

  /**
   * One confirmation for Always allow: a proof for this exact use and a
   * proof for the exact next authority that saves it, each spent once by its
   * own owner (`approve`, then `saveAuthority`).
   */
  async confirmUseAndAuthority(
    use: { request: string; digest: string; expires: number },
    authority: { digest: string; expires: number },
    reason: ConfirmReason,
  ): Promise<{ use: LocalProof; authority: LocalProof } | undefined> {
    const proofs = await this.ready?.local.confirmEach(
      [
        { subject: `use:${use.request}`, digest: use.digest, expires: use.expires },
        { subject: "authority", digest: authority.digest, expires: authority.expires },
      ],
      reason,
    );
    const [usable, saving] = proofs ?? [];
    return usable && saving ? { use: usable, authority: saving } : undefined;
  }

  /**
   * One confirmation for the ticked rows of a Secrets card listing several
   * uses (docs/secrets.md, "Uses that wait together"): a proof for each use,
   * in order, bound to that use's own digest as `confirmUse` binds it, or as
   * `confirmTaskUse` does for `task`, and with `authority` one more for the
   * exact next authority that saves them. Each is spent once by its own
   * owner, and none is made unless every one is still live once the system
   * confirmed the person. A use not eligible for its task's allowance makes
   * nothing.
   */
  async confirmUses(
    uses: readonly { request: string; digest: string; expires: number }[],
    kind: "once" | "task",
    reason: ConfirmReason,
    authority?: { digest: string; expires: number },
  ): Promise<{ uses: LocalProof[]; authority?: LocalProof } | undefined> {
    if (uses.length === 0) return undefined;
    if (kind === "task" && uses.some(({ request }) => this.host.forTask(request) === undefined))
      return undefined;
    const subjects = uses.map(({ request, digest, expires }) =>
      kind === "task"
        ? { subject: `task-use:${request}`, digest: this.taskUseDigest(request, digest), expires }
        : { subject: `use:${request}`, digest, expires },
    );
    const proofs = await this.ready?.local.confirmEach(
      authority ? [...subjects, { subject: "authority", ...authority }] : subjects,
      reason,
    );
    if (!proofs) return undefined;
    return {
      uses: proofs.slice(0, uses.length),
      ...(authority ? { authority: proofs[uses.length] } : {}),
    };
  }

  /**
   * Ask the system to confirm the person for this use and for its task's
   * allowance (docs/secrets.md, "Allow for this task"); the proof passes
   * `approve` once, which runs this use and grants the allowance.
   */
  async confirmTaskUse(
    request: string,
    digest: string,
    expires: number,
    reason: ConfirmReason,
  ): Promise<LocalProof | undefined> {
    if (this.host.forTask(request) === undefined) return undefined;
    return this.ready?.local.confirm(
      `task-use:${request}`,
      this.taskUseDigest(request, digest),
      expires,
      reason,
    );
  }

  /** What a task allowance's confirmation binds: the use's digest and the task it covers. */
  taskUseDigest(request: string, digest: string): string {
    return sha256(
      canonical({ digest, kind: "task-use", task: this.host.forTask(request) ?? null }),
    );
  }

  async confirmShortRead(
    request: string,
    digest: string,
    expires: number,
    reason: ConfirmReason,
  ): Promise<LocalProof | undefined> {
    if (!this.host.shortReadEligible(request)) return undefined;
    return this.ready?.local.confirm(
      `short-read:${request}`,
      this.shortReadDigest(digest),
      expires,
      reason,
    );
  }

  shortReadDigest(digest: string): string {
    return sha256(
      canonical({
        digest,
        epoch: this.host.readEpoch(),
        seconds: SHORT_READ_SECONDS,
        uses: SHORT_READ_USES,
      }),
    );
  }
}
