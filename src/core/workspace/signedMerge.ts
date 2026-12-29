import { englishOf, type SaidPart, saidPart } from "@shared/i18n/said";
import { SaidError } from "@shared/i18n/saidError";
import { git } from "./git";

/**
 * How long a person has to answer their signing program: enough to type a
 * passphrase or touch a key, while other merges into the project wait.
 */
export const SIGNING_WAIT_MS = 60_000;

/** As much of git's own error as the task's record keeps. */
const SIGNER_WORDS = 600;

/** The project signs its commits and this merge could not be signed, so nothing was merged. */
export class MergeNotSigned extends SaidError {
  override readonly name = "MergeNotSigned";
  constructor(
    /** The signing program was still waiting for its answer when the time ran out. */
    readonly unanswered: boolean,
    signer: string,
  ) {
    const said: SaidPart = unanswered
      ? saidPart("settleProblemSigningUnanswered", { seconds: String(SIGNING_WAIT_MS / 1_000) })
      : saidPart("settleProblemNotSigned");
    super(said, [englishOf(said), signer.trim().slice(0, SIGNER_WORDS)].filter(Boolean).join("\n"));
  }
}

/**
 * Writes the merge commits of one local merge, signed when the project's own
 * `commit.gpgsign` asks for it. One lives as long as its merge, so a merge
 * run again past a lock another program held reuses the commit already
 * signed rather than asking the person twice.
 */
export class MergeSigner {
  private readonly signed = new Map<string, string>();

  constructor(
    private readonly repoDir: string,
    /** Hears that the person's signing program is about to be asked. */
    private readonly onSigning: () => void = () => {},
    private readonly waitMs = SIGNING_WAIT_MS,
  ) {}

  /** Exits 1 when nothing sets it; any other failure is no answer, so it refuses the merge. */
  async signs(): Promise<boolean> {
    const asked = await git(this.repoDir, ["config", "--type=bool", "--get", "commit.gpgsign"], {
      ownSigning: true,
    }).catch((caught: unknown) => {
      if ((caught as { code?: unknown }).code === 1) return "false";
      throw caught;
    });
    return asked === "true";
  }

  /** A merge of `parents` holding `tree`, signed, that no branch names yet. */
  async commitTree(tree: string, parents: readonly string[], message: string): Promise<string> {
    const key = [tree, ...parents, message].join("\0");
    const already = this.signed.get(key);
    if (already) return already;
    const named = parents.flatMap((sha) => ["-p", sha]);
    const commit = await this.ask(["commit-tree", "-S", tree, ...named, "-m", message]);
    this.signed.set(key, commit);
    return commit;
  }

  /** Not under `GIT_SAYS_ENGLISH`: the signer's own window speaks the person's language. */
  private async ask(args: string[]): Promise<string> {
    this.onSigning();
    try {
      return await git(this.repoDir, args, { timeoutMs: this.waitMs });
    } catch (caught) {
      const { killed, stderr } = caught as { killed?: unknown; stderr?: unknown };
      throw new MergeNotSigned(killed === true, String(stderr || caught));
    }
  }
}
